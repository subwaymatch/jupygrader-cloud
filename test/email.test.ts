import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getAuth, sendSignInLink } from "@/lib/server/auth";
import { emailConfigured, emailSender, parseAddress, sendEmail } from "@/lib/server/email";
import { resetEnv } from "./helpers/env";
import { addUser } from "./helpers/seed";
import { env } from "cloudflare:workers";

const e = env as unknown as Record<string, unknown>;

/** A stand-in for the send_email binding that keeps what it was asked to send. */
function fakeEmail(fail?: { code: string; message: string }) {
  const sent: Record<string, unknown>[] = [];
  e.EMAIL = {
    send: async (message: Record<string, unknown>) => {
      if (fail) throw Object.assign(new Error(fail.message), { code: fail.code });
      sent.push(message);
      return { messageId: `<${sent.length}@test>` };
    },
  };
  return sent;
}

beforeEach(() => {
  resetEnv();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("parseAddress", () => {
  it("reads a display name and an address", () => {
    expect(parseAddress("Jupygrader <grader@example.edu>")).toEqual({ name: "Jupygrader", email: "grader@example.edu" });
    expect(parseAddress('"Intro to Data" <grader@example.edu>')).toEqual({ name: "Intro to Data", email: "grader@example.edu" });
  });

  it("passes a bare address as a string", () => {
    expect(parseAddress("grader@example.edu")).toBe("grader@example.edu");
    expect(parseAddress("  <grader@example.edu> ")).toBe("grader@example.edu");
  });
});

describe("emailSender", () => {
  it("sends from noreply@ the APP_URL domain", () => {
    e.APP_URL = "https://jupygrader.com";
    expect(emailSender()).toEqual({ name: "Jupygrader", email: "noreply@jupygrader.com" });
  });

  it("prefers EMAIL_FROM", () => {
    e.EMAIL_FROM = "Grader <grader@example.edu>";
    expect(emailSender()).toEqual({ name: "Grader", email: "grader@example.edu" });
  });

  it("has no sender without a public domain", () => {
    for (const url of ["http://localhost:5173", "http://127.0.0.1:8787", "https://jupygrader-cloud.me.workers.dev", "", undefined]) {
      e.APP_URL = url;
      expect(emailSender()).toBeNull();
    }
  });
});

describe("sendEmail", () => {
  it("sends through the EMAIL binding", async () => {
    const sent = fakeEmail();
    expect(emailConfigured()).toBe(true);
    const r = await sendEmail({ to: "ada@example.edu", subject: "Sign in", text: "Hello.", action: { label: "Sign in", url: "https://grader.test/x?t=1" } });
    expect(r).toEqual({ sent: true });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      from: { name: "Jupygrader", email: "noreply@grader.test" },
      to: "ada@example.edu",
      subject: "Sign in",
      text: "Hello.\n\nSign in: https://grader.test/x?t=1",
    });
    expect(sent[0].html).toContain('href="https://grader.test/x?t=1"');
  });

  it("writes the email to the logs without the binding", async () => {
    expect(emailConfigured()).toBe(false);
    const r = await sendEmail({ to: "ada@example.edu", subject: "Sign in", text: "Hello.", action: { label: "Sign in", url: "https://grader.test/x" } });
    expect(r).toEqual({ sent: false });
    expect(String(vi.mocked(console.log).mock.calls[0][0])).toContain("https://grader.test/x");
  });

  it("writes the email to the logs in local development", async () => {
    const sent = fakeEmail();
    e.APP_URL = "http://localhost:5173";
    expect(emailConfigured()).toBe(false);
    expect(await sendEmail({ to: "ada@example.edu", subject: "Hi", text: "Hello." })).toEqual({ sent: false });
    expect(sent).toHaveLength(0);
  });

  it("reports a failed send", async () => {
    fakeEmail({ code: "E_SENDER_DOMAIN_NOT_AVAILABLE", message: "domain not onboarded" });
    expect(await sendEmail({ to: "ada@example.edu", subject: "Hi", text: "Hello." })).toEqual({ sent: false });
    expect(vi.mocked(console.error).mock.calls[0]).toContain("E_SENDER_DOMAIN_NOT_AVAILABLE");
  });
});

describe("sign-in links", () => {
  const link = "https://grader.test/api/auth/magic-link/verify?token=t";

  it("go to an active account, at the address it has on file", async () => {
    await addUser("ada");
    const sent = fakeEmail();
    expect(await sendSignInLink("  Ada@School.TEST ", link)).toEqual({ sent: true });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: "ada@school.test", subject: "Your Jupygrader sign-in link" });
    expect(sent[0].text).toContain(link);
  });

  it("aren't sent to an address without an active account", async () => {
    await addUser("pat", { status: "pending" });
    await addUser("dee", { status: "disabled" });
    const sent = fakeEmail();
    for (const email of ["nobody@school.test", "pat@school.test", "dee@school.test"]) {
      expect(await sendSignInLink(email, link)).toEqual({ sent: false });
    }
    expect(sent).toHaveLength(0);
  });

  // The only test in this file that uses getAuth(): its instance keeps the database it was made with.
  it("get the same reply from the sign-in form whether or not the address has an account", async () => {
    await addUser("ada");
    const sent = fakeEmail();
    const ask = (email: string) =>
      getAuth().handler(
        new Request("https://grader.test/api/auth/sign-in/magic-link", {
          method: "POST",
          headers: { "content-type": "application/json", origin: "https://grader.test" },
          body: JSON.stringify({ email, callbackURL: "/app/courses" }),
        }),
      );
    const known = await ask("ada@school.test");
    const unknown = await ask("stranger@elsewhere.test");
    expect(known.status).toBe(200);
    expect(unknown.status).toBe(200);
    expect(await unknown.json()).toEqual(await known.json());
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].to).toBe("ada@school.test");
  });
});
