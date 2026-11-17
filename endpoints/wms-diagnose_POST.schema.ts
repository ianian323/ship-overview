import superjson from "superjson";
import { schema as lookupSchema, type OutputType as LookupResult } from "./wms-lookup_POST.schema";
export const schema = lookupSchema;
export type InputType = { number: string };
export type Check = { id: string; label: string; serviceType: string; filter: string; ok: boolean; attempted: boolean; code: string; httpStatus?: number; vendorCode?: string; message: string };
export type OutputType = { reportVersion: string; queriedAt: string; context: InputType & { customerCode: string; warehouseCode: string; environment: "production" | "test" }; scopeMatched: boolean | null; checks: Check[]; conclusion: string; requiredInfo: string[]; vendorRequest: string; orderResult?: LookupResult };
export async function postWmsDiagnose(body: InputType, signal?: AbortSignal): Promise<OutputType> {
  const response = await fetch("/_api/wms-diagnose", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json", "X-Shipping-Client": "1" }, body: superjson.stringify(schema.parse(body)), signal, cache: "no-store" });
  if (!response.ok) throw new Error(response.status === 401 ? "請輸入 KEY 登入。" : "診斷服務暫時無法使用。");
  return superjson.parse<OutputType>(await response.text());
}