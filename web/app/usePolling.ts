"use client";

import { useEffect, useState } from "react";

/**
 * Keep server data fresh by asking for it again every few seconds. Stops while
 * the tab is hidden or `enabled` is false, and catches up when it is shown again.
 */
export function usePolling<T>(url: string, initial: T, enabled: boolean, everyMs = 5_000) {
  const [data, setData] = useState(initial);
  const [online, setOnline] = useState(true);

  // The page was rendered again on the server, for example after a refund.
  useEffect(() => setData(initial), [initial]);

  useEffect(() => {
    if (!enabled) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let loading = false;

    async function load() {
      clearTimeout(timer);
      if (document.hidden || loading) return;
      loading = true;
      try {
        const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(20_000)]);
        const response = await fetch(url, { signal });
        if (!response.ok) throw new Error(`The server answered ${response.status}`);
        const next = (await response.json()) as T;
        if (abort.signal.aborted) return;
        setData(next);
        setOnline(true);
      } catch {
        if (abort.signal.aborted) return;
        setOnline(false); // keep showing the last answer and try again
      } finally {
        loading = false;
      }
      timer = setTimeout(load, everyMs);
    }

    timer = setTimeout(load, everyMs);
    document.addEventListener("visibilitychange", load);
    return () => {
      abort.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", load);
    };
  }, [url, enabled, everyMs]);

  return { data, online };
}
