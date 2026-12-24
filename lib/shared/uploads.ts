/** Files sent together arrive one after another, so a longer wait than this between two starts a new upload. */
const GAP_MS = 30_000;

/** Which upload each file came in, by id: 0 for the first. Files in the same upload share a number, so a class can be listed by name within it. */
export function uploadOrder(files: { id: string; uploadedAt: string }[]): Map<string, number> {
  const order = new Map<string, number>();
  let group = -1;
  let last = -Infinity;
  for (const f of [...files].sort((a, b) => (a.uploadedAt < b.uploadedAt ? -1 : a.uploadedAt > b.uploadedAt ? 1 : 0))) {
    const at = Date.parse(f.uploadedAt);
    if (at - last > GAP_MS) group++;
    last = at;
    order.set(f.id, group);
  }
  return order;
}
