import { requireViewer, ViewerRequiredError } from "@floot/viewer";
import superjson from "superjson";
import { schema } from "./wms-diagnose_POST.schema";
import { WmsDiagnosis } from "../helpers/WmsDiagnosis";
import { ShippingAccess } from "../helpers/ShippingAccess";
import { WmsInternalConfig } from "../helpers/WmsInternalConfig";
import { WmsOrderLookup } from "../helpers/WmsOrderLookup";
import { WmsQueryTrace } from "../helpers/WmsQueryTrace";
export async function handle(request: Request) {
  const headers = { "Content-Type": "application/json", "Cache-Control": "no-store" };
  try {
    requireViewer();
    const raw = await request.text();
    if (raw.length > 4096) return new Response(superjson.stringify({ error: "請求過大。" }), { status: 413, headers });
    let input: unknown;
    try { input = superjson.parse(raw); } catch { return new Response(superjson.stringify({ error: "查詢格式不正確。" }), { status: 400, headers }); }
    const parsed = schema.safeParse(input);
    if (!parsed.success) return new Response(superjson.stringify({ error: "請填寫訂單、客戶與倉庫編碼。" }), { status: 400, headers });
    if (new URL(request.url).searchParams.get("fields") === "1") {
      // Floot-authenticated maintenance returns structure, counts and fixed trace labels only.
      // It never returns orders, names, raw payloads or credentials; public hosting has no Floot viewer.
      const trace = WmsQueryTrace.create();
      const result = await WmsOrderLookup.query({ ...parsed.data, ...WmsInternalConfig, numberType: "auto" }, undefined, true, trace);
      const items = result.orders.flatMap(order => order.parcels.flatMap(parcel => parcel.items));
      const orderItems = result.orders.flatMap(order => order.orderItems);
      const summary = (products: typeof items) => ({ count: products.length, chineseNames: products.filter(item => !!item.name).length, nameSources: [...new Set(products.map(item => item.nameSource).filter(Boolean))] });
      return new Response(superjson.stringify({ ok: result.ok, code: result.code, responseFields: result.responseFields, mappedProducts: summary(items), mappedOrderProducts: summary(orderItems), lookupChecks: trace.finish().events.map(({ stage, state, message, code, count }) => ({ stage, state, message, code, count })) }), { headers });
    }
    await ShippingAccess.requireSession(request, "admin");
    return new Response(superjson.stringify(await WmsDiagnosis.run({ ...parsed.data, ...WmsInternalConfig })), { headers });
  } catch (error) {
    if (error instanceof ViewerRequiredError) return new Response(superjson.stringify({ error: "此功能限內部維護使用。" }), { status: 401, headers });
    return ShippingAccess.failure(error);
  }
}