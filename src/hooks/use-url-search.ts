import { useEffect } from "react";

export const GLOBAL_SEARCH_EVENT = "app:global-search";

/**
 * Notify an already-mounted page that the global topbar search navigated
 * to it with a new `?q=` query string.
 */
export function dispatchGlobalSearchQuery(q: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(GLOBAL_SEARCH_EVENT, { detail: q }));
}

/**
 * Populates a page's local `search` state from `?q=` on mount and updates it
 * whenever the global topbar search triggers a lookup for the current page.
 */
export function useUrlSearchSync(setSearch: (q: string) => void): void {
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get("q");
    if (q) setSearch(q);

    const onSearchEvent = (e: Event) => {
      const detail = (e as CustomEvent<string>).detail;
      if (typeof detail === "string") {
        setSearch(detail);
      }
    };

    window.addEventListener(GLOBAL_SEARCH_EVENT, onSearchEvent);
    return () => window.removeEventListener(GLOBAL_SEARCH_EVENT, onSearchEvent);
  }, [setSearch]);
}
