import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { BrandConfig } from "../helpers/BrandConfig";
import { Loader2 } from "lucide-react";
import { Helmet } from "react-helmet";
import { useQueryClient } from "@tanstack/react-query";
import { Input } from "./Input";
import { Button } from "./Button";
import { postAccessLogin } from "../endpoints/access-login_POST.schema";
import { getAccessSession } from "../endpoints/access-session_GET.schema";
import { postAccessLogout } from "../endpoints/access-logout_POST.schema";
import { ShippingSessionContext } from "../helpers/ShippingSessionContext";
import type { AccessRoles } from "../helpers/AccessRoles";
import styles from "./ShippingKeyGate.module.css";
export function ShippingKeyGate({ children, className }: { children: ReactNode; className?: string }) {
  const queryClient = useQueryClient();
  const [role, setRole] = useState<AccessRoles.Role | null>(null);
  const [expiresAt, setExpiresAt] = useState(0);
  const [checking, setChecking] = useState(true);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useCallback((message: string) => { setRole(null); setExpiresAt(0); setPassword(""); setError(message); queryClient.removeQueries(); }, [queryClient]);
  useEffect(() => {
    const controller = new AbortController();
    getAccessSession(controller.signal).then(session => { if (!controller.signal.aborted) { setRole(session?.role ?? null); setExpiresAt(session ? Date.parse(session.expiresAt) : 0); } }).catch(error => { if (!controller.signal.aborted) setError(error instanceof Error ? error.message : "無法確認登入狀態。"); }).finally(() => { if (!controller.signal.aborted) setChecking(false); });
    const expired = () => lock("登入已失效，請重新輸入密碼。");
    window.addEventListener("shipping-session-expired", expired);
    return () => { controller.abort(); window.removeEventListener("shipping-session-expired", expired); };
  }, [lock]);
  useEffect(() => {
    if (!role || !expiresAt) return;
    const timer = setTimeout(() => lock("登入已過期，請重新輸入密碼。"), Math.max(0, expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [role, expiresAt, lock]);
  const logout = useCallback(async () => {
    await postAccessLogout();
    lock("");
  }, [lock]);
  async function login(event: FormEvent) {
    event.preventDefault(); if (busy || !password) return;
    const candidate = password; setPassword(""); setBusy(true); setError("");
    try {
      await postAccessLogin({ password: candidate });
      const session = await getAccessSession();
      if (!session) throw new Error("瀏覽器未保存登入狀態，請重新開啟網站後再試。");
      setRole(session.role);
      setExpiresAt(Date.parse(session.expiresAt));
    } catch (error) { setError(error instanceof Error ? error.message : "登入失敗，請重試。"); }
    finally { setBusy(false); }
  }
  if (role) return <ShippingSessionContext.Provider value={{ logout, role }}>{children}</ShippingSessionContext.Provider>;
  return <main className={`${styles.screen} ${className ?? ""}`}><Helmet><title>登入｜出貨進度總覽</title><html lang="zh-Hant"/></Helmet><section className={styles.card} aria-labelledby="shipping-lock-title"><img className={styles.logo} src={BrandConfig.logoFull} alt={BrandConfig.fullName} width={560} height={417}/><p className={styles.eyebrow}>SHIPPING OVERVIEW</p><h1 id="shipping-lock-title">出貨進度總覽</h1><p className={styles.description}>輸入密碼登入。不同密碼可使用的功能不同。</p>{checking ? <p className={styles.checking} role="status"><Loader2 size={16}/>確認登入狀態中…</p> : <form onSubmit={login}><label htmlFor="shipping-access-key">密碼</label><Input id="shipping-access-key" type="password" value={password} onChange={event => setPassword(event.target.value)} placeholder="請輸入密碼" autoComplete="current-password" spellCheck={false} maxLength={512} required disabled={busy}/>{error && <p role="alert" className={styles.error}>{error}</p>}<Button type="submit" disabled={busy || !password} className={styles.submit}>{busy ? <><Loader2 size={16}/>驗證中…</> : "登入"}</Button></form>}<p className={styles.note}>唯讀查詢，不會修改倉庫資料</p></section></main>;
}
