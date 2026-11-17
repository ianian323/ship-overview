import superjson from "superjson";
export type ArrivalItem = {
  sku: string; name: string | null;
  /** 應到 */ expected: number; /** 已點收 */ received: number; /** 已上架 */ putaway: number;
  rate: number | null;
  state: "not_arrived" | "partial" | "complete" | "over" | "no_expected";
  inboundOrders: number; openInboundOrders: number; lastReceivedAt: string | null;
  /** "note": session taken from the inbound order's 備註; "sku": inferred from the SKU / product name. */
  source: "note" | "sku" | "manual";
};
export type ArrivalTotals = { skus: number; expected: number; received: number; putaway: number; rate: number | null; notArrived: number; partial: number; complete: number };
export type ArrivalGroup = { date: string; host: string; sessionId: string | null; sessionCode: string | null; cart: string | null } & ArrivalTotals;
export type OverviewOutput = { lastUpdatedAt: string | null; groups: ArrivalGroup[]; unassigned: ArrivalTotals };
export type DetailOutput = { lastUpdatedAt: string | null; totals: ArrivalTotals; items: ArrivalItem[]; /** distinct 入庫單備註 that placed items in this session */ notes: string[]; pendingDateAsns: number };
export type OutputType = OverviewOutput;
export async function getArrivalOverview(init?: RequestInit): Promise<OverviewOutput> {
  const response = await fetch("/_api/arrival-overview", { ...init, credentials: "include", headers: { "X-Shipping-Client": "1" }, cache: "no-store" });
  const text = await response.text();
  if (response.status === 401) { window.dispatchEvent(new window.Event("shipping-session-expired")); throw new Error("登入已過期，請重新登入。"); }
  if (!response.ok) throw new Error(superjson.parse<{ error?: string }>(text).error ?? "無法讀取到貨率。");
  return superjson.parse<OverviewOutput>(text);
}
