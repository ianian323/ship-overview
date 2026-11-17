import { useState, type FormEvent } from "react";
import { CheckCircle2, KeyRound, ShieldCheck } from "lucide-react";
import { Input } from "./Input";
import { Button } from "./Button";
import { Skeleton } from "./Skeleton";
import { WmsQueries } from "../helpers/WmsQueries";
import { WmsResultView } from "../helpers/WmsResultView";
import { AccessRoles } from "../helpers/AccessRoles";
import styles from "./AccessSettings.module.css";

const scopes: Record<AccessRoles.ManagedRole, string> = { user: "可使用：快速查詢、直播場次、出貨進度、庫存瀏覽與單品查詢", manager: "以上功能，加上營運數據、庫存更新與 Excel 匯出" };

function PasswordCard({ role, configured, updatedAt, loading }: { role: AccessRoles.ManagedRole; configured?: boolean; updatedAt?: string | null; loading: boolean }) {
  const save = WmsQueries.useSetPassword();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  async function submit(event: FormEvent) {
    event.preventDefault(); setMessage(null);
    if (!AccessRoles.passwordPattern.test(password)) return setMessage({ tone: "error", text: "密碼須為 4–8 位數字。" });
    if (password !== confirm) return setMessage({ tone: "error", text: "兩次輸入的密碼不一致。" });
    try {
      await save.mutateAsync({ role, password });
      setPassword(""); setConfirm("");
      setMessage({ tone: "ok", text: `${AccessRoles.labels[role]}密碼已更新。用舊密碼登入中的人會被登出。` });
    } catch (error) { setMessage({ tone: "error", text: error instanceof Error ? error.message : "密碼未能儲存。" }); }
  }
  const digits = (value: string) => value.replace(/\D/g, "").slice(0, 8);
  return <section className={styles.card} aria-labelledby={`pw-${role}`}>
    <header>
      <span className={styles.icon}><KeyRound size={18}/></span>
      <div><h2 id={`pw-${role}`}>{AccessRoles.labels[role]}密碼</h2><p>{scopes[role]}</p></div>
      {loading ? <Skeleton style={{ width: 60, height: 20 }}/> : <span className={styles.state} data-set={!!configured}>{configured ? "已設定" : "尚未設定"}</span>}
    </header>
    {configured && updatedAt && <small className={styles.updated}>最後變更：{WmsResultView.time(updatedAt)}</small>}
    {!loading && !configured && <p className={styles.unset}>尚未設定前，無法用{AccessRoles.labels[role]}身分登入。</p>}
    <form onSubmit={submit} className={styles.form}>
      <label><span>{configured ? "新密碼" : "設定密碼"}</span><Input type="password" inputMode="numeric" autoComplete="new-password" value={password} onChange={e => setPassword(digits(e.target.value))} placeholder="4–8 位數字" maxLength={8} disabled={save.isPending}/></label>
      <label><span>再輸入一次</span><Input type="password" inputMode="numeric" autoComplete="new-password" value={confirm} onChange={e => setConfirm(digits(e.target.value))} placeholder="再輸入一次" maxLength={8} disabled={save.isPending}/></label>
      <Button type="submit" disabled={save.isPending || !password || !confirm}>{save.isPending ? "儲存中…" : configured ? "變更密碼" : "設定密碼"}</Button>
    </form>
    {message && <p role={message.tone === "error" ? "alert" : "status"} className={styles.message} data-tone={message.tone}>{message.tone === "ok" && <CheckCircle2 size={15}/>}{message.text}</p>}
  </section>;
}

export function AccessSettings({ className }: { className?: string }) {
  const status = WmsQueries.usePasswordStatus();
  return <div className={`${styles.wrap} ${className ?? ""}`}>
    {status.isError && <p role="alert" className={styles.message} data-tone="error">{status.error instanceof Error ? status.error.message : "無法讀取密碼設定。"}</p>}
    <div className={styles.cards}>
      <PasswordCard role="user" loading={status.isFetching && !status.data} configured={status.data?.user.configured} updatedAt={status.data?.user.updatedAt}/>
      <PasswordCard role="manager" loading={status.isFetching && !status.data} configured={status.data?.manager.configured} updatedAt={status.data?.manager.updatedAt}/>
    </div>
    <section className={styles.adminNote}>
      <ShieldCheck size={18}/>
      <div><strong>管理員密碼</strong><p>管理員使用原本的登入 KEY，可看到全部功能並修改上面兩組密碼。這把 KEY 存在 Floot 的安全設定裡，網站內無法查看或修改；要更換請到 Floot 專案的安全設定變更。</p></div>
    </section>
    <ul className={styles.rules}>
      <li>使用者、主管密碼須為 4–8 位數字，兩組不可相同，也不可與管理員密碼相同。</li>
      <li>密碼只以加密方式保存，任何人（包括管理員）都無法查看原本的密碼，只能重新設定。</li>
      <li>同一來源連續輸錯 5 次會暫停登入 15 分鐘。</li>
    </ul>
  </div>;
}
