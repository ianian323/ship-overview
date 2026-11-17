import { ShippingAccess } from "../helpers/ShippingAccess";
import { WmsInternalConfig } from "../helpers/WmsInternalConfig";
import superjson from "superjson";
import { schema } from "./wms-lookup_POST.schema";
import { WmsOrderLookup } from "../helpers/WmsOrderLookup";
import { WmsQueryTrace } from "../helpers/WmsQueryTrace";
import { db } from "../helpers/db";
/** 輸入編號 → WMS 出庫單號。查不到對應時回傳 null（照原流程查）。 */
async function resolveOutboundNumber(number: string): Promise<string | null> {
  try {
    const hit = await db.selectFrom("wmsOrders").select("orderNumber")
      .where(eb => eb.or([eb("orderNumber", "=", number), eb("extOrderNumber", "=", number), eb("orderNumber", "like", `${number}-%`)]))
      .orderBy("createdInWmsAt", "desc").limit(1).executeTakeFirst();
    if (hit) return hit.orderNumber;
    // 尚未同步到的新訂單：S 開頭且沒有後綴時，補上資料庫中慣用的出庫單後綴。
    if (/^S\d{8,}$/.test(number)) {
      const sample = await db.selectFrom("wmsOrders").select("orderNumber").where("orderNumber", "like", "S%-%").orderBy("createdInWmsAt", "desc").limit(1).executeTakeFirst();
      const suffix = sample?.orderNumber.match(/-(\d+)$/)?.[1];
      if (suffix) return `${number}-${suffix}`;
    }
  } catch (error) {
    console.error("outbound number resolve failed", error instanceof Error ? error.message : "unknown");
  }
  return null;
}
export async function handle(request: Request) {
  const headers = { "Content-Type": "application/json", "Cache-Control": "no-store" };
  const trace = WmsQueryTrace.create();
  const reject = (status: number, error: string) => { trace.add("REQUEST", "error", error, { code: "INVALID_REQUEST" }); return new Response(superjson.stringify({ error, trace: trace.finish() }), { status, headers }); };
  let stage: WmsQueryTrace.Stage = "AUTH";
  try {
    await ShippingAccess.requireSession(request, "user");
    stage = "REQUEST";
    const raw = await request.text();
    if (raw.length > 4096) return reject(413, "請求過大。");
    let input: unknown;
    try { input = superjson.parse(raw); } catch { return reject(400, "查詢格式不正確。"); }
    const parsed = schema.safeParse(input);
    if (!parsed.success) return reject(400, "查詢參數格式不正確。");
    trace.add("REQUEST", "success", "接收到訂單編號");
    stage = "WMS_CONNECTION";
    // 外部訂單號可能對應原單及多張補寄單。先要求 WMS 回傳該外部編號的全部精確結果。
    let hasExactExternal = false;
    try { hasExactExternal = !!(await db.selectFrom("wmsOrders").select("orderNumber").where("extOrderNumber", "=", parsed.data.number).executeTakeFirst()); }
    catch { /* The live WMS lookup must remain available if the local index is unavailable. */ }
    if (hasExactExternal) {
      const external = await WmsOrderLookup.query({ number: parsed.data.number, ...WmsInternalConfig, numberType: "external" }, "batch", false, trace);
      if (external.ok) {
        trace.add("RESULT", "success", "查詢資料整理完成");
        return new Response(superjson.stringify({ ...external, trace: trace.finish() }), { headers });
      }
    }
    // WMS 出庫單號可能有內部後綴；已同步資料可精確對應單張查詢。
    const resolved = await resolveOutboundNumber(parsed.data.number);
    if (resolved && resolved !== parsed.data.number) {
      trace.add("REQUEST", "info", `已對應到 WMS 出庫單號 ${resolved}`);
      const direct = await WmsOrderLookup.query({ number: resolved, ...WmsInternalConfig, numberType: "wms" }, "batch", false, trace);
      if (direct.ok) {
        trace.add("RESULT", "success", "查詢資料整理完成");
        return new Response(superjson.stringify({ ...direct, trace: trace.finish() }), { headers });
      }
    }
    const result = await WmsOrderLookup.query({ ...parsed.data, ...WmsInternalConfig, numberType: "auto" }, undefined, false, trace);
    const notFound = result.code === "WMS_NOT_FOUND";
    if (!result.ok && !trace.finish().failedStage) trace.add(result.attempted ? "ORDER_DATA" : "WMS_CONNECTION", notFound ? "warning" : "error", notFound ? "已完成編號比對，WMS 未回傳對應訂單" : "查詢尚未完成", { code: result.code });
    const incomplete = trace.finish().events.some(event => event.state === "warning" || event.state === "error");
    trace.add("RESULT", result.ok ? incomplete ? "warning" : "success" : notFound ? "warning" : "error", result.ok ? incomplete ? "資料整理完成，部分欄位待確認" : "查詢資料整理完成" : notFound ? "查詢完成，WMS 未回傳對應資料" : "本次查詢未完成");
    return new Response(superjson.stringify({ ...result, trace: trace.finish() }), { headers });
  } catch (error) {
    const failure = ShippingAccess.failure(error);
    trace.add(stage, "error", stage === "AUTH" ? "登入驗證未通過" : "查詢服務處理失敗", { code: stage === "AUTH" ? "AUTH_REQUIRED" : "QUERY_SERVICE_FAILED" });
    const body = superjson.parse<{ error: string }>(await failure.text());
    return new Response(superjson.stringify({ ...body, trace: trace.finish() }), { status: failure.status, headers });
  }
}
