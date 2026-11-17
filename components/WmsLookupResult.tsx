import { Package, CheckCircle2, Copy } from "lucide-react";
import { useState } from "react";
import { Button } from "./Button";
import type { OutputType } from "../endpoints/wms-lookup_POST.schema";
import { WmsResultView } from "../helpers/WmsResultView";
import { TrackingNumbers } from "./TrackingNumbers";
import type { TrackingItem } from "../endpoints/tracking-lookup_POST.schema";
import styles from "./WmsLookupPanel.module.css";
export function WmsLookupResult({ number, result, view, className }: { number: string; result: OutputType; view: ReturnType<typeof WmsResultView.prepare>; className?: string }) {
  const [copyStatus, setCopyStatus] = useState("");
  const [tracking, setTracking] = useState<TrackingItem[]>([]);
  async function copy() {
    let parcelIndex = 0;
    const text = ["【訂單查詢】", "訂單編號：" + number, ...tracking.filter(t => t.number).map(t => `托運單號：${t.number}（${t.carrierName}）`), ...view.orders.flatMap(order => [
      "WMS 出庫單號：" + order.source.number,
      "貨運狀態：" + order.shipping.label + (order.shipping.detail ? `（${order.shipping.detail}）` : ""),
      order.statusNote.timing, ...(order.statusNote.note ? ["貨況備註：" + order.statusNote.note] : []),
      "發運時間：" + order.shippingTime,
      "訂單作業歷程：尚未取得",
      ...order.parcels.flatMap(parcel => ["包裹 " + (++parcelIndex), ...parcel.items.flatMap(item => ["商品名稱：" + (item.name ?? "尚未取得"), "SKU：" + (item.sku ?? "尚未提供"), "數量：" + (item.quantity ?? "尚未提供")])]),
      ...(order.showOrderItems ? ["訂單商品（尚未取得包裹分配）", "以下為訂單明細，尚無法確認各包裹實際內容或裝箱數量。", ...order.orderItems.flatMap(item => ["商品名稱：" + (item.name ?? "尚未取得"), "SKU：" + (item.sku ?? "尚未提供"), "訂單數量：" + (item.quantity ?? "尚未提供")])] : [])
    ]), "查詢時間：" + WmsResultView.time(result.queriedAt)].join("\n");
    try { await navigator.clipboard.writeText(text); setCopyStatus("摘要已複製"); } catch { setCopyStatus("瀏覽器未允許複製，請手動選取結果。"); }
  }
  let parcelIndex = 0;
  return <section className={`${styles.result} ${className ?? ""}`} aria-label="訂單查詢結果" aria-live="polite">
    <div className={styles.found}><CheckCircle2 size={18}/><strong>已找到訂單</strong><span>{result.trace?.events.some(event => event.state === "warning" || event.state === "error") ? "部分資料待確認" : "✓ 查詢完成"}</span></div>
    <div className={styles.identity}><div><span className={styles.identityLabel}><Package size={17}/>訂單編號</span><h2>{number}</h2></div>{view.orders.length === 1 && <span className={styles.statusBadge} data-tone={view.orders[0].shipping.tone}>{view.orders[0].shipping.label}</span>}</div>
    {view.orders.map((order, index) => <article className={styles.order} key={index}>
      {view.orders.length > 1 && <h3 className={styles.shipmentTitle}>出貨明細 {index + 1}・WMS 出庫單號：{order.source.number}</h3>}
      <div className={styles.shippingGrid}>
        <section className={styles.shippingState} data-tone={order.shipping.tone}>
          <h3>貨運狀態</h3><p><span aria-hidden="true">{order.shipping.icon}</span>{order.shipping.label}</p>
          <div className={styles.statusContext}>{order.shipping.detail && <strong>{order.shipping.detail}</strong>}<span>{order.statusNote.timing}</span></div>
          {order.statusNote.note && <p className={styles.statusRemark}>{order.statusNote.note}</p>}
        </section>
        <section className={styles.shippingDate}><h3>發運時間</h3><p>{order.shippingTime}</p><small>台灣時間</small></section>
      </div>
      {index === 0 && <TrackingNumbers number={number} onLoaded={setTracking}/>}
      <section className={styles.operationHistory} aria-label="訂單作業紀錄">
        <h3>訂單作業紀錄</h3>
        <p>來源尚未提供作業歷程，暫時無法列出最近五筆紀錄。</p>
        <small>揀貨、打包等發生時間尚未取得；下方查詢日誌的時間僅代表本次讀取時間。</small>
      </section>
      <section className={styles.packages} aria-label="包裹與商品">
        <div className={styles.sectionHeading}><h3>包裹與商品</h3><span>{order.source.dataQuality && order.source.dataQuality.packages !== "provided" ? "包裹數量待確認" : `${order.parcels.length} 個包裹`}</span></div>
        {order.source.dataQuality?.packages === "invalid" && <p className={styles.warningText}>包裹資料格式異常，已保留可辨識的資料。</p>}
        {!order.parcels.length && <p className={styles.empty}>來源尚未提供包裹明細，包裹數量與商品分配尚無法確認。</p>}
        {order.parcels.map((parcel, packageIndex) => <section className={styles.parcel} key={packageIndex} aria-label={`包裹 ${parcelIndex + 1}`}>
          <header><h4><Package size={17}/>包裹 {++parcelIndex}</h4>{parcel.number && <small>包裹編號：{parcel.number}</small>}</header>
          {!parcel.items.length && <p className={styles.empty}>來源尚未提供此包裹的商品明細。</p>}
          {parcel.items.map((item, itemIndex) => <div className={styles.product} key={itemIndex}><strong data-missing={!item.name}>{item.name ?? "商品名稱：尚未取得"}</strong>{item.sku === number && <small className={styles.hint}>訂單比對標記（SKU 與訂單編號相同，不計入商品統計）</small>}<div><span>SKU：<code>{item.sku ?? "尚未提供"}</code></span><span>數量：<b>{item.quantity ?? "尚未提供"}</b></span></div></div>)}
        </section>)}
        {order.showOrderItems && <section className={styles.parcel} aria-label="訂單商品（尚未取得包裹分配）">
          <header><h4>訂單商品</h4><small>尚未取得包裹分配</small></header>
          <p className={styles.empty}>以下為訂單明細，尚無法確認各包裹實際內容或裝箱數量。</p>
          {order.orderItems.map((item, itemIndex) => <div className={styles.product} key={itemIndex}><strong data-missing={!item.name}>{item.name ?? "商品名稱：尚未取得"}</strong>{item.sku === number && <small className={styles.hint}>訂單比對標記（SKU 與訂單編號相同，不計入商品統計）</small>}<div><span>SKU：<code>{item.sku ?? "尚未提供"}</code></span><span>訂單數量：<b>{item.quantity ?? "尚未提供"}</b></span></div></div>)}
        </section>}
      </section>
    </article>)}
    <div className={styles.resultActions}><span>查詢時間：{WmsResultView.time(result.queriedAt)}</span><Button type="button" variant="outline" onClick={() => void copy()}><Copy size={15}/>複製摘要</Button></div>
    {copyStatus && <p role="status" className={styles.hint}>{copyStatus}</p>}
  </section>;
}
