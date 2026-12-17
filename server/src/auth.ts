import { randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual, createHmac } from "node:crypto";
import { promisify } from "node:util";
import type { Request, Response, NextFunction } from "express";
import { db } from "./database";

const scrypt = promisify(scryptCallback);
const secret = process.env.JWT_SECRET || "";
if (process.env.NODE_ENV === "production" && secret.length < 32) {
  throw new Error("JWT_SECRET must be configured with at least 32 characters in production.");
}
if (process.env.NODE_ENV !== "production" && !secret) {
  console.warn("JWT_SECRET is not set; using a local-development-only secret.");
}
const signingSecret = secret || "local-development-only-kyron-secret-change-me";

declare global {
  namespace Express { interface Request { coachId?: string; coachEmail?: string; } }
}

function b64url(value: Buffer | string) {
  return Buffer.from(value).toString("base64url");
}
function sign(payload: Record<string, unknown>) {
  const header = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64url(JSON.stringify(payload));
  const data = `${header}.${body}`;
  const signature = createHmac("sha256", signingSecret).update(data).digest("base64url");
  return `${data}.${signature}`;
}
function verify(token: string): { sub: string; exp: number } {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("Invalid token");
  const data = `${parts[0]}.${parts[1]}`;
  const expected = createHmac("sha256", signingSecret).update(data).digest();
  const supplied = Buffer.from(parts[2], "base64url");
  if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) throw new Error("Invalid signature");
  const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  if (typeof payload.sub !== "string" || typeof payload.exp !== "number" || payload.exp <= Math.floor(Date.now() / 1000)) throw new Error("Expired token");
  return payload;
}
export function issueCoachToken(coachId: string) {
  const now = Math.floor(Date.now() / 1000);
  return sign({ sub: coachId, iat: now, exp: now + 60 * 60 * 12 });
}
export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const derived = await scrypt(password, salt, 64) as Buffer;
  return `${salt.toString("hex")}:${derived.toString("hex")}`;
}
export async function verifyPassword(password: string, stored: string) {
  const [saltHex, hashHex] = stored.split(":");
  if (!saltHex || !hashHex) return false;
  const actual = await scrypt(password, Buffer.from(saltHex, "hex"), 64) as Buffer;
  const expected = Buffer.from(hashHex, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
export function requireCoachAuth(req: Request, res: Response, next: NextFunction) {
  try {
    const header = req.headers.authorization || "";
    if (!header.startsWith("Bearer ")) return res.status(401).json({ error: "Coach authentication is required." });
    const payload = verify(header.slice(7));
    const coach = db.prepare("SELECT id, email FROM coaches WHERE id = ? AND status = 'active'").get(payload.sub) as { id: string; email: string } | undefined;
    if (!coach) return res.status(401).json({ error: "Coach account is unavailable. Please sign in again." });
    req.coachId = coach.id;
    req.coachEmail = coach.email;
    return next();
  } catch {
    return res.status(401).json({ error: "Session expired or invalid. Please sign in again." });
  }
}
export function newCoachId() { return randomUUID(); }
export function safeCoachSummary(coach: { id: string; name: string; email: string }) {
  return { id: coach.id, name: coach.name, email: coach.email };
}
