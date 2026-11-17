import { WmsOrderLookup } from "./WmsOrderLookup";
import { WmsQueryTrace } from "./WmsQueryTrace";
import { WmsProductNames } from "./WmsProductNames";
describe("WMS product names and evidence logs", () => {
  const number = "TEST-ORDER";
  it("accepts verified Chinese names from the allowed inbound and inventory fields only", () => {
    expect(WmsProductNames.direct({ sku: "A", productName: "中文商品名稱" })?.name).toBe("中文商品名稱");
    expect(WmsProductNames.direct({ sku: "B", skuDescription: "中文入庫品名" })?.name).toBe("中文入庫品名");
    expect(WmsProductNames.direct({ sku: "C", name: "English only" })).toBeNull();
    expect(WmsProductNames.direct({ sku: "D", description: "不可採用的推測名稱" })).toBeNull();
  });
  it("preserves source order lines when packages are absent without inventing a parcel or exposing private fields", () => {
    const rows = WmsOrderLookup.normalize({ orderInfoList: [{ orderNumber: number, stage: "DUE_OUT", items: [{ sku: "SKU-A", quantity: 2, skuDescription: "訂單商品甲", unitPrice: 999, exceptionMessage: "PRIVATE-MESSAGE" }, { sku: "SKU-B", quantity: null, skuDescription: "訂單商品乙" }], shipTo: { name: "PRIVATE-NAME" } }] }, number);
    expect(rows[0].parcels).toEqual([]);
    expect(rows[0].dataQuality.packages).toBe("missing");
    expect(rows[0].orderItems.length).toBe(2);
    expect(rows[0].orderItems[0].name).toBe("訂單商品甲");
    expect(rows[0].orderItems[0].quantity).toBe(2);
    expect(rows[0].orderItems[1].quantity).toBeNull();
    expect(JSON.stringify(rows)).not.toContain("PRIVATE");
    expect(JSON.stringify(rows)).not.toContain("unitPrice");
  });
  it("matches real order item descriptions by exact SKU without mixing parcels or customer names", () => {
    const rows = WmsOrderLookup.normalize({ orderInfoList: [{ orderNumber: number, stage: "SHIPPED", shipTo: { name: "不可使用的收件人" }, items: [{ sku: "SKU-A", skuDescription: "中文商品甲" }, { sku: "SKU-B", skuDescription: "中文商品乙" }, { sku: "SKU-C", skuDescription: "English-only title" }], packages: [{ packageNumber: "PK-1", packageContents: [{ sku: "SKU-A", quantity: 1 }] }, { packageNumber: "PK-2", packageContents: [{ sku: "SKU-B", quantity: 2 }, { sku: "SKU-C", quantity: 1 }, { sku: "SKU-D", quantity: null }] }] }] }, number);
    expect(rows[0].parcels.length).toBe(2);
    expect(rows[0].parcels[0].items[0].name).toBe("中文商品甲");
    expect(rows[0].parcels[0].items[0].nameSource).toBe("items.skuDescription");
    expect(rows[0].parcels[1].items[0].name).toBe("中文商品乙");
    expect(rows[0].parcels[1].items[0].quantity).toBe(2);
    expect(rows[0].parcels[1].items[1].name).toBeNull();
    expect(rows[0].parcels[1].items[2].name).toBeNull();
    expect(rows[0].parcels[1].items[2].quantity).toBeNull();
    expect(JSON.stringify(rows)).not.toContain("不可使用的收件人");
  });
  it("does not guess a name when the same SKU has conflicting source descriptions", () => {
    const rows = WmsOrderLookup.normalize({ orderInfoList: [{ orderNumber: number, items: [{ sku: "SKU-A", skuDescription: "中文名稱甲" }, { sku: "SKU-A", skuDescription: "中文名稱乙" }], packages: [{ packageContents: [{ sku: "SKU-A", quantity: 1 }] }] }] }, number);
    expect(rows[0].parcels[0].items[0].name).toBeNull();
  });
  it("records actual field failures and excludes upstream errors, customer data and credentials", async () => {
    const id = process.env.WMS_ACCESS_ID; const key = process.env.WMS_SECRET_KEY;
    process.env.WMS_ACCESS_ID = "TEST-ID-SECRET"; process.env.WMS_SECRET_KEY = "TEST-SIGNING-SECRET";
    try {
      const redacted = WmsOrderLookup.normalize({ orderInfoList: [{ orderNumber: number, items: [{ sku: "SKU-A", skuDescription: "商品 TEST-SIGNING-SECRET" }], packages: [{ packageContents: [{ sku: "SKU-A", quantity: 1 }] }] }] }, number);
      expect(redacted[0].parcels[0].items[0].name).toBeNull();
      expect(JSON.stringify(redacted)).not.toContain("TEST-SIGNING-SECRET");
      expect(redacted[0].orderItems[0].name).toBeNull();
      const fetcher = spyOn(globalThis, "fetch").and.resolveTo(new Response(JSON.stringify({ success: true, orderInfoList: [{ orderNumber: number, customerCode: "TEST-OWNER", warehouseCode: "TEST-WH", stage: "SHIPPED", packages: "INVALID-PACKAGES", shipTo: { name: "PRIVATE-NAME" } }] })));
      const trace = WmsQueryTrace.create();
      const result = await WmsOrderLookup.query({ number, customerCode: "TEST-OWNER", warehouseCode: "TEST-WH", environment: "production" }, undefined, false, trace);
      expect(result.ok).toBe(true);
      expect(trace.finish().failedStage).toBe("PACKAGE_DATA");
      expect(trace.finish().events.some(event => event.stage === "PACKAGE_DATA" && event.state === "success")).toBe(false);
      expect(JSON.stringify({ result, trace: trace.finish() })).not.toContain("PRIVATE-NAME");
      expect(JSON.stringify({ result, trace: trace.finish() })).not.toContain("TEST-SIGNING-SECRET");
      fetcher.and.resolveTo(new Response(JSON.stringify({ success: false, message: "signature failed TEST-SIGNING-SECRET PRIVATE-NAME" })));
      const rejectedTrace = WmsQueryTrace.create();
      await WmsOrderLookup.query({ number, customerCode: "TEST-OWNER", warehouseCode: "TEST-WH", environment: "production" }, undefined, false, rejectedTrace);
      expect(rejectedTrace.finish().failedStage).toBe("ORDER_DATA");
      expect(JSON.stringify(rejectedTrace.finish())).not.toContain("TEST-SIGNING-SECRET");
      expect(JSON.stringify(rejectedTrace.finish())).not.toContain("PRIVATE-NAME");
      fetcher.and.rejectWith(new Error("TEST-SIGNING-SECRET PRIVATE-NAME"));
      const failedConnection = WmsQueryTrace.create();
      await WmsOrderLookup.query({ number, customerCode: "TEST-OWNER", warehouseCode: "TEST-WH", environment: "production" }, undefined, false, failedConnection);
      expect(failedConnection.finish().failedStage).toBe("WMS_CONNECTION");
      expect(JSON.stringify(failedConnection.finish())).not.toContain("TEST-SIGNING-SECRET");
    } finally { if (id === undefined) Reflect.deleteProperty(process.env, "WMS_ACCESS_ID"); else process.env.WMS_ACCESS_ID = id; if (key === undefined) Reflect.deleteProperty(process.env, "WMS_SECRET_KEY"); else process.env.WMS_SECRET_KEY = key; }
  });
});