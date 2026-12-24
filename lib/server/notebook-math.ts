import katex from "katex";
import { Marked, type TokenizerAndRendererExtension } from "marked";
import { escapeHtml, markdownOptions, renderMarkdown } from "@/lib/shared/markdown";
import type { ViewCell } from "@/lib/shared/types";

// Notebook text cells are often full of LaTeX. It's turned into MathML here, on the server: browsers show
// MathML themselves, so the page needs no math library, fonts or styles.

/** Longer than any formula a person writes; it keeps a crafted cell from taking the Worker's time. */
const MAX_TEX = 5000;

function mathml(tex: string, displayMode: boolean, source: string): string {
  if (tex.length <= MAX_TEX) {
    try {
      return katex.renderToString(tex, { displayMode, output: "mathml", throwOnError: true, strict: false, trust: false, maxExpand: 500 });
    } catch {
      /* Not valid LaTeX, or a command KaTeX doesn't know: show it as it was written. */
    }
  }
  return `<span class="tex">${escapeHtml(source.trim())}</span>`;
}

const ENV = "(?:equation|align|gather|alignat|eqnarray|multline)\\*?";
const BLOCK = new RegExp(String.raw`^ {0,3}(?:\$\$([\s\S]+?)\$\$|\\\\?\[([\s\S]+?)\\\\?\]|(\\begin\{(${ENV})\}[\s\S]+?\\end\{\4\}))[ \t]*(?:\n+|$)`);
const BLOCK_START = new RegExp(String.raw`(?:^|\n) {0,3}(?:\$\$|\\\\?\[|\\begin\{${ENV}\})`);

const block: TokenizerAndRendererExtension = {
  name: "mathBlock",
  level: "block",
  start(src) {
    const m = BLOCK_START.exec(src);
    return m ? m.index + (m[0].startsWith("\n") ? 1 : 0) : undefined;
  },
  tokenizer(src) {
    const m = BLOCK.exec(src);
    // KaTeX has no multline, and its eqnarray is align.
    if (m) return { type: "mathBlock", raw: m[0], tex: (m[1] ?? m[2] ?? m[3]).replace(/\{(?:multline|eqnarray)(\*?)\}/g, "{align$1}") };
  },
  renderer: (t) => `<div class="math">${mathml(t.tex, true, t.raw)}</div>\n`,
};

// A dollar sign is also money. As in Pandoc, math starts with a $ that has no space after it and ends with
// one that has no space before it and no digit after it, so "$203 and $5" stays as it is.
const INLINE = /^(?:\$\$([^$]+?)\$\$|\$(?![\s$])((?:\\[\s\S]|[^\\$])*?)(?<![\s\\])\$(?!\d)|\\\\?\(([\s\S]+?)\\\\?\))/;

const inline: TokenizerAndRendererExtension = {
  name: "mathInline",
  level: "inline",
  start(src) {
    const i = src.search(/\$|\\\\?\(/);
    return i < 0 ? undefined : i;
  },
  tokenizer(src) {
    const m = INLINE.exec(src);
    if (m && (m[1] ?? m[2] ?? m[3]).trim()) return { type: "mathInline", raw: m[0], tex: m[1] ?? m[2] ?? m[3], display: m[1] !== undefined };
  },
  renderer: (t) => mathml(t.tex, t.display, t.raw),
};

const marked = new Marked(markdownOptions, { extensions: [block, inline] });

const MAYBE_MATH = /\$|\\\\?[([]|\\begin\{/;

/** A notebook's Markdown as HTML, with its math as MathML. Like renderMarkdown, it's safe for untrusted text. */
export function renderMathMarkdown(md: string): string {
  if (!MAYBE_MATH.test(md)) return renderMarkdown(md);
  try {
    return marked.parse(md, { async: false }) as string;
  } catch {
    return renderMarkdown(md);
  }
}

/** Adds the ready-made HTML to text cells that may have math. The rest are rendered where they're shown. */
export function withMath(cells: ViewCell[]): ViewCell[] {
  return cells.map((c) => (c.t === "md" && !c.plain && MAYBE_MATH.test(c.text) ? { ...c, html: renderMathMarkdown(c.text) } : c));
}
