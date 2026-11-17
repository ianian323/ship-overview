import superjson from "superjson";
type Pair = { created: number; shipped: number };
export type RiskSku = { sku: string; name: string | null; openOrders: number; neededQuantity: number | null; available: number | null; total: number | null; allocated: number | null; checked: boolean };
export type OutputType = {
  lastUpdatedAt: string | null; coverageFrom: string | null;
  today: Pair; yesterday: Pair;
  open: number; held: number; cancelled30: number; exceptions: number;
  aging: { upTo1: number; from2To3: number; from4To7: number; over7: number; unknown: number };
  shipDays: { average: number | null; median: number | null; sample: number };
  trend: { day: string; created: number; shipped: number }[];
  inventoryRisk: { skusInOpenOrders: number; zeroAvailable: number; unchecked: number; top: RiskSku[] };
  topShipped: { sku: string; name: string | null; quantity: number; orders: number }[];
};
export async function getDashboard(init?: RequestInit): Promise<OutputType> {
  const response = await fetch("/_api/dashboard", { ...init, credentials: "include", headers: { "X-Shipping-Client": "1" }, cache: "no-store" });
  const text = await response.text();
  if (response.status === 401) { window.dispatchEvent(new window.Event("shipping-session-expired")); throw new Error("登入已過期，請重新登入。"); }
  if (!response.ok) throw new Error(superjson.parse<{ error?: string }>(text).error ?? "無法讀取營運數據。");
  return superjson.parse<OutputType>(text);
}
