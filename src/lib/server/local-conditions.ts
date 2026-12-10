import { createServerFn } from "@tanstack/react-start";
import { forecastDay, IMD_PURI_URL, type ForecastDay, type LocalBulletin } from "@/lib/ask-model";
import { parsePuriBulletin } from "@/lib/puri-bulletin";
import { getSupabaseAdmin } from "@/lib/supabase/server";

const TTL_OK_MS = 30 * 60_000;
const TTL_FAIL_MS = 2 * 60_000;
const LAST_GOOD_MS = 6 * 60 * 60_000;

type Slot = { at: number; bulletin: LocalBulletin; ttl: number; fetchedAt: number };
const g = globalThis as typeof globalThis & { __twPuriBulletin?: Slot };

function memory(): Slot | undefined {
  return g.__twPuriBulletin;
}

function remember(bulletin: LocalBulletin, now: number, ttl: number, fetchedAt: number) {
  g.__twPuriBulletin = { at: now, bulletin, ttl, fetchedAt };
}

async function loadBulletin(): Promise<LocalBulletin> {
  let url = IMD_PURI_URL;
  try {
    for (let hop = 0; hop < 3; hop++) {
      const response = await fetch(url, {
        redirect: "manual",
        signal: AbortSignal.timeout(8000),
        headers: { accept: "text/html", "user-agent": "TripWeave" },
      });
      if (response.status >= 300 && response.status < 400) {
        const next = response.headers.get("location");
        if (!next) {
          console.error("[puri-weather] redirect", response.status);
          return { ok: false };
        }
        url = new URL(next, url).toString();
        continue;
      }
      if (response.status !== 200) {
        console.error("[puri-weather] status", response.status);
        return { ok: false };
      }
      const bulletin = parsePuriBulletin(await response.text());
      if (!bulletin.ok) console.error("[puri-weather] parse");
      return bulletin;
    }
    console.error("[puri-weather] redirects");
    return { ok: false };
  } catch (err) {
    console.error("[puri-weather]", err instanceof Error ? err.name : "failed");
    return { ok: false };
  }
}

function forecastOnly(bulletin: LocalBulletin): LocalBulletin {
  if (!bulletin.ok) return { ok: false };
  return {
    ok: true,
    observed: bulletin.observed,
    today: bulletin.today,
    warning: bulletin.warning,
    dated: bulletin.dated,
    days: bulletin.days,
  };
}

async function readShared(now: number): Promise<{ bulletin: LocalBulletin; fetchedAt: number } | null> {
  try {
    const sb = getSupabaseAdmin();
    if (!sb) return null;
    const { data, error } = await sb.from("puri_bulletin").select("payload, updated_at").eq("id", "puri").maybeSingle();
    if (error || !data?.payload) return null;
    const fetchedAt = new Date(String(data.updated_at)).getTime();
    if (!Number.isFinite(fetchedAt) || now - fetchedAt > LAST_GOOD_MS || now < fetchedAt) return null;
    const payload = data.payload as LocalBulletin;
    if (!payload || payload.ok !== true || !payload.days?.length) return null;
    return { bulletin: forecastOnly(payload), fetchedAt };
  } catch {
    return null;
  }
}

async function persistBulletin(bulletin: LocalBulletin): Promise<void> {
  if (!bulletin.ok) return;
  try {
    const sb = getSupabaseAdmin();
    if (!sb) return;
    const { error } = await sb.from("puri_bulletin").upsert({
      id: "puri",
      payload: forecastOnly(bulletin),
      updated_at: new Date().toISOString(),
    });
    if (error) console.error("[puri-weather] store");
  } catch (err) {
    console.error("[puri-weather] store", err instanceof Error ? err.name : "failed");
  }
}

/** One Puri forecast. A fresh read lasts 30 minutes. A failure is retried after 2 minutes, and a bulletin under 6 hours old can fill the gap. */
export async function puriBulletin(now = Date.now()): Promise<LocalBulletin> {
  const slot = memory();
  if (slot && now - slot.at >= 0 && now - slot.at < slot.ttl) return slot.bulletin;

  const shared = await readShared(now);
  if (shared && now - shared.fetchedAt < TTL_OK_MS) {
    remember(shared.bulletin, now, TTL_OK_MS - (now - shared.fetchedAt), shared.fetchedAt);
    return shared.bulletin;
  }

  const fresh = await loadBulletin();
  if (fresh.ok) {
    remember(fresh, now, TTL_OK_MS, now);
    void persistBulletin(fresh);
    return fresh;
  }

  const last = slot?.bulletin.ok ? { bulletin: slot.bulletin, fetchedAt: slot.fetchedAt } : shared;
  if (last?.bulletin.ok && now - last.fetchedAt < LAST_GOOD_MS && now >= last.fetchedAt) {
    remember(last.bulletin, now, TTL_FAIL_MS, last.fetchedAt);
    return last.bulletin;
  }
  remember({ ok: false }, now, TTL_FAIL_MS, now);
  return { ok: false };
}

export type WeatherPill = { ok: false } | { ok: true; day: ForecastDay; dated: string };

export const loadPuriWeather = createServerFn({ method: "GET" }).handler(async (): Promise<WeatherPill> => {
  const { allowRequest } = await import("@/lib/server/rate-limit");
  if (!allowRequest("puri-weather", 60, 10 * 60_000)) return { ok: false };
  const bulletin = await puriBulletin();
  if (!bulletin.ok) return { ok: false };
  const day = forecastDay(bulletin, "today");
  if (!day) return { ok: false };
  return { ok: true, day, dated: bulletin.dated ?? day.label };
});
