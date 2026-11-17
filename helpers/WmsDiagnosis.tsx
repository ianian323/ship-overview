// Server-only. All checks use a single explicit tenant/warehouse/order and fixed QUERY services.
import { WmsOrderLookup } from "./WmsOrderLookup";
import { z } from "zod";
import { type OutputType, type Check } from "../endpoints/wms-diagnose_POST.schema";
const schema = z.object({ number: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{3,63}$/), customerCode: z.string().regex(/^[A-Za-z0-9_.-]{1,128}$/), warehouseCode: z.string().regex(/^[A-Za-z0-9_.-]{1,128}$/), environment: z.enum(["production", "test"]) }).strict();
async function run(raw: OutputType["context"]): Promise<OutputType> {
  const context = schema.parse(raw);
  const queriedAt = new Date().toISOString();
  const scope = await WmsOrderLookup.checkScope(context);
  const scopeMatched = scope.ok ? scope.targetWarehouseFound ?? null : null;
  const checks: Check[] = [{ id: "warehouse", label: "客戶與倉庫核對", serviceType: "GLINK_QUERY_WAREHOUSE_NOTIFY", filter: "customerCode", ok: scope.ok && scopeMatched === true, attempted: scope.attempted, code: scope.code, httpStatus: scope.httpStatus, message: scope.ok ? scopeMatched ? "WMS 已回傳指定倉庫，客戶／倉庫對應通過。" : "WMS 未在此客戶下回傳指定倉庫；尚不能判定編碼錯誤。" : "倉庫診斷未通過，請依結果代碼確認金鑰、環境或連線。" }];
  let orderResult: OutputType["orderResult"];
  // Stop on unavailable credentials/transport, rather than issuing repeated failing requests.
  if (scope.ok) {
    const variants = [
      { id: "v1-wms", label: "出庫單號查詢 V1", serviceType: "GLINK_QUERY_ORDER_NOTIFY", filter: "orderNumbers", input: { ...context, warehouseCode: undefined, numberType: "wms" as const }, version: "v2" as const },
      { id: "batch-wms", label: "出庫單號查詢（主要方式）", serviceType: "GLINK_BATCH_QUERY_ORDER_NOTIFY", filter: "orderNumbers", input: { ...context, numberType: "wms" as const }, version: "batch" as const },
      { id: "v2-external", label: "外部訂單號查詢 V2", serviceType: "GLINK_QUERY_ORDER_NOTIFY_V2", filter: "extOrderNumbers", input: { ...context, numberType: "external" as const }, version: "v2" as const },
      { id: "batch-external", label: "外部訂單號交叉查詢", serviceType: "GLINK_BATCH_QUERY_ORDER_NOTIFY", filter: "extOrderNumbers", input: { ...context, numberType: "external" as const }, version: "batch" as const },
    ];
    const results = await Promise.all(variants.map(async variant => ({ variant, result: await WmsOrderLookup.query(variant.input, variant.version) })));
    for (const { variant, result } of results) {
      checks.push({ id: variant.id, label: variant.label, serviceType: variant.serviceType, filter: variant.filter, ok: result.ok, attempted: result.attempted, code: result.code, httpStatus: result.httpStatus, vendorCode: result.vendorCode, message: result.message });
      // V1 is a control only: it lacks warehouse binding. Only V2/batch matches can be presented as the scoped result.
      if (result.ok && variant.id !== "v1-wms" && !orderResult) orderResult = result;
    }
  }
  const requiredInfo: string[] = [];
  let conclusion: string;
  if (orderResult) conclusion = "已取得符合客戶與倉庫條件的訂單。診斷列出可成功查詢的編號類型與接口。";
  else if (!scope.ok) {
    conclusion = "目前尚未通過倉庫連線診斷；已停止其餘查詢，避免重複失敗請求。";
    requiredInfo.push("請廠商確認此金鑰適用的正式／測試 API 網址與唯讀查詢權限；不要提供或重貼 Secret Key。");
  } else if (!scopeMatched) {
    conclusion = "WMS 已回應，但指定客戶下未回傳指定倉庫；需先確認帳號的資料範圍。";
    requiredInfo.push("請廠商確認此金鑰、客戶編碼與倉庫編碼的對應，以及正確 API 環境。");
  } else {
    conclusion = "連線及客戶／倉庫核對已通過，但尚未取得此筆訂單；不能據此判定訂單不存在或尚未轉倉。";
    requiredInfo.push("提供這筆 ERP 訂單實際對應的 WMS 出庫單號（orderNumber），或提供一筆廠商確認已存在、同客戶同倉庫的出庫單號作對照。");
    const rejected = checks.filter(check => check.id !== "warehouse" && check.code !== "WMS_NOT_FOUND" && !check.ok);
    if (rejected.length) requiredInfo.push("請廠商依下列時間、接口與回覆代碼查服務端紀錄，確認外部訂單號查詢是否已開放，並提供此帳號可成功執行的唯讀查詢範例（移除金鑰與個資）。");
  }
  const vendorRequest = ["WMS 唯讀串接診斷", "時間（UTC）：" + queriedAt, "版本：wms-diag-20261015-1", "環境：" + context.environment, "API：" + (context.environment === "production" ? "https://edi-glink.800best.com/gateway/api/glink" : "https://kytest.800best.com/gateway/api/glink"), "客戶：" + context.customerCode, "倉庫：" + context.warehouseCode, "查詢編號：" + context.number, ...checks.map(check => `${check.serviceType} / ${check.filter}：${check.code}；HTTP=${check.httpStatus ?? "無回應"}；WMS code=${check.vendorCode ?? "未提供"}；${check.message}`), "判讀：" + conclusion, ...requiredInfo.map((value, index) => `${index + 1}. ${value}`), "全程僅使用查詢接口；此摘要不含金鑰、簽名及收件人個資。"].join("\n");
  return { reportVersion: "wms-diag-20261015-1", queriedAt, context, scopeMatched, checks, conclusion, requiredInfo, vendorRequest, orderResult };
}
export const WmsDiagnosis = Object.freeze({ run });