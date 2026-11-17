import { WmsReadProtocol } from "./WmsReadProtocol";
import { createHash } from "node:crypto";

describe("WMS read-only protocol boundary", () => {
  const identity = { partnerId: "TEST-PARTNER", partnerKey: "TEST-SECRET", customerCode: "TEST-OWNER", warehouseCode: "TEST-WH" };
  it("signs the exact decoded JSON before URL encoding, including Chinese and special characters", () => {
    const body = new URLSearchParams(WmsReadProtocol.order({ ...identity, orderNumber: "測試+A&B", numberType: "wms" }));
    expect(body.get("serviceType")).toBe("GLINK_QUERY_ORDER_NOTIFY_V2");
    expect(body.get("sign")).toBe(createHash("md5").update(body.get("bizData")! + identity.partnerKey, "utf8").digest("hex"));
    expect(JSON.parse(body.get("bizData")!).orderNumbers).toEqual(["測試+A&B"]);
    expect(body.has("partnerKey")).toBe(false);
    expect(body.toString()).not.toContain(identity.partnerKey);
  });
  it("uses external order lookup explicitly and drops extra caller fields", () => {
    const body = new URLSearchParams(WmsReadProtocol.order({ ...identity, orderNumber: "EXT-001", numberType: "external", serviceType: "GLINK_CREATE_ORDER_NOTIFY", queryFile: true } as any));
    const business = JSON.parse(body.get("bizData")!);
    expect(body.get("serviceType")).toBe("GLINK_QUERY_ORDER_NOTIFY_V2");
    expect(business.extOrderNumbers).toEqual(["EXT-001"]);
    expect(business.orderNumbers).toBeUndefined();
    expect(business.queryFile).toBe(false);
    expect(business.serviceType).toBeUndefined();
  });
  it("requires tenant and warehouse context, never guesses them from a key", () => {
    for (const field of ["partnerId", "partnerKey", "customerCode", "warehouseCode"]) {
      expect(() => WmsReadProtocol.order({ ...identity, [field]: "", orderNumber: "SO-001", numberType: "wms" })).toThrow();
    }
    expect(() => WmsReadProtocol.order({ ...identity, orderNumber: "SO-001", numberType: "guess" } as any)).toThrow();
  });
  it("restricts inventory to explicit SKUs and documented query service", () => {
    const body = new URLSearchParams(WmsReadProtocol.inventory({ ...identity, skus: ["A", "A", "B"] }));
    expect(body.get("serviceType")).toBe("GLINK_QUERY_INVENTORY_NOTIFY");
    expect(JSON.parse(body.get("bizData")!).skus).toEqual(["A", "B"]);
    expect(() => WmsReadProtocol.inventory({ ...identity, skus: [] })).toThrow();
    expect(() => WmsReadProtocol.inventory({ ...identity, skus: Array(201).fill("A") })).toThrow();
    expect(() => WmsReadProtocol.inventory({ ...identity, skus: [""] })).toThrow();
  });
  it("uses a fixed batch read service with the same exact tenant and external number", () => {
    const form = new URLSearchParams(WmsReadProtocol.order({ ...identity, orderNumber: "EXT-001", numberType: "external" }, "batch"));
    expect(form.get("serviceType")).toBe("GLINK_BATCH_QUERY_ORDER_NOTIFY");
    expect(JSON.parse(form.get("bizData")!).extOrderNumbers).toEqual(["EXT-001"]);
    expect(JSON.parse(form.get("bizData")!).customerCode).toBe("TEST-OWNER");
    expect(() => WmsReadProtocol.order({ ...identity, orderNumber: "EXT-001", numberType: "external" }, "GLINK_CREATE_ORDER_NOTIFY" as any)).toThrow();
  });
  it("builds sync batch queries by time window or numbers with the read-only batch service only", () => {
    const byTime = new URLSearchParams(WmsReadProtocol.batch({ ...identity, range: "created", from: "2026-10-01 00:00:00", to: "2026-10-02 00:00:00", page: 2, pageSize: 100, stage: "PICK" }));
    expect(byTime.get("serviceType")).toBe("GLINK_BATCH_QUERY_ORDER_NOTIFY");
    const biz = JSON.parse(byTime.get("bizData")!);
    expect(biz.createdTimeFrom).toBe("2026-10-01 00:00:00"); expect(biz.page).toBe(2); expect(biz.stage).toBe("PICK"); expect(biz.queryFile).toBe(false);
    const shipped = JSON.parse(new URLSearchParams(WmsReadProtocol.batch({ ...identity, range: "shipping", from: "2026-10-01 00:00:00", to: "2026-10-02 00:00:00", page: 1, pageSize: 50 })).get("bizData")!);
    expect(shipped.shippingTimeFrom).toBe("2026-10-01 00:00:00"); expect(shipped.createdTimeFrom).toBeUndefined();
    expect(() => WmsReadProtocol.batch({ ...identity, range: "created", from: "2026-10-01", to: "x", page: 1, pageSize: 100 })).toThrow();
    expect(() => WmsReadProtocol.batch({ ...identity, orderNumbers: Array(101).fill("A"), page: 1, pageSize: 100 })).toThrow();
    expect(() => WmsReadProtocol.batch({ ...identity, orderNumbers: ["A"], page: 1, pageSize: 500 })).toThrow();
    expect(() => WmsReadProtocol.batch({ ...identity, orderNumbers: ["A"], page: 1, pageSize: 10, stage: "pick; drop" })).toThrow();
  });
  it("exposes only query builders and performs no network calls", () => {
    const network = spyOn(globalThis, "fetch");
    expect(Object.keys(WmsReadProtocol).sort()).toEqual(["asns", "batch", "inventory", "order"]);
    const asn = new URLSearchParams(WmsReadProtocol.asns({ ...identity, range: "updated", from: "2026-10-01 00:00:00", to: "2026-10-02 00:00:00", page: 1, pageSize: 20 }));
    expect(asn.get("serviceType")).toBe("GLINK_BATCH_QUERY_ASN_NOTIFY");
    expect(JSON.parse(asn.get("bizData")!).lastUpdatedTimeFrom).toBe("2026-10-01 00:00:00");
    WmsReadProtocol.order({ ...identity, orderNumber: "SO-001", numberType: "wms" });
    WmsReadProtocol.batch({ ...identity, orderNumbers: ["SO-001"], page: 1, pageSize: 10 });
    WmsReadProtocol.inventory({ ...identity, skus: ["A"] });
    expect(network).not.toHaveBeenCalled();
  });
});