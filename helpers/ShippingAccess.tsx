// Server-only. Keys, passwords and session tokens are never returned in JSON.
// Admin signs in with the SHIPPING_ACCESS_KEY secret; user/manager passwords live (hashed) in the database.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import superjson from "superjson";
import { AccessRoles } from "./AccessRoles";
import { ShippingPasswords } from "./ShippingPasswords";
const COOKIE = "__Host-shipping_session";
const TTL = 8 * 60 * 60;
class AccessError extends Error { constructor(public status: number, message: string) { super(message); } }
type Session = { role: AccessRoles.Role; passwordVersion: number; expiresAt: string };
function key() {
  const value = process.env.SHIPPING_ACCESS_KEY;
  if (!value) throw new AccessError(503, "管理員密鑰尚未完成設定，請完成安全設定。");
  return value;
}
function assertClient(request: Request) {
  // Cross-site HTML forms cannot supply this header. No wildcard credentialed CORS.
  if (request.headers.get("X-Shipping-Client") !== "1") throw new AccessError(403, "請從網站登入後操作。");
}
function digest(value: string) { return createHash("sha256").update(value, "utf8").digest(); }
function sign(payload: string, secret: string) { return createHmac("sha256", secret).update("shipping-session-v2:" + payload).digest("base64url"); }
function cookie(value: string, seconds = TTL) {
  return `${COOKIE}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; Secure; SameSite=None; Partitioned`;
}
function isAdminKey(candidate: string) {
  return candidate.length <= 512 && timingSafeEqual(digest(candidate), digest(key()));
}
/** Issues the session cookie for an already-verified role. */
function issue(role: AccessRoles.Role, passwordVersion: number, now = Date.now()) {
  const secret = key();
  const iat = Math.floor(now / 1000);
  const payload = Buffer.from(JSON.stringify({ v: 2, role, pv: passwordVersion, iat, exp: iat + TTL, nonce: randomBytes(24).toString("base64url") })).toString("base64url");
  return cookie(payload + "." + sign(payload, secret));
}
/** Verifies the signed cookie only (no database). */
function readSession(request: Request, now = Date.now()): Session {
  assertClient(request);
  const secret = key();
  const values = (request.headers.get("cookie") ?? "").split(";").map(value => value.trim()).filter(value => value.startsWith(COOKIE + "="));
  if (values.length !== 1) throw new AccessError(401, "請輸入密碼登入。");
  const token = values[0].slice(COOKIE.length + 1);
  if (token.length > 1024 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) throw new AccessError(401, "登入已失效，請重新輸入密碼。");
  const [payload, signature] = token.split(".");
  const expected = sign(payload, secret);
  if (signature.length !== expected.length || !timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) throw new AccessError(401, "登入已失效，請重新輸入密碼。");
  let data: { v?: unknown; role?: unknown; pv?: unknown; iat?: unknown; exp?: unknown; nonce?: unknown };
  try { data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")); } catch { throw new AccessError(401, "登入已失效，請重新輸入密碼。"); }
  const seconds = Math.floor(now / 1000);
  if (!data || data.v !== 2 || !AccessRoles.isRole(data.role) || typeof data.pv !== "number" || typeof data.iat !== "number" || typeof data.exp !== "number" || typeof data.nonce !== "string" || data.iat > seconds + 30 || data.exp <= seconds || data.exp - data.iat !== TTL) throw new AccessError(401, "登入已過期，請重新輸入密碼。");
  return { role: data.role, passwordVersion: data.pv, expiresAt: new Date(data.exp * 1000).toISOString() };
}
/** Verifies the cookie, that the role's password was not changed since sign-in, and the minimum role. */
async function requireSession(request: Request, minimum: AccessRoles.Role = "user", now = Date.now()): Promise<Session> {
  const session = readSession(request, now);
  if (session.role !== "admin") {
    const current = await ShippingPasswords.version(session.role);
    if (current === null || current !== session.passwordVersion) throw new AccessError(401, "密碼已變更，請重新登入。");
  }
  if (!AccessRoles.allows(session.role, minimum)) throw new AccessError(403, "此登入身分沒有這項功能的權限。");
  return session;
}
function reject(status: number, message: string): never { throw new AccessError(status, message); }
function failure(error: unknown) {
  if (!(error instanceof AccessError)) console.error("shipping access failure", error instanceof Error ? error.message : "unknown");
  return new Response(superjson.stringify({ error: error instanceof AccessError ? error.message : "服務暫時無法使用。" }), { status: error instanceof AccessError ? error.status : 500, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
}
export const ShippingAccess = Object.freeze({ assertClient, isAdminKey, issue, readSession, requireSession, reject, clearCookie: () => cookie("", 0), failure });
