import { escapeHtml } from "@/lib/shared/markdown";
import { appUrl, getEnv } from "./env";

export type Email = { to: string; subject: string; text: string; action?: { label: string; url: string } };

type Address = string | { email: string; name: string };

/** Reads `Name <address>` or a bare address. The binding takes a bare address as a plain string. */
export function parseAddress(value: string): Address {
  const m = /^\s*"?([^"<]*?)"?\s*<\s*([^<>\s]+)\s*>\s*$/.exec(value);
  if (!m) return value.trim();
  return m[1] ? { name: m[1], email: m[2] } : m[2];
}

/**
 * Who emails are sent from: EMAIL_FROM, or noreply@ the domain in APP_URL. The domain has to be
 * onboarded under Email Service > Email Sending in the Cloudflare dashboard. Null when there is
 * no public domain to send from, as in local development.
 */
export function emailSender(): Address | null {
  const env = getEnv();
  const from = env.EMAIL_FROM?.trim();
  if (from) return parseAddress(from);
  let host = "";
  try {
    host = new URL(env.APP_URL ?? "").hostname;
  } catch {
    // APP_URL is unset (Previews) or isn't a URL.
  }
  if (!host.includes(".") || host.endsWith(".localhost") || /^[\d.]+$/.test(host) || host.endsWith(".workers.dev")) return null;
  return { name: "Jupygrader", email: `noreply@${host}` };
}

export function emailConfigured(): boolean {
  return !!getEnv().EMAIL && emailSender() !== null;
}

function html(e: Email): string {
  const paras = e.text
    .split(/\n\n+/)
    .map((p) => `<p style="margin:0 0 14px">${escapeHtml(p).replace(/\n/g, "<br>")}</p>`)
    .join("");
  const btn = e.action
    ? `<p style="margin:20px 0"><a href="${escapeHtml(e.action.url)}" style="background:#046ECD;color:#fff;text-decoration:none;padding:10px 16px;border-radius:6px;font-weight:500;display:inline-block">${escapeHtml(e.action.label)}</a></p><p style="margin:0 0 14px;color:#64748B;font-size:13px">Or paste this link into your browser: ${escapeHtml(e.action.url)}</p>`
    : "";
  // Mail clients can only load the logo from a public https address.
  const base = appUrl();
  const logo = base.startsWith("https://")
    ? `<img src="${escapeHtml(base)}/icon-192.png" width="28" height="28" alt="" style="vertical-align:-8px;margin-right:8px">`
    : "";
  return `<div style="font:15px/1.6 system-ui,-apple-system,'Segoe UI',sans-serif;color:#111827;max-width:520px;margin:0 auto;padding:24px"><p style="font-weight:600;font-size:17px;margin:0 0 20px">${logo}Jupygrader</p>${paras}${btn}</div>`;
}

/**
 * Sends an email with Cloudflare Email Service through the EMAIL binding. Without the binding or
 * a sender, the email, including any link, is written to the Worker logs so it can still be used.
 */
export async function sendEmail(e: Email): Promise<{ sent: boolean }> {
  const env = getEnv();
  const text = e.action ? `${e.text}\n\n${e.action.label}: ${e.action.url}` : e.text;
  const from = emailSender();
  if (!env.EMAIL || !from) {
    const why = !env.EMAIL ? "no EMAIL binding" : "no sender: set EMAIL_FROM or a public APP_URL";
    console.log(`[email not sent: ${why}] to=${e.to} subject="${e.subject}"\n${text}`);
    return { sent: false };
  }
  try {
    await env.EMAIL.send({ from, to: e.to, subject: e.subject, text, html: html(e) });
    return { sent: true };
  } catch (err) {
    // Email Service errors carry a code, such as E_SENDER_DOMAIN_NOT_AVAILABLE when the sender's
    // domain isn't onboarded, or E_DAILY_LIMIT_EXCEEDED.
    const code = (err as { code?: unknown } | null)?.code;
    console.error("Email failed", typeof code === "string" ? code : "", err instanceof Error ? err.message : err);
    return { sent: false };
  }
}
