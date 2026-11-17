# CRUD 設計說明

本平台對外部系統（GLINK WMS、Ragic）**只讀不寫**。所有 Create / Update / Delete 都只作用在平台自己的 PostgreSQL，並且盡量做到「可追溯、可重送、可還原」。

以下以兩個最完整的 CRUD 資源說明：**場次人工指定** 與 **商品中文名稱**。

---

## 1. 場次人工指定（`arrival_assignment_overrides`）

### 背景

每張 WMS 入庫單（ASN）的備註會寫直播場次，例如「晴晴1006-示範商品」。系統用 `ArrivalKeys.analyzeNote()` 自動解析，大多數可以直接歸入 Ragic 的直播場次；但遇到「多個日期」「只有月份」「補入庫」「同一天兩個購物車」等情況，需要主管人工判斷。

人工結果**以 ASN 明細的 `line_index` 為單位**（而不是 SKU），因為同一個 SKU 可能被不同場次重複使用。

### 操作對照

| 動作 | HTTP | 對資料表的影響 | CRUD |
| --- | --- | --- | --- |
| 讀取待處理清單 | `GET /_api/inventory-anomalies` | 讀 `wms_asn_lines` + `arrival_note_analysis` + `arrival_assignment_overrides` + 最近 5 筆稽核 | **R** |
| 指定場次 `assign` | `POST /_api/inventory-anomaly-actions` | 先向 Ragic 重新驗證場次 → upsert override（`status=assigned`） | **C / U** |
| 標記待確認 `pending` | 同上 | upsert override（`status=pending`） | **C / U** |
| 排除統計 `exclude` | 同上（必填 `reason`） | upsert override（`status=excluded`） | **C / U** |
| 恢復 `restore` | 同上 | 刪除 override，回到系統自動判斷 | **D** |

每一次 C / U / D 都會在**同一個交易**內寫一筆 `arrival_assignment_audit`，記錄：原始系統判斷、修改前、修改後、操作角色、備註。

### 序列圖

```mermaid
sequenceDiagram
    autonumber
    actor Mgr as 主管
    participant UI as 場次歸屬工作台
    participant API as inventory-anomaly-actions
    participant Ragic
    participant DB as PostgreSQL

    Mgr->>UI: 選擇明細 → 指定「晴晴 10/06 B 車」
    UI->>API: POST {requestId(UUID), action:"assign", items[], session}
    API->>API: Zod 驗證（批次只限同一張 ASN、排除必填原因）
    API->>DB: 以 requestId 查稽核表（已處理過？）
    alt 重送的請求
        API-->>UI: {updated: 0}（冪等，不重複寫）
    else 新請求
        API->>Ragic: 讀當月場次，確認 id / code / 日期 / 購物車仍一致
        Ragic-->>API: 場次資料
        API->>DB: BEGIN
        loop 每一筆明細
            API->>DB: SELECT … FOR UPDATE（鎖定 ASN 明細與舊 override）
            API->>DB: INSERT … ON CONFLICT DO UPDATE（version + 1）
            API->>DB: INSERT arrival_assignment_audit
        end
        API->>DB: COMMIT
        API-->>UI: {updated, recalculated: 受影響的場次}
        UI->>UI: 讓相關場次到貨率查詢失效並重新讀取
    end
```

### 狀態

```mermaid
stateDiagram-v2
    [*] --> 系統判斷: 入庫單備註分析
    系統判斷 --> 已指定: assign
    系統判斷 --> 待確認: pending
    系統判斷 --> 已排除: exclude（需原因）
    待確認 --> 已指定: assign
    待確認 --> 已排除: exclude
    已指定 --> 已排除: exclude
    已排除 --> 已指定: assign
    已指定 --> 系統判斷: restore（刪除人工結果）
    待確認 --> 系統判斷: restore
    已排除 --> 系統判斷: restore
```

---

## 2. 商品中文名稱（`product_name_registry`）

| 動作 | HTTP（`action`） | 影響 | CRUD |
| --- | --- | --- | --- |
| 讀取缺名稱清單與摘要 | `GET /_api/product-name-issues` | 讀 registry、candidates、checks、help | **R** |
| 單筆設定名稱 | `POST /_api/product-name-actions`（`set_name`） | upsert registry（`confirmed=true`、`version+1`）＋寫 audit | **C / U** |
| 批次匯入 | 同上（`bulk_set_name`，≤1000 筆，重複 SKU 直接拒絕） | 逐筆 upsert ＋ audit | **C / U** |
| 重新向 WMS 查詢 | 同上（`recheck`，≤200 SKU） | 寫 candidates、checks；只有單一、無衝突的來源才自動補上 | **C / U** |
| 標記待辦狀態 | 同上（`mark`） | upsert `product_name_help`（open / pending / completed） | **C / U** |

**來源優先序**：人工確認 ＞ WMS 入庫明細 ＞ WMS 庫存 ＞ 歷史出庫。不同來源名稱衝突時**不自動覆蓋**，留給人工決定。

---

## 3. 其他資源

| 資源 | C | R | U | D | 說明 |
| --- | :---: | :---: | :---: | :---: | --- |
| `access_passwords` | ✅ | ✅ | ✅ | — | 管理員設定使用者／主管密碼；只回傳「是否已設定、更新時間」 |
| `login_failures` | ✅ | ✅ | — | ✅ | 失敗寫入、鎖定判斷、成功清除、24 小時清理 |
| `wms_sync_runs` | ✅ | ✅ | ✅ | — | 同步批次；phase / page / lease 讓同步可續跑 |
| `wms_orders` 等鏡像表 | ✅ | ✅ | ✅ | ✅ | 由同步 upsert；明細表以「先刪後寫」整批替換 |
| `arrival_note_analysis` | ✅ | ✅ | ✅ | — | 「重新分析」以目前規則重算，不動人工結果 |
| `*_audit` | ✅ | ✅ | ❌ | ❌ | append-only |

---

## 設計重點

- **冪等**：前端每次操作產生 `requestId`，後端以稽核表去重。
- **併發**：`SELECT … FOR UPDATE` ＋ `version` 欄位。
- **可還原**：人工結果與系統判斷分開存，「恢復」只要刪掉人工結果。
- **可追溯**：稽核表保存修改前後完整 JSON。
- **外部唯讀**：寫入前會再向 Ragic 驗證場次，但永遠不回寫 Ragic 或 WMS。
