import { waitUntil } from "cloudflare:workers";
import { baseName, extOf, kindOf, type FileKind, type SubmissionStatus } from "@/lib/shared/constants";
import {
  annotateParas,
  annotateSource,
  annotatedNotebook,
  docViewCells,
  htmlNotebook,
  refLabels,
  type DownloadFormat,
  type SourceDoc,
} from "@/lib/shared/document";
import { feedbackHtml, feedbackJson, feedbackTxt, type ExportContext } from "@/lib/shared/exports";
import { parseNotebook, notebookPlainText, type FeedbackHeader } from "@/lib/shared/notebook";
import type {
  GradeResult,
  GradedMeta,
  HistoryEntry,
  NearOf,
  SubmissionDetail,
  SubmissionListItem,
  Usage,
} from "@/lib/shared/types";
import type { AssignmentRow, CourseRow, SubmissionRow } from "./access";
import { all, batch, first, parseJson, run, stmt } from "./db";
import { appUrl, getEnv } from "./env";
import { badRequest, readJson } from "./http";
import { newId, newShareToken, sha256Hex } from "./ids";
import { hasNbconvert, nbconvertHtml } from "./nbconvert";
import { withMath } from "./notebook-math";
import { NEAR_THRESHOLD, minhash, shingles, similarity } from "./similarity";
import { getBytes, notebookHtmlKey, putFile, submissionDoc, submissionKey } from "./storage";

export function isOutdated(row: Pick<SubmissionRow, "graded_meta">, asg: Pick<AssignmentRow, "version" | "style">, model?: string) {
  const g = parseJson<GradedMeta | null>(row.graded_meta, null);
  if (!g) return false;
  return g.rubricVersion !== asg.version || g.style !== asg.style || (!!model && g.model !== model);
}

/**
 * What the submissions table shows for one file. The list is reloaded every few seconds while files are
 * grading, so it's read without the big columns: the full result, the history and the fingerprint. The
 * few values the table needs from the result are picked out by the database.
 */
export type ListRow = Pick<
  SubmissionRow,
  | "id"
  | "file_name"
  | "student"
  | "status"
  | "note"
  | "kind"
  | "sha256"
  | "size"
  | "score"
  | "ai_score"
  | "overridden"
  | "near_of"
  | "reviewed"
  | "reviewed_by"
  | "graded_meta"
  | "uploaded_at"
  | "graded_at"
  | "share_token"
  | "share_off"
  | "cost_usd"
  | "canvas_user_id"
  | "canvas_attempt"
  | "canvas_posted_at"
  | "canvas_posted_score"
> & {
  confidence: string | null;
  low_reason: string | null;
  /** JSON number[]: points earned on each rubric line. Null when there is no result. */
  crit: string | null;
  tokens: number | null;
};

const LIST_COLUMNS = `id, file_name, student, status, note, kind, sha256, size, score, ai_score, overridden, near_of, reviewed, reviewed_by,
  graded_meta, uploaded_at, graded_at, share_token, share_off, cost_usd, canvas_user_id, canvas_attempt, canvas_posted_at, canvas_posted_score,
  json_extract(result, '$.confidence') confidence,
  json_extract(result, '$.lowReason') low_reason,
  case when result is null then null
       else (select json_group_array(json_extract(c.value, '$.earned')) from json_each(submission.result, '$.criteria') c) end crit,
  coalesce(json_extract(usage, '$.input'), 0) + coalesce(json_extract(usage, '$.output'), 0) tokens`;

/** The student's name. It's only ever known for a file imported from Canvas. */
export const studentName = (row: Pick<SubmissionRow, "student" | "canvas_user_id">): string => (row.canvas_user_id ? row.student : "");

/** The files a download is limited to: null for a GET, which takes them all, or the ids in a POST's body. A large class's ids don't fit in an address. */
export async function chosenIds(req: Request): Promise<string[] | null> {
  if (req.method !== "POST") return null;
  const { ids } = await readJson<{ ids?: unknown }>(req);
  if (!Array.isArray(ids) || !ids.length || ids.some((x) => typeof x !== "string")) throw badRequest("Select at least one file.");
  return [...new Set(ids as string[])];
}

