import superjson from "superjson";
import { ShippingAccess } from "../helpers/ShippingAccess";
export async function handle(request: Request) {
  try { ShippingAccess.assertClient(request); return new Response(superjson.stringify({ authenticated: false }), { headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "Set-Cookie": ShippingAccess.clearCookie() } }); }
  catch (error) { return ShippingAccess.failure(error); }
}