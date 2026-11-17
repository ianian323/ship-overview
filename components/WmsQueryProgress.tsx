import type { WmsQueryTrace } from "../helpers/WmsQueryTrace";
import styles from "./WmsLookupPanel.module.css";
const steps = ["正在連接 WMS…", "正在確認訂單…", "正在取得出貨資料…", "正在整理包裹商品…", "正在整理查詢結果…", "查詢完成"];
const positions: Partial<Record<WmsQueryTrace.Stage, number>> = { WMS_CONNECTION: 0, ORDER_DATA: 1, SHIPPING_DATA: 2, PACKAGE_DATA: 3, PRODUCT_DATA: 3, PRODUCT_NAMES: 3, RESULT: 4 };
export function WmsQueryProgress({ phase, className }: { phase: WmsQueryTrace.Stage; className?: string }) {
  const current = positions[phase] ?? 0;
  return <div className={`${styles.progress} ${className ?? ""}`} role="status" aria-live="polite"><div className={styles.scan} aria-hidden="true"/><p className={styles.progressTitle}>{steps[current]}</p><ol className={styles.progressSteps}>{steps.map((step, index) => <li key={step} data-active={index === current} data-visited={index < current}><span aria-hidden="true">{index + 1}</span><small>{step.replace("…", "")}</small></li>)}</ol></div>;
}