import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";

let refreshOnArrival = false;

/**
 * Opens another page after something was added, copied or deleted, and reloads what stays on screen around
 * it, such as the sidebar's courses and assignments. The router skips a refresh() that directly follows a
 * push(), so the refresh waits until the new page is open (useRefreshOnArrival, in the app shell).
 */
export function pushFresh(router: ReturnType<typeof useRouter>, href: string): void {
  refreshOnArrival = true;
  router.push(href);
}

export function useRefreshOnArrival(): void {
  const router = useRouter();
  const pathname = usePathname();
  useEffect(() => {
    if (!refreshOnArrival) return;
    refreshOnArrival = false;
    router.refresh();
  }, [pathname, router]);
}
