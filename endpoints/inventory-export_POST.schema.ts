import { schema as inventorySchema } from "./inventory-list_POST.schema";
export const schema = inventorySchema.omit({ page: true, pageSize: true });
export type InputType = typeof schema._type;
export async function postInventoryExport(body: InputType): Promise<Blob> {
  const response = await fetch("/_api/inventory-export", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json", "X-Shipping-Client": "1" }, body: JSON.stringify(body), cache: "no-store" });
  if (response.status === 401) { window.dispatchEvent(new Event("shipping-session-expired")); throw new Error("登入已過期，請重新登入。"); }
  if (!response.ok) throw new Error("Excel 匯出失敗。"); return response.blob();
}