import { requireViewer, ViewerRequiredError } from "@floot/viewer";
import superjson from "superjson";
import { WmsOrderLookup } from "../helpers/WmsOrderLookup";
import { ShippingAccess } from "../helpers/ShippingAccess";
import { WmsInternalConfig } from "../helpers/WmsInternalConfig";
export async function handle(request: Request) {
  const headers = { "Content-Type": "application/json", "Cache-Control": "no-store" };
  try {
    requireViewer();
    await ShippingAccess.requireSession(request, "admin");
    return new Response(superjson.stringify(await WmsOrderLookup.checkScope(WmsInternalConfig)), { headers });
  } catch (error) {
    if (error instanceof ViewerRequiredError) return new Response(superjson.stringify({ error: "此功能限內部維護使用。" }), { status: 401, headers });
    return ShippingAccess.failure(error);
  }
}