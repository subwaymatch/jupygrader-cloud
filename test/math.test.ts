import { describe, expect, it } from "vitest";
import { renderMathMarkdown, withMath } from "@/lib/server/notebook-math";

const math = (html: string) => (html.match(/<math/g) ?? []).length;

describe("math in notebook text", () => {
  it("shows inline and display math", () => {
    expect(renderMathMarkdown(String.raw`Slope $\hat{\beta}_1$ and \\(x^2\\).`)).toMatch(/^<p>Slope <span class="katex"><math[\s\S]+<\/math><\/span>\.<\/p>\n$/);
    expect(math(renderMathMarkdown(String.raw`Both $a_1$ and $b_1$.`))).toBe(2);
    expect(renderMathMarkdown("Then\n$$\na\n\n- b\n$$\ndone")).toMatch(/<p>Then<\/p>\n<div class="math"><span class="katex"><math [^>]*display="block"[\s\S]+<\/div>\n<p>done<\/p>/);
    expect(renderMathMarkdown(String.raw`\begin{align} a &= b \\ c &= d \end{align}`)).toContain("<mtable");
    // Underscores in math aren't emphasis.
    expect(renderMathMarkdown("$x_i$ and $y_i$")).not.toContain("<em>");
  });

  it("leaves money, code and escaped dollars alone", () => {
    for (const text of ["It costs $203 and $5 more.", "From $5-$10.", "`$x$`", String.raw`\$x\$`, "```\n$$a$$\n```", "Just $5"]) expect(math(renderMathMarkdown(text)), text).toBe(0);
  });

  it("shows what isn't valid LaTeX as it was written, and never as HTML", () => {
    expect(renderMathMarkdown(String.raw`$\nope{x$`)).toBe('<p><span class="tex">$\\nope{x$</span></p>\n');
    expect(renderMathMarkdown("$<img src=x onerror=alert(1)>$")).not.toContain("<img");
    expect(renderMathMarkdown(String.raw`$\href{javascript:alert(1)}{x}$`)).not.toMatch(/href="/);
    expect(renderMathMarkdown("<b>hi</b> $x$")).toContain("&lt;b&gt;");
    expect(math(renderMathMarkdown("$" + "x".repeat(6000) + "$"))).toBe(0);
  });

  it("adds HTML only to text cells that may have math", () => {
    const cells = withMath([
      { t: "md", text: "$x$" },
      { t: "md", text: "plain" },
      { t: "md", text: "$x$", plain: true },
      { t: "code", src: "$x$" },
    ]);
    expect(cells.map((c) => "html" in c && !!c.html)).toEqual([true, false, false, false]);
  });
});
