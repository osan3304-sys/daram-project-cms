import type { Context } from "@netlify/functions";
import { HttpError } from "./types.js";

export const VALID_STATUSES = new Set(["planned", "in_progress", "maintenance", "completed"]);
export const VALID_CRED_TYPES = new Set(["ftp_sftp", "db", "web_admin"]);

export function getEnv(name: string): string {
  const g = globalThis as unknown as { Netlify?: { env?: { get(k: string): string | undefined } } };
  const fromNetlify = g.Netlify?.env?.get(name);
  if (typeof fromNetlify === "string") return fromNetlify;
  const fromProcess = typeof process !== "undefined" ? process.env[name] : undefined;
  return typeof fromProcess === "string" ? fromProcess : "";
}

export function isCookieSecure(): boolean {
  // Default true for HTTPS Netlify deployments; explicitly set COOKIE_SECURE=false only in local HTTP dev.
  return getEnv("COOKIE_SECURE").toLowerCase() !== "false";
}

export function buildApiHeaders(extra?: Record<string, string>, setCookies?: string[]): Headers {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "same-origin",
    ...(extra || {})
  });
  if (setCookies) {
    for (const c of setCookies) {
      headers.append("Set-Cookie", c);
    }
  }
  return headers;
}

export function jsonResponse(
  status: number,
  payload: unknown,
  extraHeaders?: Record<string, string>,
  setCookies?: string[]
): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: buildApiHeaders(extraHeaders, setCookies)
  });
}

export async function readJsonBody(req: Request): Promise<Record<string, unknown>> {
  const raw = await req.text();
  if (!raw || !raw.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return {};
  } catch {
    throw new HttpError(400, "잘못된 JSON 요청 형식입니다.", "INVALID_JSON");
  }
}

export function getStr(map: Record<string, unknown>, key: string): string {
  const v = map[key];
  if (v === undefined || v === null) return "";
  return String(v);
}

export function getBool(map: Record<string, unknown>, key: string, defaultVal: boolean): boolean {
  const v = map[key];
  if (v === undefined || v === null) return defaultVal;
  if (typeof v === "boolean") return v;
  const s = String(v).toLowerCase();
  if (s === "true") return true;
  if (s === "false") return false;
  return defaultVal;
}

export function getCookie(req: Request, name: string): string | null {
  const raw = req.headers.get("cookie");
  if (!raw) return null;
  const parts = raw.split(";");
  for (const part of parts) {
    const kv = part.trim();
    const eq = kv.indexOf("=");
    if (eq > 0 && kv.slice(0, eq).trim() === name) {
      return kv.slice(eq + 1).trim();
    }
  }
  return null;
}

export function buildSessionCookie(sessionId: string, maxAgeSeconds: number): string {
  return `daram_sid=${sessionId}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSeconds}${isCookieSecure() ? "; Secure" : ""}`;
}

export function buildClearSessionCookie(): string {
  return `daram_sid=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${isCookieSecure() ? "; Secure" : ""}`;
}

export function getClientIp(req: Request, context?: Context): string {
  if (context?.ip) return context.ip;
  const nf = req.headers.get("x-nf-client-connection-ip");
  if (nf) return nf.trim();
  const xff = req.headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0].trim();
  return "127.0.0.1";
}

export function validateOptionalHttpUrl(url: string, fieldLabel: string): string {
  if (!url) return "";
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new HttpError(400, `${fieldLabel}은(는) http:// 또는 https:// 주소여야 합니다.`, "INVALID_URL");
    }
    return parsed.href;
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(400, `${fieldLabel}은(는) http:// 또는 https:// 주소여야 합니다.`, "INVALID_URL");
  }
}

export function validateOptionalDate(dateStr: string, fieldLabel: string): string {
  if (!dateStr) return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!m) {
    throw new HttpError(400, `${fieldLabel} 형식이 올바르지 않습니다 (YYYY-MM-DD).`, "INVALID_DATE");
  }
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) {
    throw new HttpError(400, `${fieldLabel} 형식이 올바르지 않습니다 (YYYY-MM-DD).`, "INVALID_DATE");
  }
  return dateStr;
}

export function validateOptionalPort(rawPort: unknown): number | null {
  if (rawPort === undefined || rawPort === null) return null;
  const s = String(rawPort).trim();
  if (!s) return null;
  if (!/^\d+$/.test(s)) {
    throw new HttpError(400, "포트 번호는 1~65535 사이여야 합니다.", "INVALID_PORT");
  }
  const port = Number(s);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new HttpError(400, "포트 번호는 1~65535 사이여야 합니다.", "INVALID_PORT");
  }
  return port;
}

export function extractDomainFromUrl(url: string | null | undefined): string {
  if (!url) return "";
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

export function truncate(val: string, maxLen: number): string {
  if (!val || val.length <= maxLen) return val;
  return val.slice(0, maxLen);
}

export function toIsoTimestamp(val: string | Date | null | undefined): string | null {
  if (!val) return null;
  if (val instanceof Date) return Number.isNaN(val.getTime()) ? null : val.toISOString();
  return String(val);
}

export function toIsoDateOnly(val: string | Date | null | undefined): string {
  if (!val) return "";
  if (val instanceof Date) {
    if (Number.isNaN(val.getTime())) return "";
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, "0");
    const d = String(val.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  const s = String(val);
  return s.length >= 10 ? s.slice(0, 10) : s;
}

export const BUSINESS_TIME_ZONE = "Asia/Seoul";

export function getBusinessDateParts(
  now: Date = new Date(),
  timeZone: string = BUSINESS_TIME_ZONE
): { year: number; month: number; day: number } | null {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(now);
  const year = Number(parts.find((p) => p.type === "year")?.value);
  const month = Number(parts.find((p) => p.type === "month")?.value);
  const day = Number(parts.find((p) => p.type === "day")?.value);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  return { year, month, day };
}

export function businessTodayIsoDate(
  now: Date = new Date(),
  timeZone: string = BUSINESS_TIME_ZONE
): string {
  const parts = getBusinessDateParts(now, timeZone);
  if (!parts) return "";
  return `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
}

export function businessTodayMidnightMs(
  now: Date = new Date(),
  timeZone: string = BUSINESS_TIME_ZONE
): number {
  const parts = getBusinessDateParts(now, timeZone);
  if (!parts) return NaN;
  return Date.UTC(parts.year, parts.month - 1, parts.day);
}

export function daysBetweenIsoAndToday(isoDate: string, todayMs: number): number | null {
  if (!isoDate || !Number.isFinite(todayMs)) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) {
    return null;
  }
  return Math.round((dt.getTime() - todayMs) / (24 * 60 * 60 * 1000));
}

export function isUuid(val: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
}
