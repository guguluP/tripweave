import { getRequest } from "@tanstack/react-start/server";

const buckets = new Map<string, { n: number; reset: number }>();

function clientKey(name: string): string {
  let ip = "local";
  try {
    const forwarded = getRequest().headers.get("x-forwarded-for");
    ip = forwarded?.split(",")[0]?.trim() || "local";
  } catch {
    ip = "local";
  }
  return `${name}:${ip}`;
}

/** Per-IP window. A miss returns false so public catalog reads cannot be scraped in a loop. */
export function allowRequest(name: string, limit: number, windowMs: number): boolean {
  const key = clientKey(name);
  const now = Date.now();
  const row = buckets.get(key);
  if (!row || row.reset < now) {
    buckets.set(key, { n: 1, reset: now + windowMs });
    return true;
  }
  row.n += 1;
  return row.n <= limit;
}

/** True once `limit` tries have already been counted in the open window. Does not add a try. */
export function requestCoolingDown(name: string, limit: number): boolean {
  const row = buckets.get(clientKey(name));
  if (!row || row.reset < Date.now()) return false;
  return row.n >= limit;
}
