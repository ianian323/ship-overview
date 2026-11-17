import { useContext, useState } from "react";
import { BrandConfig } from "../helpers/BrandConfig";
import { Link } from "react-router-dom";
import { Helmet } from "react-helmet";
import { Search, Truck, BarChart3, ChevronRight, ShieldCheck, LogOut, Plug, KeyRound, Lock, CalendarDays, Boxes } from "lucide-react";
import { LiveSchedule } from "./LiveSchedule";
import { WmsLookupPanel } from "./WmsLookupPanel";
import { ShippingProgress } from "./ShippingProgress";
import { OperationsDashboard } from "./OperationsDashboard";
import { AccessSettings } from "./AccessSettings";
import { InventoryManagement } from "./InventoryManagement";
import { Button } from "./Button";
import { ShippingSessionContext } from "../helpers/ShippingSessionContext";
import { AccessRoles } from "../helpers/AccessRoles";
import styles from "./OperationsHub.module.css";
type Section = "lookup" | "shipping" | "live" | "inventory" | "analytics" | "connections" | "settings";
const navigation = [
  { id: "lookup", href: "/", label: "快速查詢", icon: Search, minimum: "user", eyebrow: "ORDER LOOKUP" },
  { id: "live", href: "/live", label: "直播場次", icon: CalendarDays, minimum: "user", eyebrow: "LIVE SCHEDULE" },
  { id: "shipping", href: "/shipping", label: "出貨進度", icon: Truck, minimum: "user", eyebrow: "SHIPPING PROGRESS" },
  { id: "inventory", href: "/inventory", label: "庫存管理", icon: Boxes, minimum: "user", eyebrow: "INVENTORY MANAGEMENT" },
  { id: "analytics", href: "/analytics", label: "營運數據", icon: BarChart3, minimum: "manager", eyebrow: "OPERATIONS" },
] as const;
const bottom = [
  { id: "settings", href: "/settings", label: "密碼設定", icon: KeyRound, minimum: "admin", eyebrow: "ACCESS" },
  { id: "connections", href: "/connections", label: "串接狀態", icon: Plug, minimum: "user", eyebrow: "CONNECTIONS" },
] as const;
const all = [...navigation, ...bottom];
function cx(value: string) { return value.split(/\s+/).map(name => styles[name] ?? name).join(" "); }
export default function OperationsHub({ initialSection = "lookup", className }: { initialSection?: Section; className?: string }) {
  const session = useContext(ShippingSessionContext);
  const role = session?.role ?? null;
  const [loggingOut, setLoggingOut] = useState(false);
  const [error, setError] = useState("");
  const current = all.find(item => item.id === initialSection)!;
  const allowed = AccessRoles.allows(role, current.minimum);
  async function logout() { if (!session || loggingOut) return; setLoggingOut(true); setError(""); try { await session.logout(); } catch { setError("登出未完成，請重試。"); } finally { setLoggingOut(false); } }
  const link = (item: (typeof all)[number]) => <Link key={item.id} to={item.href} className={cx(`nav-item ${initialSection === item.id ? "active" : ""}`)} aria-current={initialSection === item.id ? "page" : undefined}><item.icon size={19}/><span>{item.label}</span></Link>;
  return <div className={cx(`app-shell ${className ?? ""}`)}><Helmet><title>出貨進度總覽｜{current.label}</title><html lang="zh-Hant"/></Helmet>
    <aside className={cx("sidebar")}>
      <Link to="/" className={cx("brand")}><img className={cx("brand-logo")} src={BrandConfig.logoMark} alt={BrandConfig.name} width={48} height={24}/><div><strong>出貨進度總覽</strong><span>Shipping Overview</span></div></Link>
      <div className={cx("workspace-label")}>工作空間</div>
      <nav aria-label="主選單" className={cx("main-nav")}>{navigation.filter(item => AccessRoles.allows(role, item.minimum)).map(link)}{AccessRoles.allows(role, "admin") && <Link to="/settings" className={cx(`nav-item mobile-only ${initialSection === "settings" ? "active" : ""}`)}><KeyRound size={19}/><span>密碼設定</span></Link>}</nav>
      <div className={cx("sidebar-bottom")}>
        {bottom.filter(item => AccessRoles.allows(role, item.minimum)).map(link)}
        <div className={cx("workspace-note")}><ShieldCheck size={18}/><div>{role ? `${AccessRoles.labels[role]}身分` : "訂單查詢工作空間"}<small>唯讀存取</small></div></div>
      </div>
    </aside>
    <div className={cx("main-shell")}>
      <header className={cx("topbar")}><div className={cx("breadcrumbs")}>工作中心<ChevronRight size={14}/><strong>{current.label}</strong></div><div className={cx("topbar-right")}><span className={cx("connection-pill")}><ShieldCheck size={14}/>{role ? AccessRoles.labels[role] : "唯讀查詢"}</span><Button type="button" variant="outline" disabled={loggingOut} onClick={() => void logout()}><LogOut size={15}/>{loggingOut ? "登出中…" : "登出"}</Button></div></header>
      <main className={cx(initialSection === "lookup" ? "content lookup-page" : "content")}>
        {error && <p role="alert">{error}</p>}
        <div className={cx("page-heading")}><div><span className={cx("eyebrow")}>{current.eyebrow}</span><h1>{current.label}</h1></div></div>
        {!allowed ? <section className={cx("coming-soon")}><span className={cx("coming-icon")}><Lock size={34}/></span><h2>沒有使用權限</h2><p>目前的登入身分無法使用「{current.label}」。如需使用，請改用權限較高的密碼登入。</p><Button asChild variant="outline"><Link to="/">返回快速查詢</Link></Button></section>
          : initialSection === "lookup" ? <WmsLookupPanel/>
          : initialSection === "shipping" ? <ShippingProgress/>
          : initialSection === "live" ? <LiveSchedule/>
          : initialSection === "inventory" ? <InventoryManagement/>
          : initialSection === "analytics" ? <OperationsDashboard/>
          : initialSection === "settings" ? <AccessSettings/>
          : <div className={cx("connection-list")}><section className={cx("connection-row")}><span className={cx("connection-icon")}><Truck size={22}/></span><div><h2>WMS 訂單與庫存查詢</h2><p>唯讀讀取訂單狀態、包裹、商品與庫存。出貨進度與營運數據使用手動更新的資料。</p></div><span className={cx("badge green")}>已串接</span></section><section className={cx("connection-row")}><span className={cx("connection-icon")}><CalendarDays size={22}/></span><div><h2>Ragic 直播場次</h2><p>唯讀讀取 Ragic 直播場次表的場次代號、直播日期、購物車與備註（注意事項），顯示在「直播場次」行事曆。</p></div><span className={cx("badge neutral")}>串接中</span></section><div className={cx("privacy-note")}><ShieldCheck size={20}/><div><strong>唯讀查詢</strong><p>僅讀取資料，不修改倉庫系統；不保存客戶姓名、電話或地址。</p></div></div></div>}
      </main>
    </div>
  </div>;
}
