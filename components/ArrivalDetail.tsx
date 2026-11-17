import { AlertTriangle, PackageCheck } from "lucide-react";
import { Skeleton } from "./Skeleton";
import { WmsQueries } from "../helpers/WmsQueries";
import { WmsResultView } from "../helpers/WmsResultView";
import type { InputType } from "../endpoints/arrival-detail_POST.schema";
import type { ArrivalItem } from "../endpoints/arrival-overview_GET.schema";
import styles from "./ArrivalDetail.module.css";

const stateText: Record<ArrivalItem["state"], string> = { not_arrived: "尚未到貨", partial: "部分到貨", complete: "已到齊", over: "超收", no_expected: "無應到數量" };
export const pct = (rate: number | null) => rate === null ? "—" : `${Math.round(rate * 1000) / 10}%`;

/** Overall bar + per-product list of 應到 / 已點收 for one live session (or the unassigned products). */
export function ArrivalDetail({ query, compact = false, className }: { query: InputType; compact?: boolean; className?: string }) {
  const detail = WmsQueries.useArrivalDetail(query);
  const data = detail.data;
  if (detail.isError) return <p className={`${styles.error} ${className ?? ""}`} role="alert"><AlertTriangle size={14}/>{detail.error instanceof Error ? detail.error.message : "無法讀取到貨明細。"}</p>;
  if (!data) return <div className={className}><Skeleton style={{ height: 14, width: "60%" }}/><Skeleton style={{ height: 8, marginTop: 10 }}/></div>;
  if (!data.items.length) return <p className={`${styles.empty} ${className ?? ""}`}><PackageCheck size={15}/>{data.pendingDateAsns>0 ? `目前沒有已確認歸屬這場的入庫單；另有 ${data.pendingDateAsns} 張入庫單備註提到此日期，但場次資訊待主管確認，尚未計入到貨率。` : "這個場次目前沒有已確認歸屬的採購入庫單。"}</p>;
  const t = data.totals;
  return <div className={`${styles.wrap} ${compact ? styles.compact : ""} ${className ?? ""}`}>
    <div className={styles.summary}>
      <div className={styles.rate} data-tone={t.rate === null ? "none" : t.rate >= 1 ? "done" : t.rate >= 0.5 ? "mid" : "low"}>{pct(t.rate)}</div>
      <div className={styles.summaryText}><strong>商品到貨率</strong><span>已點收 {t.received.toLocaleString()} ／ 應到 {t.expected.toLocaleString()} 件・{t.skus} 項商品</span><span>未到貨 {t.notArrived}・部分 {t.partial}・已到齊 {t.complete}</span></div>
    </div>
    <Bar rate={t.rate}/>
    {!!data.notes.length && <p className={styles.sources}>依入庫單備註：{data.notes.join("、")}</p>}
    <ul className={styles.items}>
      {data.items.map(item => <li key={item.sku} data-state={item.state}>
        <div className={styles.itemHead}><span className={styles.name}>{item.name ?? "商品名稱尚未取得"}</span><span className={styles.itemPct}>{pct(item.rate)}</span></div>
        <Bar rate={item.rate} thin/>
        <div className={styles.itemMeta}><code>{item.sku}</code><span>點收 <b>{item.received.toLocaleString()}</b> ／ 應到 {item.expected.toLocaleString()}</span>{item.putaway < item.received && <span>已上架 {item.putaway.toLocaleString()}</span>}<span className={styles.state}>{stateText[item.state]}</span>{item.source === "sku" && <span className={styles.inferred} title="這張入庫單的備註沒有寫場次，改用 SKU 或品名的日期推定">依 SKU 推定</span>}{item.source === "manual" && <span className={styles.inferred}>人工已確認</span>}{item.lastReceivedAt && !compact && <span>最近收貨 {WmsResultView.time(item.lastReceivedAt)}</span>}</div>
      </li>)}
    </ul>
    <p className={styles.note}>場次依入庫單備註的明確線索或人工確認結果歸屬；不以 SKU 或品名猜測場次。不含退貨入庫、作廢單與訂單比對標記。{data.pendingDateAsns>0&&`另有 ${data.pendingDateAsns} 張同日期線索的入庫單待確認。`} 資料更新時間：{data.lastUpdatedAt ? WmsResultView.time(data.lastUpdatedAt) : "—"}</p>
  </div>;
}

export function Bar({ rate, thin = false }: { rate: number | null; thin?: boolean }) {
  const width = rate === null ? 0 : Math.max(0, Math.min(1, rate)) * 100;
  return <div className={`${styles.bar} ${thin ? styles.thin : ""}`}><i style={{ width: `${width}%` }} data-tone={rate === null ? "none" : rate >= 1 ? "done" : rate >= 0.5 ? "mid" : "low"}/></div>;
}
