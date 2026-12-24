import { renderMarkdown } from "@/lib/shared/markdown";

/** Feedback text. The AI writes it in Markdown, most often `code` and short code blocks. */
export function Comment({ text, className = "" }: { text: string; className?: string }) {
  return <div className={("comment " + className).trim()} dangerouslySetInnerHTML={{ __html: renderMarkdown(text, true) }} />;
}
