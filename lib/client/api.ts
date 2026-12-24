"use client";

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

/** Fetches a JSON API route and throws ApiError with the server's message on failure. */
export async function api<T = unknown>(path: string, opts: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  const init: RequestInit = { method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"), signal: opts.signal, headers: {} };
  if (opts.body instanceof FormData) init.body = opts.body;
  else if (opts.body !== undefined) {
    init.body = JSON.stringify(opts.body);
    (init.headers as Record<string, string>)["Content-Type"] = "application/json";
  }
  const res = await send(path, init);
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* non-JSON */
  }
  if (!res.ok) throw failure(data, res.status);
  return data as T;
}

const failure = (data: unknown, status: number) => new ApiError((data as { error?: string } | null)?.error || `Request failed (${status}).`, status);

async function send(path: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(path, init);
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    throw new ApiError("Couldn't reach Jupygrader. Check your connection and try again.", 0);
  }
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return "Something went wrong. Try again.";
}

/**
 * Downloads a file the server makes, such as a zip, and throws ApiError when it can't. With `ids` it's made for
 * those files only; they go in the request's body, since a large class's don't fit in an address.
 */
export async function downloadFile(path: string, ids?: string[]): Promise<void> {
  const res = await send(path, ids ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids }) } : {});
  if (!res.ok) throw failure(await res.json().catch(() => null), res.status);
  const name = /filename\*=UTF-8''([^;]+)/.exec(res.headers.get("Content-Disposition") || "")?.[1];
  downloadBlob(name ? decodeURIComponent(name) : "download", await res.blob());
}

/** Triggers a browser download of a Blob or a server URL. */
export function downloadBlob(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function downloadUrl(url: string) {
  const a = document.createElement("a");
  a.href = url;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

