# 出貨進度總覽 · Ship Overview

> 直播電商的 **WMS 出貨營運中心**：把倉儲系統（GLINK WMS）、直播場次表（Ragic）與人工判斷整合到同一個工作台，讓客服、主管與老闆不用再各自翻系統、對 Excel。

**線上版本**：<https://ship-overview.floot.app>（需公司密碼登入）
**開發平台**：[Floot](https://floot.com)（TypeScript / React 全端，serverless endpoints + PostgreSQL）
**角色**：獨立提案、設計與開發（客服部門內部工具）

---

## 目錄

- [為什麼做這個](#為什麼做這個)
- [功能總覽](#功能總覽)
- [技術棧](#技術棧)
- [系統架構](#系統架構)
- [資料模型（ER 圖）](#資料模型er-圖)
- [CRUD 對照表](#crud-對照表)
- [API 端點](#api-端點)
- [權限設計（三層密碼）](#權限設計三層密碼)
- [WMS 手動同步流程](#wms-手動同步流程)
- [專案結構](#專案結構)
- [安全與資料原則](#安全與資料原則)
- [測試](#測試)
- [關於執行環境](#關於執行環境)

更多細節：[`docs/architecture.md`](docs/architecture.md)、[`docs/crud.md`](docs/crud.md)、[`docs/design-principles.md`](docs/design-principles.md)

---

## 為什麼做這個

| 痛點（改善前） | 平台做法（改善後） |
| --- | --- |
| 客人問「我的貨到哪了」，客服要登入 WMS 逐筆翻找 | **快速查詢**：輸入訂單編號，即時查 WMS，顯示階段、包裹、商品與托運單號 |
| 托運單號藏在面單 PDF 裡，要一張張打開看 | 後端自動解析 7-11／全家／黑貓面單 PDF（文字＋條碼），直接顯示單號 |
| 主管看不到「哪些單卡住了、卡幾天」 | **出貨進度表**：依階段、停留天數、最近階段變更排序與篩選 |
| 直播場次散在 Ragic，到貨率要手算 | **直播場次行事曆**＋**場次到貨率**（點收／應到），依入庫單備註自動歸屬場次 |
| 商品中文名稱缺漏，報表看不懂 | **商品名稱補全**：多個可信來源比對，衝突不自動覆蓋，人工修改全部留紀錄 |
| 老闆討厭看文字 | **營運數據 Dashboard**：今日／昨日建單與出貨、積壓天數分布、30 天趨勢 |

---

## 功能總覽

| 頁面 | 路由 | 最低權限 | 說明 |
| --- | --- | --- | --- |
| 快速查詢 | `/` | 使用者 | 單筆即時查 WMS；支援 `?order=` 帶入；顯示查詢過程紀錄（trace） |
| 直播場次 | `/live` | 使用者 | Ragic 直播場次月曆；主管以上可看各場次到貨率 |
| 出貨進度 | `/shipping` | 使用者 | 後端跨分頁排序的出貨進度表＋手動更新按鈕 |
| 庫存管理 | `/inventory` | 使用者 | 中英文品名／SKU／條碼模糊搜尋、即時庫存、Excel 匯出；主管可處理「場次歸屬」與「商品名稱待辦」 |
| 營運數據 | `/analytics` | 主管 | Dashboard、公司商品到貨總覽 |
| 連線狀態 | `/connections` | 使用者 | 各外部系統串接狀態 |
| 密碼設定 | `/settings` | 管理員 | 設定使用者／主管兩組密碼 |

---

## 技術棧

| 層 | 技術 |
| --- | --- |
| 前端 | React 19、React Router 6、TanStack Query 5、CSS Modules、Radix UI、Recharts、lucide-react |
| 後端 | Floot serverless endpoints（每個檔案一支 `handle(request)`）、Zod 驗證、superjson 序列化 |
| 資料庫 | PostgreSQL + Kysely（型別安全 query builder，schema 由 `kysely-codegen` 產生） |
| 文件處理 | `unpdf`、`pdf-lib`、`sharp`、`@zxing/library`（面單 PDF 文字與條碼辨識）、`xlsx`（Excel 匯出） |
| 安全 | Node `crypto`：scrypt 密碼雜湊、HMAC-SHA256 簽章 session cookie、`timingSafeEqual` |
| 外部系統 | GLINK WMS（唯讀查詢 API，簽章請求）、Ragic（唯讀 REST API） |

---

## 系統架構

```mermaid
flowchart LR
    subgraph Client["瀏覽器（React SPA）"]
        direction TB
        Gate["ShippingKeyGate<br/>登入閘門"]
        Hub["OperationsHub<br/>側欄導覽 + 權限過濾"]
        Pages["快速查詢｜直播場次｜出貨進度<br/>庫存管理｜營運數據｜密碼設定"]
        RQ["TanStack Query<br/>快取與失效"]
        Gate --> Hub --> Pages --> RQ
    end

    subgraph Server["Floot Serverless Endpoints（/_api/*）"]
        direction TB
        Auth["ShippingAccess<br/>Cookie 驗章 + 角色檢查"]
        EP["57 支 endpoint<br/>（Zod schema 驗證）"]
        Domain["Domain helpers<br/>WmsSync｜WmsReports｜WmsInventory<br/>ArrivalAnalysis｜ArrivalAnomalies<br/>ProductNames｜ShippingLabels"]
        Proto["WmsReadProtocol<br/>只允許查詢類 serviceType"]
        EP --> Auth
        EP --> Domain --> Proto
    end

    DB[("PostgreSQL<br/>21 張資料表")]
    WMS["GLINK WMS<br/>訂單／入庫／庫存／面單"]
    Ragic["Ragic<br/>直播場次表"]

    RQ -- "fetch + X-Shipping-Client header<br/>HttpOnly session cookie" --> EP
    Domain <--> DB
    Proto -- "簽章 POST（唯讀）" --> WMS
    Domain -- "GET（唯讀）" --> Ragic
```

### 一次「快速查詢」的請求流程

```mermaid
sequenceDiagram
    autonumber
    actor CS as 客服
    participant UI as WmsLookupPanel
    participant API as /_api/wms-lookup
    participant ACL as ShippingAccess
    participant DB as PostgreSQL
    participant WMS as GLINK WMS

    CS->>UI: 輸入訂單編號
    UI->>API: POST {number}（superjson）
    API->>ACL: requireSession(request, "user")
    ACL-->>API: role + passwordVersion 驗證通過
    API->>DB: 以外部單號／出庫單號比對本地索引
    DB-->>API: 對應的 WMS 出庫單號（可能為多張補寄單）
    API->>WMS: 簽章查詢（QUERY / BATCH_QUERY）
    WMS-->>API: 訂單、包裹、商品
    API->>DB: 補中文品名（product_name_registry）
    API-->>UI: 結果 + 查詢 trace（每一階段成功／警告／錯誤）
    UI-->>CS: 階段、包裹、托運單號、查詢紀錄
```

---

## 資料模型（ER 圖）

資料表分為三群：**WMS 鏡像**（同步寫入、唯讀使用）、**平台自有資料**（人工處理結果與稽核紀錄）、**系統運作**（權限、同步批次）。

```mermaid
erDiagram
    wms_orders ||--o{ wms_order_items : "訂單商品"
    wms_orders ||--o{ wms_package_items : "包裹商品"
    wms_orders ||--o{ wms_stage_history : "階段變化"
    wms_asns ||--o{ wms_asn_lines : "入庫明細"
    wms_asns ||--|| arrival_note_analysis : "備註分析"
    wms_asn_lines ||--o| arrival_assignment_overrides : "人工場次指定"
    wms_asn_lines ||--o{ arrival_assignment_audit : "異動紀錄"
    wms_inventory ||--o{ wms_inventory_snapshots : "庫存快照"
    product_name_registry ||--o{ product_name_audit : "品名異動紀錄"
    product_name_registry ||--o{ product_name_candidates : "候選品名"
    product_name_registry ||--o| product_name_help : "待辦狀態"
    wms_sync_runs ||--o{ wms_inventory_snapshots : "同步批次"

    wms_orders {
        string order_number PK
        string ext_order_number
        string stage
        string status
        timestamp created_in_wms_at
        timestamp shipped_at
        timestamp stage_changed_at
        string tracking_number
        enum tracking_status
    }
    wms_order_items {
        string order_number PK
        int line_index PK
        string sku
        numeric quantity
        bool is_order_marker
    }
    wms_asns {
        string asn_number PK
        string asn_type
        string stage
        string warehouse_notes
        timestamp receive_time
    }
    wms_asn_lines {
        string asn_number PK
        int line_index PK
        string sku
        numeric expected_quantity
        numeric received_quantity
        numeric putaway_quantity
    }
    arrival_note_analysis {
        string asn_number PK
        string classification
        string ragic_status
        string matched_session_id
        bool needs_review
    }
    arrival_assignment_overrides {
        string asn_number PK
        int line_index PK
        enum status
        string session_id
        string reason
        int version
    }
    arrival_assignment_audit {
        bigint id PK
        string request_id UK
        string action
        json previous_result
        json modified_result
    }
    product_name_registry {
        string sku PK
        string name
        string source
        bool confirmed
        int version
    }
    access_passwords {
        enum role PK
        string password_hash
        string salt
        int version
    }
    wms_sync_runs {
        bigint id PK
        enum mode
        enum status
        string phase
        int phase_page
        timestamp lease_until
    }
```

完整欄位定義見 [`helpers/schema.tsx`](helpers/schema.tsx)（kysely-codegen 產生）。

---

## CRUD 對照表

外部系統（WMS、Ragic）**一律唯讀**；所有「寫入」都只發生在本平台資料庫。

| 資源 | Create | Read | Update | Delete | 入口 |
| --- | :---: | :---: | :---: | :---: | --- |
| **場次人工指定**<br/>`arrival_assignment_overrides` | ✅ 指定／待確認／排除 | ✅ 場次歸屬工作台 | ✅ upsert，`version + 1` | ✅ 「恢復」＝刪除人工結果 | `POST /inventory-anomaly-actions`、`GET /inventory-anomalies` |
| **商品中文名稱**<br/>`product_name_registry` | ✅ 單筆／批次匯入 | ✅ 待辦清單 | ✅ 修改名稱，`version + 1` | — | `POST /product-name-actions`、`GET /product-name-issues` |
| **商品名稱待辦**<br/>`product_name_help` | ✅ | ✅ | ✅ 待處理／處理中／完成 | — | `POST /product-name-actions`（`mark`） |
| **存取密碼**<br/>`access_passwords` | ✅ 首次設定 | ✅ 是否已設定、更新時間（不回傳雜湊） | ✅ 改密碼，舊 session 立即失效 | — | `POST /access-passwords`、`GET /access-passwords` |
| **登入失敗紀錄**<br/>`login_failures` | ✅ 失敗一次寫一筆 | ✅ 15 分鐘內次數判斷鎖定 | — | ✅ 成功登入清除、24 小時自動清理 | `POST /access-login` |
| **WMS 鏡像**<br/>`wms_orders` 等 | ✅ 同步寫入 | ✅ 報表、出貨進度 | ✅ 同步 upsert | ✅ 重新同步時替換明細 | `POST /sync-run` |
| **稽核紀錄**<br/>`*_audit` | ✅ append-only | ✅ 顯示最近 5 筆歷程 | ❌ 不可改 | ❌ 不可刪 | 隨上方操作自動寫入 |

**冪等設計**：所有人工操作都帶前端產生的 `requestId`（UUID），稽核表以 `requestId` 去重，網路重送不會重複寫入。
**樂觀併發**：人工結果帶 `version` 欄位，每次更新 `+1`，並在交易中 `SELECT … FOR UPDATE` 鎖定該列。

詳細流程與序列圖：[`docs/crud.md`](docs/crud.md)

---

## API 端點

Floot 以檔名決定路由：`endpoints/<name>_<METHOD>.ts` → `/_api/<name>`；同名 `.schema.ts` 同時提供 Zod 驗證與前端 typed client。

| 分類 | 端點 | 方法 | 最低權限 |
| --- | --- | :---: | --- |
| 登入 | `access-login`、`access-logout`、`access-session` | POST / POST / GET | 公開 / — / 使用者 |
| 密碼 | `access-passwords` | GET、POST | 管理員 |
| 查詢 | `wms-lookup`、`tracking-lookup`、`related-orders` | POST | 使用者 |
| 出貨 | `shipping-orders` | POST | 使用者 |
| 同步 | `sync-run`、`sync-status` | POST / GET | 使用者 |
| 庫存 | `inventory-list`、`inventory-detail`、`inventory-insights` | POST / POST / GET | 使用者 |
| 庫存 | `inventory-refresh`、`inventory-export` | POST | 主管 |
| 直播 | `live-sessions` | GET | 使用者 |
| 到貨率 | `arrival-overview`、`arrival-detail`、`company-arrivals`、`arrival-reanalyze` | GET / POST | 主管 |
| 場次歸屬 | `inventory-anomalies`、`inventory-anomaly-actions` | GET / POST | 主管 |
| 品名 | `product-name-issues`、`product-name-actions` | GET / POST | 主管 |
| 報表 | `dashboard` | GET | 主管 |
| 維護 | `wms-diagnose`、`wms-scope` | POST / GET | 管理員 + Floot 擁有者 |

---

## 權限設計（三層密碼）

```mermaid
flowchart TB
    subgraph Roles["角色（權限向下包含）"]
        A["管理員 admin<br/>= SHIPPING_ACCESS_KEY 密鑰"]
        M["主管 manager<br/>4–8 位數字密碼"]
        U["使用者 user<br/>4–8 位數字密碼"]
        A --> M --> U
    end
    U -.-> P1["快速查詢・直播場次・出貨進度・庫存總覽"]
    M -.-> P2["＋ 營運數據・到貨率・場次歸屬・品名待辦・Excel 匯出"]
    A -.-> P3["＋ 設定使用者／主管密碼・WMS 診斷"]
```

- 使用者／主管密碼以 **scrypt（N=16384）+ 隨機 salt** 雜湊存 DB；驗證時比對所有角色，避免以回應時間推測哪個角色存在。
- Session 為 **HMAC-SHA256 簽章 cookie**（`__Host-` 前綴、HttpOnly、Secure、8 小時），內含 `passwordVersion`；**改密碼後舊 session 立即失效**。
- 所有 API 需帶 `X-Shipping-Client: 1` header，跨站表單無法偽造，降低 CSRF 風險。
- 登入失敗鎖定：同一來源 15 分鐘內 5 次、全站 50 次即暫停；來源 IP 只存 SHA-256 雜湊。

---

## WMS 手動同步流程

依使用者要求**不做自動排程**，由「更新資料」按鈕觸發。Serverless 有執行時間上限，因此同步設計成**可續跑的狀態機**：每次呼叫最多處理約 40 秒，前端持續送 `continue` 直到完成；以 lease 防止兩個人同時更新。

```mermaid
stateDiagram-v2
    [*] --> created: start（首次 30 天／之後增量＋30 分鐘重疊）
    created --> stages: 新建訂單分頁讀完
    stages --> shipping: 階段變化寫入 wms_stage_history
    shipping --> open: 已出貨訂單讀完
    open --> asns: 處理中訂單（各階段）補齊
    asns --> inventory: 入庫單與明細（近 90 天）
    inventory --> labels: 相關 SKU 庫存快照
    labels --> done: 面單 PDF 解析托運單號（每次 ≤200 張）
    done --> [*]
    created --> failed: 錯誤
    asns --> failed: 錯誤
    labels --> failed: 錯誤
    failed --> [*]: 保留錯誤階段，下次可續跑
```

---

## 專案結構

```
.
├── pages/            # 路由頁面（_index = /），*.pageLayout.tsx 套用登入閘門
├── components/       # 業務元件（OperationsHub、WmsLookupPanel、ShippingProgress…）
│                     # 以及 Floot 內建 UI 元件庫（Button、Dialog、Select…，Radix UI 為底）
├── endpoints/        # 後端 API：<name>_<GET|POST>.ts + 對應 .schema.ts（Zod + typed client）
├── helpers/          # 領域邏輯、DB 存取、WMS 協定、共用型別與 *.spec.tsx 測試
│   ├── schema.tsx    # 資料庫型別（kysely-codegen 產生）
│   └── db.tsx        # Kysely + postgres.js 連線
├── docs/             # 架構、CRUD、設計原則文件
├── base.css          # 設計 token（顏色、字體、間距、圓角）
└── package.json      # 相依套件清單（供參考，見下方「關於執行環境」）
```

---

## 安全與資料原則

- **外部系統唯讀**：`WmsReadProtocol` 以白名單限制只能呼叫查詢類 `serviceType`，建立／取消類請求在程式層就被拒絕（有測試覆蓋）。Ragic 只用 GET。
- **不存客戶個資**：收件人姓名、電話、地址不存不顯示。
- **未知 ≠ 0**：WMS 在出貨前商品數量回傳 0，平台顯示為「未提供」；可用庫存 0 也不等於確定缺貨。
- **訂單比對標記**：公司在每張訂單加了一行 SKU = 訂單編號的標記，統計時排除。
- **憑證與租戶資料只在後端**：WMS／Ragic 金鑰、管理員密鑰、WMS 客戶與倉庫代碼、Ragic 表單網址都只存在環境變數，不進前端也不進 Git。
- **人工修改可追溯**：場次指定與品名修改都寫入 append-only 稽核表，記錄修改前後內容與操作角色。

---

## 測試

`helpers/*.spec.tsx` 共 **77 個測試案例**，涵蓋：

- 權限與 session（各層級登入、偽造／過期／輪替 session 在呼叫 WMS 前即被拒、改密碼後失效、登入鎖定）
- WMS 協定（只提供查詢類 builder、簽章格式含中文、租戶與倉庫由後端綁定）
- 入庫單備註解析（直播主／日期／代播／補入庫／跨年推算）
- 到貨率計算（未知應到數不算完成、超收、重複 SKU）
- 前端查詢紀錄呈現（React Testing Library）

在 Floot 內以內建測試執行器執行。

---

## 關於執行環境

本專案在 **Floot** 平台上開發與部署，程式碼依 Floot 的檔案慣例組織（pages / components / endpoints / helpers），由 Floot 負責打包、路由、資料庫與 secrets 注入，**本倉庫不包含可獨立啟動的 dev server 設定**。`package.json` 列出實際使用的套件與版本，方便閱讀與日後搬遷。

需要的環境變數（皆為後端 secrets，**不寫進程式碼**）：

| 變數 | 用途 |
| --- | --- |
| `FLOOT_DATABASE_URL` | PostgreSQL 連線字串 |
| `SHIPPING_ACCESS_KEY` | 管理員密鑰，同時作為 session 簽章金鑰 |
| `WMS_ACCESS_ID`、`WMS_SECRET_KEY` | GLINK WMS 查詢簽章用 partner 憑證 |
| `WMS_CUSTOMER_CODE`、`WMS_WAREHOUSE_CODE` | WMS 客戶代碼與倉庫代碼（後端綁定，前端無法指定） |
| `WMS_ENVIRONMENT` | `production`（預設）或 `test` |
| `RAGIC_API_KEY`、`RAGIC_SHEET_URL` | Ragic 唯讀 API Key 與直播場次表網址（任一未設定時直播頁顯示示範資料） |

### 部署前要替換的設定檔

公開版本以示範值取代了公司資料，部署到自己的環境時請修改：

| 檔案 | 內容 |
| --- | --- |
| [`helpers/HostConfig.tsx`](helpers/HostConfig.tsx) | 直播主名稱、簡稱（備註裡的單字標記）、SKU 前綴、行事曆顏色。示範值為「晴晴」「星星」，入庫單備註解析、場次比對、行事曆配色都從這裡讀取 |
| [`helpers/BrandConfig.tsx`](helpers/BrandConfig.tsx) | 公司名稱與 Logo 路徑（側欄、登入頁） |
