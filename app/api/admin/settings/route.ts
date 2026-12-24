import { logActivity } from "@/lib/server/activity";
import { badRequest, handle, readJson } from "@/lib/server/http";
import { requireAdmin } from "@/lib/server/session";
import { getSettingsWithKey, saveSettings, type SiteSettings } from "@/lib/server/settings";
import { canvasOrigin } from "@/lib/shared/canvas";
import {
  AI_PROVIDERS,
  apiOrigin,
  cleanOutputPolicy,
  insecureApiAddress,
  isAiProvider,
  KEY_NEEDED_FOR_NEW_ADDRESS,
  MAX_AI_IMAGES,
  type Effort,
} from "@/lib/shared/constants";

/** How the activity log names each setting. */
const SETTING_NAMES: Record<keyof SiteSettings | "aiApiKey", string> = {
  openReg: "open registration",
  domains: "allowed email domains",
  aiProvider: "AI provider",
  aiBaseUrl: "API address",
  aiApiKey: "API key",
  model: "model",
  models: "model list",
  rateInput: "input rate",
  rateCached: "cached input rate",
  rateOutput: "output rate",
  cap: "monthly spending cap",
  capOn: "spending cap on or off",
  concurrency: "files graded at once",
  retention: "retention period",
  aiImages: "plots and images sent to the AI",
  aiInteractive: "interactive outputs sent to the AI",
  reasoningEffort: "reasoning effort",
  canvasUrl: "Canvas address",
};

export const PUT = handle(async (req: Request) => {
  const me = await requireAdmin(req);
  const b = await readJson<Partial<SiteSettings> & { aiApiKey?: string }>(req);
  const patch: Partial<SiteSettings> & { aiApiKey?: string } = {};
  const current = await getSettingsWithKey();
  if (b.openReg !== undefined) patch.openReg = !!b.openReg;
  if (b.domains !== undefined) patch.domains = String(b.domains).slice(0, 1000);
  if (b.aiProvider !== undefined) {
    if (!isAiProvider(b.aiProvider)) throw badRequest("Choose an AI provider.");
    patch.aiProvider = b.aiProvider;
  }
  const provider = AI_PROVIDERS[patch.aiProvider ?? current.aiProvider];
  if (b.aiBaseUrl !== undefined) {
    const u = String(b.aiBaseUrl).trim();
    if (!/^https?:\/\/\S+$/.test(u) || !apiOrigin(u)) throw badRequest(`Enter the API address as a URL, such as ${provider.baseUrl}.`);
    patch.aiBaseUrl = u.replace(/\/+$/, "");
    if (patch.aiBaseUrl !== current.aiBaseUrl && insecureApiAddress(patch.aiBaseUrl))
      throw badRequest("Use an https:// address. Plain http:// would send the API key and students' work unencrypted.");
  }
  if (b.aiApiKey !== undefined && b.aiApiKey !== "") patch.aiApiKey = String(b.aiApiKey).trim();
  // The saved key can't be read back, and it stays that way: pointing the address at another site doesn't send
  // the key there. Whoever changes the address has to have the key.
  if (patch.aiBaseUrl && apiOrigin(patch.aiBaseUrl) !== apiOrigin(current.aiBaseUrl) && current.aiKeySource !== "none" && !patch.aiApiKey)
    throw badRequest(KEY_NEEDED_FOR_NEW_ADDRESS);
  if (b.model !== undefined) {
    const m = String(b.model).trim();
    if (!m) throw badRequest("Choose a model.");
    patch.model = m.slice(0, 200);
  }
  for (const k of ["rateInput", "rateCached", "rateOutput", "cap"] as const) {
    if (b[k] !== undefined) {
      const v = Number(b[k]);
      if (!(v >= 0)) throw badRequest("Rates and the spending cap must be 0 or more.");
      patch[k] = v;
    }
  }
  if (b.capOn !== undefined) patch.capOn = !!b.capOn;
  for (const k of ["aiImages", "aiInteractive"] as const) {
    if (b[k] === undefined) continue;
    const p = cleanOutputPolicy(b[k]);
    if (!p) throw badRequest(`Enter a number from 1 to ${MAX_AI_IMAGES} for how many ${k === "aiImages" ? "images" : "interactive outputs"} to send.`);
    patch[k] = p;
  }
  if (b.concurrency !== undefined) {
    const v = Math.round(Number(b.concurrency));
    if (!(v >= 1 && v <= 20)) throw badRequest("Files graded at once must be between 1 and 20.");
    patch.concurrency = v;
  }
  if (b.retention !== undefined) {
    const v = Math.round(Number(b.retention));
    if (![30, 90, 180, 365].includes(v)) throw badRequest("Choose a retention period.");
    patch.retention = v;
  }
  const efforts: readonly string[] = provider.efforts;
  if (b.reasoningEffort !== undefined) {
    if (b.reasoningEffort !== "" && !efforts.includes(b.reasoningEffort)) throw badRequest(`${provider.label} APIs don't take this reasoning effort.`);
    patch.reasoningEffort = b.reasoningEffort as "" | Effort;
  } else if (current.reasoningEffort && !efforts.includes(current.reasoningEffort)) {
    patch.reasoningEffort = "";
  }
  if (b.canvasUrl !== undefined) {
    const raw = String(b.canvasUrl).trim();
    const origin = raw ? canvasOrigin(raw) : "";
    if (origin === null) throw badRequest("Enter your Canvas address as an https:// URL, such as https://canvas.example.edu.");
    patch.canvasUrl = origin;
  }
  await saveSettings(patch);
  // The form sends every setting, so log the ones that are different now.
  const changed = (Object.keys(patch) as (keyof typeof patch)[]).filter((k) => JSON.stringify(patch[k]) !== JSON.stringify(current[k]));
  if (changed.length) await logActivity({ type: "settings", user: me, text: `Changed site settings: ${changed.map((k) => SETTING_NAMES[k]).join(", ")}` });
  const s = await getSettingsWithKey();
  return Response.json({ ...s, aiApiKey: undefined, aiKeyLast4: s.aiApiKey.slice(-4) });
});
