// Headers added to every response the Worker sends (worker/index.ts).

/**
 * Pages whose address carries a secret: a student link, an invitation, or a link from an email.
 * Links that leave them are plain `<a>`s, which load the next page in full. With `<Link>`, going
 * Back could return to the secret address inside a page that analytics runs on, and be recorded.
 */
const SECRET_PATH = /^\/(r|invite|confirm-email|reset-password)(\/|$)/;

/**
 * Where Cloudflare Web Analytics' script comes from. Cloudflare adds the script to each page after
 * the Worker has sent it, and the script reports to this site's own /cdn-cgi/rum.
 */
const ANALYTICS = "https://static.cloudflareinsights.com";

/**
 * What a page may load. Everything comes from this site, except the fonts in app/layout.tsx and
 * the analytics script. Scripts and styles written into the page are allowed because the framework
 * streams the page that way; scripts from anywhere else, plugins, frames on other sites and forms
 * posting elsewhere are not. `dev` adds what Vite's dev server needs. `secret` is for a page whose
 * address carries a secret: analytics records addresses, so it doesn't run there.
 */
export function pageCsp({ dev = false, secret = false } = {}): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${secret ? "" : " " + ANALYTICS}${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob:",
    `connect-src 'self'${dev ? " ws: wss:" : ""}`,
    "worker-src 'self' blob:",
    "frame-src 'self'",
    "frame-ancestors 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ");
}

/** A copy of the response with the security headers set. Headers a route set itself, such as the stricter policy on notebook HTML, are kept. */
export function withSecurityHeaders(req: Request, res: Response, dev = false): Response {
  // A WebSocket upgrade can't be copied, and has no page to protect.
  if (res.status === 101) return res;
  const url = new URL(req.url);
  const secret = SECRET_PATH.test(url.pathname);
  const out = new Response(res.body, res);
  const h = out.headers;
  const set = (name: string, value: string) => {
    if (!h.has(name)) h.set(name, value);
  };
  set("X-Content-Type-Options", "nosniff");
  set("X-Frame-Options", "SAMEORIGIN");
  set("Referrer-Policy", secret ? "no-referrer" : "strict-origin-when-cross-origin");
  set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()");
  if (url.protocol === "https:") set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  if ((h.get("Content-Type") || "").includes("text/html")) set("Content-Security-Policy", pageCsp({ dev, secret }));
  return out;
}
