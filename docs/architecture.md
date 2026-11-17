# 架構說明

## 分層

```mermaid
flowchart TB
    subgraph L1["Presentation（components/、pages/）"]
        P["pages/*.tsx<br/>每頁只指定 OperationsHub 的 section"]
        G["*.pageLayout.tsx → ShippingKeyGate<br/>未登入時顯示密碼畫面"]
        C["業務元件<br/>WmsLookupPanel・ShippingProgress・LiveSchedule<br/>InventoryManagement・OperationsDashboard・AccessSettings"]
        K["Floot UI kit<br/>Button・Dialog・Select・Tabs…（Radix UI）"]
    end
    subgraph L2["Client data（helpers/WmsQueries、endpoints/*.schema.ts）"]
        Q["TanStack Query hooks<br/>query key 統一管理、更新後一起失效"]
        S["*.schema.ts<br/>Zod schema + typed fetch client（前後端共用型別）"]
    end
    subgraph L3["API（endpoints/*_GET.ts / *_POST.ts）"]
        H["handle(request)<br/>大小限制 → superjson 解析 → Zod 驗證 → 權限 → domain"]
    end
    subgraph L4["Domain（helpers/）"]
        D1["WmsSync・WmsReports・WmsInventory"]
        D2["ArrivalKeys・ArrivalAnalysis・ArrivalAnomalies・ArrivalReports・CompanyArrivals"]
        D3["ProductNames・ShippingLabels・RelatedOrderSearch"]
        D4["ShippingAccess・ShippingPasswords・AccessRoles"]
    end
    subgraph L5["Infrastructure"]
        DB["helpers/db.tsx（Kysely + postgres.js）"]
        WP["helpers/WmsReadProtocol.tsx（簽章、唯讀白名單）"]
        RG["helpers/RagicLiveSessions.tsx"]
    end
    P --> G --> C --> K
    C --> Q --> S --> H --> D1 & D2 & D3 & D4
    D1 & D2 & D3 & D4 --> DB
    D1 & D3 --> WP
    D2 --> RG
```

## Endpoint 的固定處理順序

每支 POST endpoint 都遵守同一個模式，降低出錯面：

1. `ShippingAccess.requireSession(request, 最低角色)`：驗 cookie 簽章、過期時間、密碼版本、角色
2. 限制 body 大小（依端點 512 B ～ 500 KB）
3. `superjson.parse` 失敗 → 400
4. `schema.safeParse` 失敗 → 400（訊息為中文、不洩漏內部細節）
5. 呼叫 domain helper
6. 例外統一由 `ShippingAccess.failure()` 轉成 JSON 錯誤；非預期錯誤只記 log、回 500 通用訊息

## 面單 PDF → 托運單號

```mermaid
flowchart LR
    A["WMS 批次查詢<br/>取得面單 PDF 連結"] --> B["下載 PDF"]
    B --> C{"文字層可讀？"}
    C -- 是 --> D["unpdf 擷取文字<br/>黑貓 12 碼規則"]
    C -- 否 / 需條碼 --> E["sharp 轉圖 → @zxing 解條碼<br/>7-11 單一條碼／全家兩段條碼組合"]
    D --> F["寫回 wms_orders.tracking_*"]
    E --> F
    F --> G["快速查詢、出貨進度表顯示<br/>黑貓格式化為 0000-0000-0000"]
```

解析器版本（`LABEL_PARSER_UPDATED_AT`）更新後，先前「無法辨識」的面單會在下次同步重試一次。

## 場次到貨率

```mermaid
flowchart LR
    ASN["WMS 入庫單<br/>備註 + 明細"] --> AN["ArrivalKeys.analyzeNote<br/>直播主／日期／補入庫旗標"]
    AN --> RM{"Ragic 當天<br/>同直播主場次數"}
    RM -- 1 --> AUTO["自動歸屬"]
    RM -- 0 或 >1 --> REV["需主管確認"]
    AN -- 多日期／資訊不足 --> REV
    REV --> OV["arrival_assignment_overrides<br/>（人工結果）"]
    AUTO --> RATE["場次到貨率<br/>點收 ÷ 應到"]
    OV --> RATE
```

- 人工結果優先於系統判斷。
- 應到數未知或 ≤ 0 的明細不計入完成率（避免「未知」被算成「完成」）。
- Ragic 暫時連不上時，保留上一次已確認的對應，避免到貨率忽高忽低。
