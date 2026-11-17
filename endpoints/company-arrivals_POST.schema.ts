import { z } from "zod";
import superjson from "superjson";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const schema = z.object({
  from: day.optional(), to: day.optional(),
  search: z.string().trim().max(80).optional(),
  state: z.enum(["all", "not_arrived", "partial", "no_expected"]).default("all"),
  sort: z.enum(["outstanding_desc", "rate_asc", "arrival_asc", "arrival_desc", "session_asc", "name_asc"]).default("outstanding_desc"),
  page: z.number().int().min(1).max(10000).default(1),
}).strict().refine(v => !v.from || !v.to || v.from <= v.to, "結束日期不可早於開始日期。");
export type InputType = z.infer<typeof schema>;
export type ArrivalLine = { asnNumber: string; lineIndex: number; sku: string | null; name: string | null; expected: number | null; received: number; putaway: number; outstanding: number | null; state: "no_expected" | "not_arrived" | "partial" | "complete" | "over"; arrivalTime: string | null; lastSeenAt: string; session: string | null; possibleCorrection: boolean };
export type Summary = { asns: number; lines: number; expected: number; received: number; receivedForRate: number; outstanding: number; putaway: number; rate: number | null; complete: number; partial: number; notArrived: number; over: number; invalidExpected: number; unassigned: number; incompleteAsns: number; possibleCorrections: number; missingArrivalTime: number };
export type OutputType = { summary: Summary; rows: ArrivalLine[]; total: number; page: number; pageSize: number; attention: { asnNumber: string; outstanding: number; items: number; arrivalTime: string | null }[]; longOpenAsns: number; trend: { recordedAt: string; asns: number; expected: number; received: number; outstanding: number }[]; trendSince: string | null; lastUpdatedAt: string | null; dataFrom: string | null; dataTo: string | null; dateBasis: string };
export async function postCompanyArrivals(input: InputType, init?: RequestInit): Promise<OutputType> {
  const response = await fetch("/_api/company-arrivals", { ...init, method: "POST", credentials: "include", headers: { "Content-Type": "application/json", "X-Shipping-Client": "1" }, body: superjson.stringify(schema.parse(input)), cache: "no-store" });
  const body = superjson.parse<OutputType & { error?: string }>(await response.text());
  if (response.status === 401) { window.dispatchEvent(new Event("shipping-session-expired")); throw new Error("登入已過期，請重新登入。"); }
  if (!response.ok) throw new Error(body.error ?? "無法讀取公司商品到貨資料。");
  return body;
}