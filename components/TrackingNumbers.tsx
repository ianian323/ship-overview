import { useEffect, useState } from "react";
import { Copy, Loader2, Truck } from "lucide-react";
import { Button } from "./Button";
import { postTrackingLookup, type TrackingItem } from "../endpoints/tracking-lookup_POST.schema";
import { TrackingLabels } from "../helpers/TrackingLabels";
import styles from "./TrackingNumbers.module.css";

/** Shows the carrier tracking number read from the shipping label. Loads after the order result so lookups stay fast. */
export function TrackingNumbers({ number, onLoaded, className }: { number: string; onLoaded?: (items: TrackingItem[]) => void; className?: string }) {
  const [items, setItems] = useState<TrackingItem[] | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    setItems(null); setError("");
    postTrackingLookup({ number }, { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) { setItems(result.items); onLoaded?.(result.items); } })
      .catch(problem => { if (!controller.signal.aborted) setError(problem instanceof Error ? problem.message : "托運單號暫時無法讀取。"); });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [number]);
  async function copy(value: string) {
    try { await navigator.clipboard.writeText(value); setCopied(value); } catch { setCopied(""); }
  }
  return <section className={`${styles.box} ${className ?? ""}`} aria-label="托運單號">
    <h3><Truck size={16}/>托運單號</h3>
    {!items && !error && <p className={styles.muted} role="status"><Loader2 size={14} className={styles.spin}/>正在讀取托運單…</p>}
    {error && <p className={styles.muted} role="alert">{error}</p>}
    {items?.map((item, index) => <div key={index} className={styles.row}>
      {item.number
        ? <><span className={styles.carrier}>{item.carrierName}</span><code className={styles.number}>{item.number}</code><Button type="button" variant="ghost" size="sm" onClick={() => void copy(item.number!)} aria-label={`複製托運單號 ${item.number}`}><Copy size={14}/>{copied === item.number ? "已複製" : "複製"}</Button></>
        : <span className={styles.muted}>{item.carrierName && `${item.carrierName}・`}{TrackingLabels.statusText[item.status]}{item.note ? `（${item.note}）` : ""}</span>}
    </div>)}
  </section>;
}
