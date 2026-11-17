import { schema, type OutputType } from "./order-lookup_POST.schema";
import { DemoLookup } from "../helpers/DemoLookup";
import superjson from "superjson";
// This read-only endpoint never calls an ERP write interface.
// Future private live access must validate users/roles here before invoking the vendor adapter.
export async function handle(request: Request) {
  const headers = { "Content-Type": "application/json", "Cache-Control": "no-store" };
  try {
    const input = schema.safeParse(superjson.parse(await request.text()));
    if (!input.success) return new Response(superjson.stringify({ error: "請輸入 4–64 碼訂單編號，可包含英文、數字、短橫線與底線。", code: "INVALID_INPUT" }), { status: 400, headers });
    const order = await DemoLookup(input.data.number, input.data.mode);
    return new Response(superjson.stringify({ order } satisfies OutputType), { headers });
  } catch (error) {
    const problem = error as { code?: string; status?: number; message?: string };
    const known = typeof problem.code === "string" && typeof problem.status === "number";
    return new Response(superjson.stringify({ error: known ? problem.message : "查詢暫時無法完成，請稍後重試。", code: known ? problem.code : "LOOKUP_FAILED" }), { status: known ? problem.status : 500, headers });
  }
}