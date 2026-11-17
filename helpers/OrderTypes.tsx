export namespace OrderTypes {
export type ShipmentStatus = "shipped" | "waiting" | "unknown";
export type Inventory = { available: number | null; allocated: number | null; incoming: number | null };
export type OrderItem = { id: string; sku: string; name: string; quantity: number; inventory: Inventory };
export type Parcel = { id: string; status: ShipmentStatus; items: { itemId: string; quantity: number }[]; carrier: string | null; trackingNumber: string | null; waybillStatus: "unavailable" | "pending" | "available" };
export type OrderSummary = {
  orderNumber: string; source: "demo" | "qianyi"; scenario: string; status: string;
  payment: "paid" | "unpaid" | "unknown"; erpReceived: boolean | null; warehouseTransferred: boolean | null;
  createdAt: string; sourceUpdatedAt: string | null; queriedAt: string;
  items: OrderItem[]; parcels: Parcel[]; notices: string[]; diagnostics: Record<string, unknown>;
};
export type LookupMode = "demo" | "live";

}