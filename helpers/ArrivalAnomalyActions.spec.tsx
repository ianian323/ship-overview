import { schema } from "../endpoints/inventory-anomaly-actions_POST.schema";

describe("場次對應異常操作驗證", () => {
  const item = { asnNumber: "ASN-1", lineIndex: 0, sku: "Z261002-11" };
  it("排除統計必須填寫原因", () => {
    expect(schema.safeParse({ requestId: crypto.randomUUID(), action: "exclude", items: [item] }).success).toBe(false);
  });
  it("批次處理不可混用不同入庫單", () => {
    const result = schema.safeParse({ requestId: crypto.randomUUID(), action: "pending", items: [item, { ...item, asnNumber: "ASN-2" }] });
    expect(result.success).toBe(false);
  });
  it("指定場次保留 Ragic 場次與購物車識別", () => {
    const result = schema.safeParse({ requestId: crypto.randomUUID(), action: "assign", items: [item], session: { id: "ragic-1", code: "晴晴1002測試B", host: "晴晴", date: "2026-10-02", cart: "B" } });
    expect(result.success).toBe(true);
  });
});