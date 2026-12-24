/**
 * `path` when it leads to a page of this site, otherwise `fallback`. For addresses that come from a link, such
 * as where to go after signing in. It's resolved the way a browser does it, since "/\\other.example" and
 * "/<tab>/other.example" also lead to another site.
 */
export function localPath(path: string | null | undefined, fallback: string): string {
  if (!path?.startsWith("/")) return fallback;
  try {
    return new URL(path, "https://this-site.invalid").origin === "https://this-site.invalid" ? path : fallback;
  } catch {
    return fallback;
  }
}