/** An assignment's files for the submissions table, newest first. */
export function listRows(assignmentId: string): Promise<ListRow[]> {
  return all<ListRow>(`select ${LIST_COLUMNS} from submission where assignment_id = ? order by uploaded_at desc, file_name`, assignmentId);
}

/** The same values from a row that was read whole. */
function listRow(row: SubmissionRow): ListRow {
  const result = parseJson<GradeResult | null>(row.result, null);
  const usage = parseJson<Usage | null>(row.usage, null);
  return {
    ...row,
    confidence: result?.confidence ?? null,
    low_reason: result?.lowReason ?? null,
    crit: result ? JSON.stringify(result.criteria.map((c) => c.earned)) : null,
    tokens: usage ? usage.input + usage.output : 0,
  };
}

export function toListItem(from: ListRow | SubmissionRow, asg: Pick<AssignmentRow, "version" | "style">, model?: string): SubmissionListItem {
  const row = "result" in from ? listRow(from) : from;
  const graded = row.status === "graded";
  const crit = parseJson<number[] | null>(row.crit, null);
  return {
    id: row.id,
    file: row.file_name,
    student: studentName(row),
    status: row.status as SubmissionStatus,
    note: row.note,
    kind: row.kind as FileKind,
    sha256: row.sha256,
    size: row.size,
    score: graded ? row.score : null,
    aiScore: graded ? row.ai_score : null,
    overridden: !!row.overridden,
    confidence: graded && (row.confidence === "low" || row.confidence === "high") ? row.confidence : null,
    lowReason: row.low_reason ?? "",
    nearOf: parseJson<NearOf | null>(row.near_of, null),
    reviewed: !!row.reviewed,
    reviewedBy: row.reviewed_by,
    outdated: graded && isOutdated(row, asg, model),
    uploadedAt: row.uploaded_at,
    gradedAt: row.graded_at,
    shareOn: graded && !row.share_off && !!row.share_token,
    shareToken: graded && !row.share_off ? row.share_token : null,
    crit: graded ? crit : null,
    tokens: row.tokens || 0,
    costUsd: row.cost_usd || 0,
    canvas: row.canvas_user_id
      ? { userId: row.canvas_user_id, attempt: row.canvas_attempt, postedAt: row.canvas_posted_at, postedScore: row.canvas_posted_score }
      : null,
  };
}

export async function toDetail(row: SubmissionRow, asg: AssignmentRow, model?: string): Promise<SubmissionDetail> {
  const doc = await submissionDoc(row);
  const result = parseJson<GradeResult | null>(row.result, null);
  return {
    ...toListItem(row, asg, model),
    assignmentId: asg.id,
    points: asg.points,
    result,
    graded: parseJson<GradedMeta | null>(row.graded_meta, null),
    usage: parseJson<Usage | null>(row.usage, null),
    history: parseJson<HistoryEntry[]>(row.history, []),
    cells: withMath(docViewCells(doc, result?.comments ?? [])),
    refLabels: refLabels(doc),
    htmlUrl: await notebookHtmlVersion(row, asg).then((v) => v && `/api/submissions/${row.id}/download?format=html&inline=1&v=${v}`),
  };
}

export function shareUrl(token: string | null, req?: Request): string | null {
  return token ? `${appUrl(req)}/r/${token}` : null;
}

export type DuplicateInfo = { file: string } | null;

/** Finds an earlier file with the same SHA-256 in the assignment, including deleted ones. */
export async function findDuplicate(assignmentId: string, sha256: string): Promise<DuplicateInfo> {
  const s = await first<{ file_name: string }>(
    "select file_name from submission where assignment_id = ? and sha256 = ? and status != 'cancelled' order by uploaded_at limit 1",
    assignmentId,
    sha256,
  );
  if (s) return { file: s.file_name };
  const r = await first<{ file_name: string }>("select file_name from retained_hash where assignment_id = ? and sha256 = ?", assignmentId, sha256);
  return r ? { file: r.file_name } : null;
}

