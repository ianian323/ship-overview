import * as XLSX from "xlsx";
import { schema } from "./inventory-export_POST.schema";
import { ShippingAccess } from "../helpers/ShippingAccess";
import { WmsInventory } from "../helpers/WmsInventory";
import type { InventoryRow } from "./inventory-list_POST.schema";
export async function handle(request: Request) {
  try {
    await ShippingAccess.requireSession(request, "manager");
    let raw: unknown; try { raw = JSON.parse(await request.text()); } catch { return new Response("格式不正確。", { status: 400 }); }
    const input = schema.safeParse(raw); if (!input.success) return new Response("篩選條件格式不正確。", { status: 400 });
    const rows = await WmsInventory.exportRows(input.data);
    const sheet = XLSX.utils.json_to_sheet(rows.map((r: InventoryRow) => ({ "商品 SKU": r.sku, "商品名稱": r.name ?? "", "商品條碼": r.barcode ?? "", "庫存總量": r.total ?? "未知", "可用庫存": r.available ?? "未知", "已分配庫存": r.allocated ?? "未知", "隔離庫存": r.quarantined ?? "未知", "保留庫存": r.holdQuantity ?? "未知", "缺失數量": r.missingQuantity ?? "未知", "庫存狀態代碼": r.stockStatus ?? "", "查詢時間": r.checkedAt })));
    const note = XLSX.utils.aoa_to_sheet([["資料來源", "WMS（GLINK）唯讀查詢"], ["涵蓋範圍", "目前網站已掌握並符合篩選條件的 SKU；不代表完整全倉商品目錄"], ["匯出時間", new Date().toISOString()]]);
    const book = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(book, sheet, "庫存資料"); XLSX.utils.book_append_sheet(book, note, "資料說明");
    const data = XLSX.write(book, { type: "buffer", bookType: "xlsx" });
    return new Response(data, { headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="wms-inventory-${new Date().toISOString().slice(0, 10)}.xlsx"`, "Cache-Control": "no-store" } });
  } catch (error) { return ShippingAccess.failure(error); }
}