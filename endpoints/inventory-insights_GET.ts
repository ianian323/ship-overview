import superjson from "superjson";
import { ShippingAccess } from "../helpers/ShippingAccess";
import { WmsInventory } from "../helpers/WmsInventory";
export async function handle(request: Request) {
  try {
    await ShippingAccess.requireSession(request, "user");
    return new Response(superjson.stringify(await WmsInventory.insights()), { headers: { "Content-Type":"application/json", "Cache-Control":"no-store" } });
  } catch (error) { return ShippingAccess.failure(error); }
}