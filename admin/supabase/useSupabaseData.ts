/* Loads data for an admin page and, if asked, fetches it again every few seconds while the page is on screen.
   If a refresh fails, the last good data stays on screen with isStale = true, so a Wi-Fi blip doesn't blank the page.
   onlyWhenChanged: the timed refresh first asks whether any order, table or setting changed (adminLiveChanges.ts) and
   loads the data again only then. reload() always loads it. */
import { useCallback, useEffect, useRef, useState } from "react";
import { createChangeCheck, readChangeNumber } from "./adminLiveChanges";
import { problemMessage } from "./adminSupabaseRequests";

export type SupabaseDataState<Data> =
  | { status: "loading" }
  | { status: "problem"; message: string }
  | { status: "ready"; data: Data; isStale: boolean };

export function useSupabaseData<Data>(read: () => Promise<Data>, refreshEveryMs = 0, { onlyWhenChanged = false } = {}) {
  const [state, setState] = useState<SupabaseDataState<Data>>({ status: "loading" });
  const readRef = useRef(read);
  readRef.current = read;

  const [changeCheck] = useState(createChangeCheck);
  const started = useRef(0), shown = useRef(0); // loads begun, and the newest one on screen: a slow old answer never replaces a newer one

  const load = useCallback(async (evenIfUnchanged: boolean) => {
    const number = onlyWhenChanged ? await readChangeNumber() : null;
    if (!evenIfUnchanged && changeCheck.isUpToDate(number)) {
      setState((current) => ({ ...current })); // same data, drawn again: times like "5 min ago" keep moving
      return;
    }
    const round = ++started.current, readAt = Date.now();
    try {
      const data = await readRef.current();
      if (round < shown.current) return;
      shown.current = round;
      changeCheck.loaded(number, readAt);
      setState({ status: "ready", data, isStale: false });
    } catch (problem) {
      if (round < shown.current) return;
      shown.current = round;
      changeCheck.failed();
      setState((current) => (current.status === "ready" ? { ...current, isStale: true } : { status: "problem", message: problemMessage(problem) }));
    }
  }, [changeCheck, onlyWhenChanged]);
  const reload = useCallback(() => load(true), [load]);

  useEffect(() => {
    void reload();
    if (!refreshEveryMs) return;
    const refreshIfVisible = () => { if (document.visibilityState === "visible") void load(false); };
    const timer = window.setInterval(refreshIfVisible, refreshEveryMs);
    document.addEventListener("visibilitychange", refreshIfVisible); // coming back to the tab: up to date at once
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", refreshIfVisible); };
  }, [load, reload, refreshEveryMs]);

  return { state, reload };
}
