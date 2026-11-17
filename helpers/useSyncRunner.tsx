// Frontend hook: runs a manual WMS update (start, then keep calling "continue" until finished).
// Shared by 出貨進度 and 營運數據 so both buttons behave identically.
import { useEffect, useRef, useState } from "react";
import { postSyncRun } from "../endpoints/sync-run_POST.schema";
import type { SyncRunView } from "../endpoints/sync-status_GET.schema";
import { WmsQueries } from "./WmsQueries";

export function useSyncRunner() {
  const invalidate = WmsQueries.useInvalidateWmsData();
  const [run, setRun] = useState<SyncRunView | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  async function go(resumeId?: string) {
    setBusy(true); setError("");
    try {
      let current = (await postSyncRun(resumeId ? { action: "continue", runId: resumeId } : { action: "start" })).run;
      if (alive.current) setRun(current);
      while (alive.current && current.status === "running") {
        current = (await postSyncRun({ action: "continue", runId: current.id })).run;
        if (alive.current) setRun(current);
      }
      if (current.status === "failed" && alive.current) setError(current.errorMessage ?? "更新未完成。");
    } catch (problem) { if (alive.current) setError(problem instanceof Error ? problem.message : "更新未完成，請再試一次。"); }
    finally { void invalidate(); if (alive.current) setBusy(false); }
  }
  return { run, error, busy, start: () => go(), resume: (id: string) => go(id) };
}
