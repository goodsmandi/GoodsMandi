'use client';

import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';

// Filters, search, sorting and page live in the web address. Going back from a student's page
// returns to the same list, and a filtered list can be bookmarked or sent to another admin.
// replaceState changes the address without asking the server for the page again.
export function useListParams() {
  const params = useSearchParams();
  const setParams = useCallback((changes: Record<string, string | number | null>) => {
    const next = new URLSearchParams(window.location.search);
    for (const [key, value] of Object.entries(changes)) {
      if (value === null || value === '' || value === 0) next.delete(key);
      else next.set(key, String(value));
    }
    const query = next.toString();
    window.history.replaceState(null, '', query ? `?${query}` : window.location.pathname);
  }, []);
  return [params, setParams] as const;
}

/** The value of a parameter if it's one of the allowed ones, otherwise the first */
export function oneOf<T extends string>(value: string | null, allowed: readonly T[]): T {
  return allowed.includes(value as T) ? (value as T) : allowed[0];
}

export const pageNumber = (value: string | null) => Math.max(0, Math.floor(Number(value)) || 0);

/** The current time, kept up to date every minute, for "3 hours left" */
export function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}
