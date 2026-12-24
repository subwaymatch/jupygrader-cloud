import Link from "next/link";
import { notFound } from "next/navigation";
import { StudentNotebook } from "@/components/notebook/NotebookFrame";
import { NotebookView } from "@/components/notebook/NotebookView";
import { Comment } from "@/components/ui/Comment";
import { Icon } from "@/components/ui/Icon";
import { LocalTime } from "@/components/ui/LocalTime";
import { Logo } from "@/components/ui/Logo";
import { Mascot } from "@/components/ui/Mascot";
import { getCourseAccess } from "@/lib/server/access";
import { parseJson } from "@/lib/server/db";
import { currentUser } from "@/lib/server/session";
import { sharedSubmission } from "@/lib/server/share";
import { submissionDoc } from "@/lib/server/storage";
import { notebookHtmlVersion } from "@/lib/server/submissions";
import { docViewCells, labelFor, refLabels } from "@/lib/shared/document";
import { fmtScore } from "@/lib/shared/format";
import type { GradeResult, GradedMeta } from "@/lib/shared/types";

export const metadata = { title: "Your feedback", robots: { index: false, follow: false } };

export default async function StudentPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ preview?: string }> }) {
  const { token } = await params;
  const sp = await searchParams;
  const shared = await sharedSubmission(token);
  let back: string | null = null;
  if (sp.preview && shared) {
    const me = await currentUser();
    if (me && (await getCourseAccess(me, shared.course.id))) back = `/app/submissions/${shared.sub.id}`;
  }

  // app/r/[token]/not-found.tsx says the link is no longer active, with a 404 status.
  if (!shared) notFound();
  // A file flagged for review opens for its student once someone has reviewed it. Course staff can preview it before.
  if (shared.held && !back) {
    return (
      <div className="student-page">
        <div className="student-wrap">
          <Logo size={24} />
          <div className="student-card" style={{ alignItems: "flex-start" }}>
            <Mascot pose="reading" size={96} />
            <h1 className="h1">Your feedback isn&apos;t ready yet</h1>
            <p className="muted" style={{ lineHeight: 1.6 }}>
              Your instructor is still reviewing this one. Try this link again later.
            </p>
          </div>
        </div>
      </div>
    );
  }

  const { sub, asg, course } = shared;
  const result = parseJson<GradeResult>(sub.result, { criteria: [], comments: [], summary: "", confidence: "high", lowReason: "" });
  const graded = parseJson<GradedMeta | null>(sub.graded_meta, null);
  const doc = await submissionDoc(sub);
  const cells = docViewCells(doc, result.comments);
  const labels = refLabels(doc);
  const fbFormat = sub.kind === "notebook" ? "ipynb" : "html";
  // Graded notebooks show their nbconvert HTML, feedback cells included, once it has been made.
  const htmlVersion = await notebookHtmlVersion(sub, asg);

  return (
    <div className="student-page">
      {back && (
        <div className="preview-bar">
          <span>
            {shared.held
              ? "Preview of the student view. The student can't open this link until the file is marked reviewed."
              : "Preview of the student view. Students see this page without the bar."}
          </span>
          <Link href={back} className="btn btn--sm" style={{ background: "#334155", color: "#fff" }}>
            Back to grading
          </Link>
        </div>
      )}
      <div className="student-wrap">
        <Logo size={24} />
        <div className="student-card">
          <div className="stack" style={{ gap: 2 }}>
            <span className="muted">{course.name}</span>
            <h1 className="h1">{asg.title}</h1>
          </div>
          <span className="muted mono" style={{ fontSize: 13 }}>
            {sub.file_name}
          </span>
          <div className="fb-score">
            <span className="fb-score__n">{fmtScore(sub.score)}</span>
            <span className="fb-score__of">/ {asg.points}</span>
          </div>
          {graded?.gradedAt && (
            <span className="muted">
              Graded <LocalTime iso={graded.gradedAt} format="fullDay" />
            </span>
          )}
          <Comment text={result.summary} />
        </div>

        <section className="student-card">
          <h2 className="h2">Rubric</h2>
          <div>
            {result.criteria.map((c, i) => (
              <div className="crit" key={i}>
                <div className="crit__top">
                  <span className="crit__name">{c.name}</span>
                  <span className="crit__score">
                    {c.earned} / {c.pts}
                  </span>
                </div>
                {c.comment && <Comment className="crit__comment" text={c.comment} />}
                {c.refs.length > 0 && (
                  <div className="crit__chips">
                    <span>See</span>
                    {c.refs.map((r) => (
                      <a key={r} className="chip chip--blue chip--mono" href={`#nb-${r.replace(/[^\w-]/g, "_")}`}>
                        {labelFor(r, labels)}
                      </a>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>

        <section className="stack" style={{ gap: 12 }}>
          <div className="row" style={{ justifyContent: "space-between" }}>
            <h2 className="h2">Your work, with comments</h2>
            <a className="btn btn--secondary btn--sm" href={`/r/${token}/download?format=${fbFormat}`}>
              <Icon name="download" size={14} />
              {sub.kind === "notebook" ? "Notebook with feedback" : "Download feedback"}
            </a>
          </div>
          {htmlVersion ? (
            <div className="student-card" style={{ padding: 0, overflow: "hidden" }}>
              <StudentNotebook src={`/r/${token}/download?format=html&inline=1&v=${htmlVersion}`} />
            </div>
          ) : (
            <div className="student-card" style={{ background: "var(--c-bg-subtle)", boxShadow: "none", padding: "16px 0" }}>
              <NotebookView cells={cells} scope="nb" />
            </div>
          )}
        </section>

        <footer className="muted" style={{ fontSize: 13, lineHeight: 1.6 }}>
          Graded with AI and reviewed by your course staff as needed. Ask your instructor if something looks wrong.
          <br />
          File fingerprint (SHA-256): <span className="mono">{sub.sha256.slice(0, 16)}</span>
        </footer>
      </div>
    </div>
  );
}
