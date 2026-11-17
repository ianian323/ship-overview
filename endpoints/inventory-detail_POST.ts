import superjson from "superjson";
import { schema } from "./inventory-detail_POST.schema";
import { ShippingAccess } from "../helpers/ShippingAccess";
import { WmsInventory } from "../helpers/WmsInventory";
const headers = { "Content-Type": "application/json", "Cache-Control": "no-store" };
export async function handle(request: Request) {
  try { await ShippingAccess.requireSession(request, "user"); const input = schema.safeParse(superjson.parse(await request.text())); if (!input.success) return new Response(superjson.stringify({ error: "SKU 格式不正確。" }), { status: 400, headers }); return new Response(superjson.stringify(await WmsInventory.detail(input.data.sku)), { headers }); }
  catch (error) { return ShippingAccess.failure(error); }
}