import superjson from "superjson";
export type OutputType = {
  inbound: { asnNumber: string; sku: string; name: string | null; expected: number | null; received: number | null; putaway: number | null; stage: string | null; updatedAt: string | null }[];
  stockTrend: { day:string; total:number|null; available:number|null; allocated:number|null; sampledSkus:number }[];
  shippedTrend: { day: string; orders: number; units: number | null }[];
  coveredSkus: number;
  errors: { stock?:string; shipped?:string; inbound?:string };
};
export async function getInventoryInsights(init?: RequestInit): Promise<OutputType> {
  const response = await fetch("/_api/inventory-insights", { ...init, credentials: "include", headers: { ...init?.headers, "X-Shipping-Client": "1" }, cache: "no-store" });
  const raw = await response.text();
  if(response.status===401){ window.dispatchEvent(new Event("shipping-session-expired")); throw new Error("登入已過期。"); }
  if(!response.ok) { let msg="無法讀取庫存分析。"; try { const x=superjson.parse<{error?:string}>(raw); if(x.error)msg=x.error; } catch {} throw new Error(msg); }
  return superjson.parse<OutputType>(raw);
}