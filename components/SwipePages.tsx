import { useRef, useState, type ReactNode } from "react";
import styles from "./SwipePages.module.css";

/** Horizontally swipeable pages with tabs: swipe on touch screens, click a tab on desktop. */
export function SwipePages({ labels, pages, className }: { labels: string[]; pages: ReactNode[]; className?: string }) {
  const [index, setIndex] = useState(0);
  const track = useRef<HTMLDivElement>(null);
  function go(i: number) {
    setIndex(i);
    const el = track.current;
    if (el) el.scrollTo({ left: el.clientWidth * i, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }
  function onScroll() {
    const el = track.current; if (!el || !el.clientWidth) return;
    const i = Math.round(el.scrollLeft / el.clientWidth);
    if (i !== index) setIndex(i);
  }
  return <div className={`${styles.wrap} ${className ?? ""}`}>
    <div className={styles.tabs} role="tablist">
      {labels.map((label, i) => <button key={label} type="button" role="tab" aria-selected={i === index} className={styles.tab} data-active={i === index} onClick={() => go(i)}>{label}</button>)}
    </div>
    <div ref={track} className={styles.track} onScroll={onScroll}>
      {pages.map((page, i) => <div key={i} className={styles.page} role="tabpanel" aria-label={labels[i]} aria-hidden={i !== index}>{page}</div>)}
    </div>
    <div className={styles.dots} aria-hidden="true">{labels.map((label, i) => <i key={label} data-active={i === index}/>)}</div>
  </div>;
}