/** The part of a file that's compared between submissions: a notebook's code, or a code or text file's text. */
export function fingerprintText(file: string, bytes: Uint8Array): string {
  const kind = kindOf(file);
  if (kind === "notebook") {
    try {
      const nb = parseNotebook(new TextDecoder().decode(bytes));
      // Code only: shared template text in markdown would make every notebook look alike.
      const code = nb.cells
        .filter((c) => c.cell_type === "code")
        .map((c) => (Array.isArray(c.source) ? c.source.join("") : c.source))
        .join("\n");
      return code.length > 200 ? code : notebookPlainText(nb);
    } catch {
      return "";
    }
  }
  if (kind === "code" || (kind === "doc" && ["md", "txt", "tex"].includes(extOf(file)))) return new TextDecoder().decode(bytes);
  return "";
}

// The starter file's shingles, by its storage key. A starter is read once per Worker instance, not once per upload.
const starterCache = new Map<string, Set<string>>();

/** Runs of tokens from the assignment's starter file, which are left out when its submissions are compared. */
export async function starterShingles(asg: Pick<AssignmentRow, "starter_file">): Promise<Set<string> | undefined> {
  const f = parseJson<{ key: string; name: string } | null>(asg.starter_file, null);
  if (!f?.key) return undefined;
  let set = starterCache.get(f.key);
  if (!set) {
    const bytes = await getBytes(f.key);
    set = bytes ? shingles(fingerprintText(f.name, bytes)) : new Set<string>();
    if (starterCache.size > 50) starterCache.clear();
    starterCache.set(f.key, set);
  }
  return set;
}

const RECHECK_BATCH = 20;

/**
 * Makes the fingerprints of an assignment's files again, a batch per call, after its starter file
 * changed. Returns where to continue from, or null once every file is done and the close matches
 * have been worked out again. The page calls it until then, so a large class stays within a
 * Worker's limits.
 */
export async function recheckSimilarity(asg: AssignmentRow, after: string | null): Promise<{ next: string | null; done: number; total: number }> {
  const total = (await first<{ n: number }>("select count(*) n from submission where assignment_id = ?", asg.id))?.n ?? 0;
  const rows = await all<{ id: string; file_name: string; r2_key: string | null }>(
    "select id, file_name, r2_key from submission where assignment_id = ? and id > ? order by id limit ?",
    asg.id,
    after ?? "",
    RECHECK_BATCH,
  );
  const exclude = await starterShingles(asg);
  for (const r of rows) {
    const bytes = r.r2_key ? await getBytes(r.r2_key) : null;
    // A file that is no longer stored keeps the fingerprint it has.
    if (!bytes) continue;
    const sig = minhash(fingerprintText(r.file_name, bytes), exclude);
    await run("update submission set minhash = ? where id = ?", sig ? JSON.stringify(sig) : null, r.id);
  }
  const before = (await first<{ n: number }>("select count(*) n from submission where assignment_id = ? and id <= ?", asg.id, rows.at(-1)?.id ?? after ?? ""))?.n ?? 0;
  if (rows.length === RECHECK_BATCH) return { next: rows[rows.length - 1].id, done: before, total };
  await recomputeNearOf(asg.id);
  return { next: null, done: total, total };
}

/** Works out each file's closest match again from the stored fingerprints. Two files that match are each other's match, whichever came first. */
export async function recomputeNearOf(assignmentId: string): Promise<void> {
  const rows = await all<Fingerprinted & { status: string; minhash: string | null; near_of: string | null }>(
    "select id, file_name, sha256, canvas_user_id, status, minhash, near_of from submission where assignment_id = ? and status != 'cancelled' order by uploaded_at, id",
    assignmentId,
  );
  const sigs = rows.map((r) => parseJson<number[] | null>(r.minhash, null));
  const best = rows.map(() => ({ of: -1, sim: 0 }));
  for (let i = 0; i < rows.length; i++) {
    for (let j = 0; j < i; j++) {
      const [a, b] = [sigs[i], sigs[j]];
      if (!a || !b || rows[i].sha256 === rows[j].sha256 || sameStudent(rows[i], rows[j])) continue;
      const sim = similarity(a, b);
      if (sim < NEAR_THRESHOLD) continue;
      if (sim > best[i].sim) best[i] = { of: j, sim };
      if (sim > best[j].sim) best[j] = { of: i, sim };
    }
  }
  const changes: D1PreparedStatement[] = [];
  rows.forEach((r, i) => {
    const other = rows[best[i].of];
    // An exact duplicate that was skipped is already marked as one.
    const value = other && r.status !== "skipped" ? nearJson(other, best[i].sim) : null;
    if (value !== r.near_of) changes.push(stmt("update submission set near_of = ? where id = ?", value, r.id));
  });
  await batch(changes);
}

