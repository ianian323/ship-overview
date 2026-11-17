export namespace WmsQueryTrace {
  export type Stage = "AUTH" | "REQUEST" | "WMS_CONNECTION" | "ORDER_DATA" | "SHIPPING_DATA" | "PACKAGE_DATA" | "PRODUCT_DATA" | "PRODUCT_NAMES" | "RESULT";
  export type State = "start" | "success" | "info" | "warning" | "error";
  export type Event = { at: string; elapsedMs: number; stage: Stage; state: State; message: string; code?: string; count?: number };
  export type Report = { startedAt: string; finishedAt: string; durationMs: number; events: Event[]; failedStage?: Stage };
  export type Recorder = ReturnType<typeof create>;
  export function create(now: () => number = Date.now) {
    const started = now(); const events: Event[] = [];
    function add(stage: Stage, state: State, message: string, details?: { code?: string; count?: number }) {
      const at = now();
      if (events.length < 80) events.push({ at: new Date(at).toISOString(), elapsedMs: Math.max(0, at - started), stage, state, message, ...(details?.code && /^[A-Z0-9_]{1,64}$/.test(details.code) ? { code: details.code } : {}), ...(Number.isFinite(details?.count) ? { count: details!.count } : {}) });
    }
    function finish(): Report { const ended = now(); return { startedAt: new Date(started).toISOString(), finishedAt: new Date(ended).toISOString(), durationMs: Math.max(0, ended - started), events: [...events], failedStage: events.find(event => event.state === "error")?.stage }; }
    return { add, finish };
  }
}