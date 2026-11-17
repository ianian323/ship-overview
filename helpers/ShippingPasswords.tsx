// Server-only. User/manager passwords are stored as salted scrypt hashes; plaintext is never stored or logged.
import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { db } from "./db";
import { AccessRoles } from "./AccessRoles";

const LOCK_WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES_PER_CLIENT = 5;
const MAX_FAILURES_GLOBAL = 50;

function scrypt(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => scryptCallback(password, salt, 32, { N: 16384, r: 8, p: 1 }, (error, key) => error ? reject(error) : resolve(key)));
}
async function hashWith(password: string, saltBase64: string) {
  return (await scrypt(password, Buffer.from(saltBase64, "base64"))).toString("base64");
}
function sameHash(a: string, b: string) {
  const left = Buffer.from(a, "base64"); const right = Buffer.from(b, "base64");
  return left.length === right.length && timingSafeEqual(left, right);
}

/** Returns the role whose password matches, or null. Checks every stored role so timing does not reveal which exists. */
async function verify(candidate: string): Promise<{ role: AccessRoles.ManagedRole; version: number } | null> {
  if (!AccessRoles.passwordPattern.test(candidate)) return null;
  const rows = await db.selectFrom("accessPasswords").select(["role", "passwordHash", "salt", "version"]).execute();
  let match: { role: AccessRoles.ManagedRole; version: number } | null = null;
  for (const row of rows) {
    if (sameHash(await hashWith(candidate, row.salt), row.passwordHash) && !match) match = { role: row.role, version: row.version };
  }
  return match;
}

async function version(role: AccessRoles.ManagedRole): Promise<number | null> {
  const row = await db.selectFrom("accessPasswords").select("version").where("role", "=", role).executeTakeFirst();
  return row?.version ?? null;
}

class PasswordRuleError extends Error {}

async function set(role: AccessRoles.ManagedRole, password: string): Promise<void> {
  if (!AccessRoles.passwordPattern.test(password)) throw new PasswordRuleError("密碼須為 4–8 位數字。");
  const other: AccessRoles.ManagedRole = role === "user" ? "manager" : "user";
  const otherRow = await db.selectFrom("accessPasswords").select(["passwordHash", "salt"]).where("role", "=", other).executeTakeFirst();
  if (otherRow && sameHash(await hashWith(password, otherRow.salt), otherRow.passwordHash)) throw new PasswordRuleError(`不可與${AccessRoles.labels[other]}密碼相同。`);
  const salt = randomBytes(16).toString("base64");
  const passwordHash = await hashWith(password, salt);
  await db.insertInto("accessPasswords").values({ role, passwordHash, salt, version: 1, updatedAt: new Date() })
    .onConflict(conflict => conflict.column("role").doUpdateSet(eb => ({ passwordHash, salt, version: eb("accessPasswords.version", "+", 1), updatedAt: new Date() })))
    .execute();
}

async function status() {
  const rows = await db.selectFrom("accessPasswords").select(["role", "updatedAt"]).execute();
  const find = (role: AccessRoles.ManagedRole) => rows.find(row => row.role === role);
  return {
    user: { configured: !!find("user"), updatedAt: find("user")?.updatedAt.toISOString() ?? null },
    manager: { configured: !!find("manager"), updatedAt: find("manager")?.updatedAt.toISOString() ?? null },
  };
}

/** A hashed per-source key for login throttling. The raw address is never stored. */
function clientKey(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const source = forwarded || request.headers.get("x-real-ip") || "unknown";
  return createHash("sha256").update("shipping-login:" + source.slice(0, 128), "utf8").digest("hex");
}

async function isLocked(key: string, now = Date.now()): Promise<boolean> {
  const since = new Date(now - LOCK_WINDOW_MS);
  const counts = await db.selectFrom("loginFailures")
    .select(eb => [eb.fn.countAll<string>().as("total"), eb.fn.count<string>(eb.case().when("clientKey", "=", key).then(1).end()).as("client")])
    .where("attemptedAt", ">=", since).executeTakeFirst();
  return Number(counts?.client ?? 0) >= MAX_FAILURES_PER_CLIENT || Number(counts?.total ?? 0) >= MAX_FAILURES_GLOBAL;
}

async function recordFailure(key: string): Promise<void> {
  await db.insertInto("loginFailures").values({ clientKey: key }).execute();
  await db.deleteFrom("loginFailures").where("attemptedAt", "<", new Date(Date.now() - 24 * 60 * 60 * 1000)).execute();
}

async function clearFailures(key: string): Promise<void> {
  await db.deleteFrom("loginFailures").where("clientKey", "=", key).execute();
}

// Not frozen so specs can stub the database-backed calls.
export const ShippingPasswords = { verify, version, set, status, clientKey, isLocked, recordFailure, clearFailures, PasswordRuleError };