type Fingerprinted = { id: string; file_name: string; sha256: string; canvas_user_id: string | null };

/** Two attempts by the same Canvas student are alike because one is a revision of the other. */
const sameStudent = (a: Pick<Fingerprinted, "canvas_user_id">, b: Pick<Fingerprinted, "canvas_user_id">) => !!a.canvas_user_id && a.canvas_user_id === b.canvas_user_id;

const nearJson = (other: Pick<Fingerprinted, "id" | "file_name">, sim: number) =>
  JSON.stringify({ id: other.id, file: other.file_name, pct: Math.round(sim * 100) } satisfies NearOf);

/**
 * Compares a file that was just added with the others in its assignment. Close matches are marked on both
 * sides, since either could be the copy: each is held for review unless someone already reviewed it. The
 * file is stored first, so of two uploaded at the same moment, at least one finds the other.
 */
async function markNearMatches(assignmentId: string, file: Fingerprinted, sig: number[]): Promise<void> {
  const others = await all<Fingerprinted & { minhash: string; status: string }>(
    "select id, file_name, sha256, canvas_user_id, minhash, status from submission where assignment_id = ? and id != ? and sha256 != ? and minhash is not null and status != 'cancelled' order by uploaded_at, id",
    assignmentId,
    file.id,
    file.sha256,
  );
  // A file keeps its closest match, so a new one only replaces it by being closer.
  const mark = (id: string, other: Pick<Fingerprinted, "id" | "file_name">, sim: number) =>
    stmt(
      "update submission set near_of = ? where id = ? and (near_of is null or json_extract(near_of, '$.pct') < ?)",
      nearJson(other, sim),
      id,
      Math.round(sim * 100),
    );
  const changes: D1PreparedStatement[] = [];
  let best: { other: (typeof others)[number]; sim: number } | null = null;
  for (const other of others) {
    if (sameStudent(file, other)) continue;
    const sim = similarity(sig, parseJson<number[]>(other.minhash, []));
    if (sim < NEAR_THRESHOLD) continue;
    if (!best || sim > best.sim) best = { other, sim };
    if (other.status !== "skipped") changes.push(mark(other.id, file, sim));
  }
  if (best) changes.push(mark(file.id, best.other, best.sim));
  await batch(changes);
}

