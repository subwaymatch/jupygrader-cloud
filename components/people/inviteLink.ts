import { toast } from "@/components/ui/Toast";
import { api, copyText, errorMessage } from "@/lib/client/api";
import { plural } from "@/lib/shared/format";

/** For invitations that were made but whose email couldn't be sent. */
export const unsentNote = (emails: string[]) =>
  `The email to ${emails.length > 3 ? plural(emails.length, "person", "people") : emails.join(", ")} couldn't be sent. Choose "Copy a new invite link" from their menu and send it yourself.`;

/**
 * Gives an invitation a fresh link, which ends the old one, and emails it. With `copy`, or when the email
 * couldn't be sent, the link goes to the clipboard, and says so: the page never shows it again.
 */
export async function renewInvitation(id: string, email: string, copy = false): Promise<boolean> {
  try {
    const r = await api<{ link: string; emailed: boolean }>(`/api/invitations/${id}/resend`, { method: "POST" });
    if (r.emailed && !copy) {
      toast(`Invitation sent to ${email}`);
      return true;
    }
    const why = copy ? "" : `The email to ${email} couldn't be sent. `;
    if (await copyText(r.link)) toast(`${why}Invite link copied${copy ? ". Earlier links no longer work." : ", so you can send it yourself."}`, { timeout: 7000 });
    else
      // Some browsers only allow copying right after a click, which the request has used up.
      toast(`${why}The new invite link is ready.`, {
        timeout: 30_000,
        action: { label: "Copy link", onClick: async () => toast((await copyText(r.link)) ? "Invite link copied" : "Couldn't copy the link") },
      });
    return true;
  } catch (err) {
    toast(errorMessage(err), { error: true });
    return false;
  }
}
