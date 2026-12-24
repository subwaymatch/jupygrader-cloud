import { requireAssignment, type SubmissionRow } from "@/lib/server/access";
import { logActivity } from "@/lib/server/activity";
import { all, allIn, parseJson } from "@/lib/server/db";
import { handle } from "@/lib/server/http";
import { requireUser } from "@/lib/server/session";
import { chosenIds, contentDisposition, shareUrl, studentName } from "@/lib/server/submissions";
import { scoreColumns, toCsv } from "@/lib/shared/exports";
import type { GradeResult, GradedMeta } from "@/lib/shared/types";

/** Grades as CSV, one row per file, with a column per rubric item. GET has every file; POST {ids} the chosen ones. */
async function gradesCsv(req: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const me = await requireUser(req);
  const { id } = await ctx.params;
  const { asg, course } = await requireAssignment(me, id, "grade");
  const ids = await chosenIds(req);
  const rows = ids
    ? await allIn<SubmissionRow>((q) => `select * from submission where assignment_id = ? and id in (${q})`, [id], ids)
    : await all<SubmissionRow>("select * from submission where assignment_id = ? order by file_name", id);
  // Chunks of a long id list come back one after another, so sort the whole list here, the way SQLite does.
  if (ids) rows.sort((a, b) => (a.file_name < b.file_name ? -1 : a.file_name > b.file_name ? 1 : 0));
  const crit = new Set<string>();
  for (const r of rows) for (const name of scoreColumns(parseJson<GradeResult | null>(r.result, null)?.criteria ?? []).keys()) crit.add(name);
  // Only files from Canvas come with a student's name.
  const named = rows.some((r) => r.canvas_user_id);
  const out: unknown[][] = [["file", ...(named ? ["student"] : []), "status", "score", "points", "ai_score", "reviewed", "needs_review", ...crit, "student_link", "sha256", "graded_at", "rubric_version", "grading_style", "model"]];
  for (const r of rows) {
    const res = parseJson<GradeResult | null>(r.result, null);
    const g = parseJson<GradedMeta | null>(r.graded_meta, null);
    const graded = r.status === "graded";
    const scores = scoreColumns(res?.criteria ?? []);
    const review = graded && !r.reviewed && (res?.confidence === "low" || !!r.near_of);
    out.push([
      r.file_name,
      ...(named ? [studentName(r)] : []),
      r.status,
      graded ? r.score : "",
      asg.points,
      graded ? r.ai_score : "",
      r.reviewed ? "yes" : "no",
      review ? "yes" : "no",
      ...[...crit].map((n) => (graded ? (scores.get(n) ?? "") : "")),
      graded && !r.share_off ? shareUrl(r.share_token, req) : "",
      r.sha256,
      r.graded_at ?? "",
      g?.rubricVersion ?? "",
      g?.style ?? "",
      g?.model ?? "",
    ]);
  }
  await logActivity({ type: "exports", user: me, courseId: course.id, text: `Exported grades for ${asg.title} as CSV` });
  const name = `${asg.title.replace(/[^\w]+/g, "_").replace(/^_|_$/g, "")}_grades.csv`;
  return new Response("﻿" + toCsv(out), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": contentDisposition(name) } });
}

export const GET = handle(gradesCsv);
export const POST = handle(gradesCsv);