export async function createSubmission(opts: {
  asg: AssignmentRow;
  file: File;
  bytes: Uint8Array;
  userId: string;
  batchId: string | null;
  regradeDuplicates: boolean;
  /** Set for a file imported from Canvas, the only place a student's name comes from. */
  canvas?: { userId: string; student: string; attachmentId: string; attempt: number | null };
}): Promise<{ row: SubmissionRow; queued: boolean }> {
  const { asg, file, bytes } = opts;
  const fileName = (file.name || "file").split("/").pop()!.slice(0, 200);
  const sha = await sha256Hex(bytes);
  const dup = await findDuplicate(asg.id, sha);
  const id = newId();
  const key = submissionKey(asg.id, id, fileName);
  const contentType = file.type || "application/octet-stream";
  await putFile(key, bytes, contentType);

  const sig = minhash(fingerprintText(fileName, bytes), await starterShingles(asg));

  const status: SubmissionStatus = dup && !opts.regradeDuplicates ? "skipped" : "queued";
  const now = new Date().toISOString();
  const history: HistoryEntry[] = [{ who: "", at: now, text: opts.canvas ? "Imported from Canvas" : "Uploaded" }];
  await run(
    `insert into submission (id, assignment_id, file_name, student, sha256, size, content_type, kind, r2_key, status, note,
       uploaded_by, uploaded_at, batch_id, queued_at, minhash, share_token, history, canvas_user_id, canvas_attachment_id, canvas_attempt)
     values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    asg.id,
    fileName,
    (opts.canvas?.student ?? "").slice(0, 200),
    sha,
    bytes.length,
    contentType,
    kindOf(fileName),
    key,
    status,
    status === "skipped" ? `Same as ${dup!.file}` : "",
    opts.userId,
    now,
    opts.batchId,
    status === "queued" ? now : null,
    sig ? JSON.stringify(sig) : null,
    newShareToken(),
    JSON.stringify(history),
    opts.canvas?.userId ?? null,
    opts.canvas?.attachmentId ?? null,
    opts.canvas?.attempt ?? null,
  );
  if (sig && !dup) await markNearMatches(asg.id, { id, file_name: fileName, sha256: sha, canvas_user_id: opts.canvas?.userId ?? null }, sig);
  const row = (await first<SubmissionRow>("select * from submission where id = ?", id))!;
  return { row, queued: status === "queued" };
}

export function exportContext(row: SubmissionRow, asg: AssignmentRow, course: CourseRow, doc: SourceDoc, req?: Request): ExportContext {
  const result = parseJson<GradeResult | null>(row.result, null);
  if (!result || row.score === null) throw badRequest("This file hasn't been graded yet.");
  return {
    courseName: course.name,
    assignmentTitle: asg.title,
    file: row.file_name,
    student: studentName(row),
    sha256: row.sha256,
    points: asg.points,
    score: row.score,
    aiScore: row.ai_score,
    result,
    graded: parseJson<GradedMeta | null>(row.graded_meta, null),
    refLabels: refLabels(doc),
    studentLink: row.share_off ? null : shareUrl(row.share_token, req),
    reviewed: !!row.reviewed,
    reviewedBy: row.reviewed_by,
    usage: parseJson<Usage | null>(row.usage, null),
    costUsd: row.cost_usd,
  };
}

export type DownloadFile = { name: string; data: string | Uint8Array; type: string };

function feedbackHeader(row: SubmissionRow, asg: AssignmentRow): FeedbackHeader {
  const graded = parseJson<GradedMeta | null>(row.graded_meta, null);
  return { title: asg.title, score: row.score ?? 0, points: asg.points, gradedAt: graded?.gradedAt, sha256: row.sha256 };
}

// Graded notebooks are rendered with nbconvert once, when grading finishes, and the HTML is
// stored next to the file, so "Notebook as HTML" downloads and the feedback page don't wait
// for the container. A stored copy is used only while its fingerprint matches the submission.

// Bump when the notebook sent to nbconvert changes, so stored copies are made again.
const NOTEBOOK_HTML_VERSION = 1;

const rendersHtml = (row: SubmissionRow) => row.kind === "notebook" && !!row.r2_key && !!row.result && row.score !== null;

/** Changes whenever the HTML would: a different file, grade, feedback, assignment title or points. */
function notebookHtmlFingerprint(row: SubmissionRow, asg: AssignmentRow): Promise<string> {
  return sha256Hex(JSON.stringify([NOTEBOOK_HTML_VERSION, asg.title, asg.points, row.file_name, row.sha256, row.score, row.graded_meta, row.result]));
}

/** The stored nbconvert HTML of a graded notebook, or null when there is none or it's out of date. */
export async function storedNotebookHtml(row: SubmissionRow, asg: AssignmentRow): Promise<ReadableStream<Uint8Array> | null> {
  if (!rendersHtml(row)) return null;
  const obj = await getEnv().FILES.get(notebookHtmlKey(row.r2_key!));
  if (!obj) return null;
  if (obj.customMetadata?.fp === (await notebookHtmlFingerprint(row, asg))) return obj.body;
  await obj.body.cancel();
  return null;
}

/**
 * Renders a graded notebook, feedback cells included, with nbconvert (lib/server/nbconvert.ts)
 * and stores the HTML next to the file. Null when the file isn't a graded notebook or nbconvert
 * isn't available; callers then use buildDownload's built-in HTML.
 */
export async function renderNotebookHtml(row: SubmissionRow, asg: AssignmentRow, timeoutMs?: number): Promise<Uint8Array | null> {
  const result = parseJson<GradeResult | null>(row.result, null);
  if (!rendersHtml(row) || !result || !hasNbconvert()) return null;
  const doc = await submissionDoc(row);
  if (doc.type !== "notebook") return null;
  const fp = await notebookHtmlFingerprint(row, asg);
  const html = await nbconvertHtml(htmlNotebook(doc, result, feedbackHeader(row, asg)), `${asg.title}: ${row.file_name}`, timeoutMs);
  if (!html) return null;
  await putFile(notebookHtmlKey(row.r2_key!), html, "text/html; charset=utf-8", { fp });
  return html;
}

/**
 * Version of the notebook's stored HTML, for the URL of a page's frame (a new grade gives a new
 * version, so the frame reloads), or null when none is stored yet. A missing or out-of-date copy
 * is made in the background, for downloads and the next visit; the download route also makes a
 * stale copy again when the frame asks for it.
 */
export async function notebookHtmlVersion(row: SubmissionRow, asg: AssignmentRow): Promise<string | null> {
  if (!rendersHtml(row) || row.status !== "graded") return null;
  const [stored, fp] = await Promise.all([getEnv().FILES.head(notebookHtmlKey(row.r2_key!)), notebookHtmlFingerprint(row, asg)]);
  if (stored?.customMetadata?.fp !== fp) waitUntil(renderNotebookHtml(row, asg).catch((err) => console.error("nbconvert render failed", row.id, err)));
  return stored ? fp.slice(0, 16) : null;
}

/** "Notebook as HTML": the stored copy, or a fresh one from nbconvert. Null when neither is available. */
export async function nbconvertDownload(
  row: SubmissionRow,
  asg: AssignmentRow,
): Promise<{ name: string; data: ReadableStream<Uint8Array> | Uint8Array; type: string } | null> {
  const html = (await storedNotebookHtml(row, asg)) ?? (await renderNotebookHtml(row, asg));
  return html && { name: `${baseName(row.file_name)}_graded.html`, data: html, type: "text/html; charset=utf-8" };
}

export async function buildDownload(
  row: SubmissionRow,
  asg: AssignmentRow,
  course: CourseRow,
  format: DownloadFormat,
  req?: Request,
): Promise<DownloadFile> {
  const b = baseName(row.file_name);
  const x = extOf(row.file_name);
  if (format === "original") {
    const bytes = row.r2_key ? await getBytes(row.r2_key) : null;
    if (!bytes) throw badRequest("The original file is no longer stored.");
    return { name: row.file_name, data: bytes, type: row.content_type || "application/octet-stream" };
  }
  const doc = await submissionDoc(row);
  const ctx = exportContext(row, asg, course, doc, req);
  const h = feedbackHeader(row, asg);
  const cells = () => withMath(docViewCells(doc, ctx.result.comments));
  switch (format) {
    case "html":
      return { name: `${b}_graded.html`, data: feedbackHtml(ctx, cells()), type: "text/html; charset=utf-8" };
    case "txt":
      return { name: `${b}_feedback.txt`, data: feedbackTxt(ctx, cells()), type: "text/plain; charset=utf-8" };
    case "json":
      return { name: `${b}_feedback.json`, data: feedbackJson(ctx), type: "application/json" };
    case "ipynb":
      if (doc.type !== "notebook") throw badRequest("Only notebooks can be downloaded as .ipynb.");
      return { name: `${b}_graded.ipynb`, data: annotatedNotebook(doc, ctx.result, h), type: "application/x-ipynb+json" };
    case "src":
      if (doc.type !== "lines") throw badRequest("This format is only for code files.");
      return { name: `${b}_graded.${x}`, data: annotateSource(doc, ctx.result, h), type: "text/plain; charset=utf-8" };
    case "doc":
      if (doc.type !== "paras") throw badRequest("This format is only for text documents.");
      return { name: `${b}_graded.${x}`, data: annotateParas(doc, ctx.result, h), type: x === "md" ? "text/markdown; charset=utf-8" : "text/plain; charset=utf-8" };
    default:
      throw badRequest("Unknown format.");
  }
}

/** The best feedback file for a submission: annotated original when possible, otherwise HTML. */
export function preferredFormat(kind: string, file: string): DownloadFormat {
  const x = extOf(file);
  if (kind === "notebook") return "ipynb";
  if (kind === "code") return "src";
  if (kind === "doc" && (x === "md" || x === "txt")) return "doc";
  return "html";
}

/** For HTML shown in a frame on a Jupygrader page: no scripts, no outside requests, framed only by this site. */
export const INLINE_CSP = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src https://fonts.gstatic.com; frame-ancestors 'self'";

export function contentDisposition(name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "'");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

