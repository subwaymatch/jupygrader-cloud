import { waitUntil } from "cloudflare:workers";
import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { magicLink } from "better-auth/plugins";
import { db, first } from "./db";
import { appUrl, getEnv } from "./env";
import { sendEmail } from "./email";
import { consume } from "./rate-limit";

/**
 * Emails a sign-in link, but only to an active account. better-auth sends one to whatever address it's
 * given, which would let anyone use the sign-in form to email strangers; and an account that's pending
 * or deactivated couldn't use the link anyway.
 */
export async function sendSignInLink(email: string, url: string): Promise<{ sent: boolean }> {
  const u = await first<{ email: string; status: string }>('select email, status from "user" where lower(email) = ?', email.trim().toLowerCase());
  if (u?.status !== "active") {
    console.log("[sign-in link not sent: no active account for that address]");
    return { sent: false };
  }
  return sendEmail({
    to: u.email,
    subject: "Your Jupygrader sign-in link",
    text: "Use this link to sign in to Jupygrader. It works once and expires in 15 minutes. If you didn't ask for it, ignore this email.",
    action: { label: "Sign in", url },
  });
}

function createAuth() {
  const env = getEnv();
  const base = appUrl();
  return betterAuth({
    appName: "Jupygrader",
    // Without APP_URL (Worker Previews), better-auth takes the address from each request.
    baseURL: env.APP_URL ? base : undefined,
    secret: env.BETTER_AUTH_SECRET,
    database: db(),
    trustedOrigins: async (request) => [base, request ? new URL(request.url).origin : undefined],
    emailAndPassword: {
      enabled: true,
      // Accounts are created by /api/register (instructor requests) and invitations, never directly.
      disableSignUp: true,
      minPasswordLength: 8,
      maxPasswordLength: 128,
      resetPasswordTokenExpiresIn: 60 * 60,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => {
        await sendEmail({
          to: user.email,
          subject: "Reset your Jupygrader password",
          text: `Hi ${user.name},\n\nSomeone asked to reset the password for your Jupygrader account. The link expires in 1 hour. If it wasn't you, ignore this email.`,
          action: { label: "Choose a new password", url },
        });
      },
    },
    user: {
      additionalFields: {
        isAdmin: { type: "boolean", defaultValue: false, input: false },
        status: { type: "string", defaultValue: "pending", input: false },
        notifyEmail: { type: "boolean", defaultValue: true, input: false },
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 14,
      updateAge: 60 * 60 * 24,
    },
    // Counted in D1 (lib/server/rate-limit.ts). better-auth's default keeps counts in memory, which on Workers
    // is one short-lived instance among many, so sign-in attempts were barely limited.
    rateLimit: { enabled: true, window: 60, max: 30, customStorage: { consume: (key, rule) => consume(`auth:${key}`, rule) } },
    plugins: [
      magicLink({
        disableSignUp: true,
        expiresIn: 60 * 15,
        // In the background, so the form's reply takes as long whether or not the address has an account.
        sendMagicLink: async ({ email, url }) => {
          waitUntil(sendSignInLink(email, url).catch((err) => console.error("Sign-in link failed", err)));
        },
      }),
    ],
    databaseHooks: {
      session: {
        create: {
          before: async (session) => {
            const u = await first<{ status: string }>('select status from "user" where id = ?', session.userId);
            if (!u) throw new APIError("UNAUTHORIZED", { message: "No account for that email." });
            if (u.status === "pending")
              throw new APIError("FORBIDDEN", {
                message: "Your account is waiting for an administrator to approve it. You'll get an email when it's ready.",
              });
            if (u.status === "disabled")
              throw new APIError("FORBIDDEN", { message: "This account has been deactivated. Ask an administrator if you think that's a mistake." });
            if (u.status !== "active") throw new APIError("FORBIDDEN", { message: "This account can't sign in." });
          },
        },
      },
    },
    advanced: {
      // Cloudflare sets CF-Connecting-IP itself. X-Forwarded-For can carry whatever the client sent, and with
      // more than one address in it better-auth has no IP at all and puts every visitor in one shared count.
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip", "x-forwarded-for"] },
      database: {
        generateId: () => crypto.randomUUID(),
        // The schema comes from migrations/, so skip better-auth's check of it. The check reads every table's
        // layout when a Worker instance starts, which after a deploy is every instance at once.
        validateSchema: false,
      },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;

let instance: Auth | null = null;

export function getAuth(): Auth {
  if (!instance) instance = createAuth();
  return instance;
}
