/**
 * TripWeave allotment.
 * Default room counts are a catalog estimate from the room name.
 * Desk can override units per room type per night and close dates (stop-sell).
 * A night is taken when a held / paid / desk_confirmed / checked_in booking covers it.
 * Festival and weekend prices are the published tariff (Rath Yatra, Diwali,
 * year-end, high season), not a demand simulation.
 * Published festival windows run through 25 Jun 2027. Later dates say so.
 */
export const ALLOTMENT_LABEL = "TripWeave allotment";
/** Last night covered by the hardcoded festival list. */
export const FESTIVAL_CALENDAR_END = "2027-06-25";
import { overlayFor } from "./catalog-store.ts";
import { clampNights, formatMoney, getPackage, getRoom, stayTotal, type StayPackage } from "./packages.ts";
import { isDateStopSell, unitsOverride } from "./allotment-store.ts";
import { consumesInventory } from "./booking-status.ts";

export type OccupancyHold = {
  /** Booking id, confirmation code, or Razorpay order id. Two guests on the same dates stay two holds. */
  holdId?: string;
  packageId: string;
  roomId: string;
  checkIn: string;
  nights: number;
  status: string;
  /** Checkout holds expire so an abandoned Razorpay modal does not block the room. */
  expiresAt?: string;
};

export type NightQuote = {
  date: string;
  rate: number;
  label: string;
  remaining: number;
  /** False when no desk allotment or partner unit overlay exists for this night. */
  released: boolean;
};

export type StayQuote = {
  packageId: string;
  roomId: string;
  checkIn: string;
  nights: number;
  occupancy: number;
  /** Tightest published key count. Zero when a night has no allotment. */
  units: number;
  nightsQuoted: NightQuote[];
  extras: number;
  perPerson: number;
  remaining: number;
  /** Every night has a published key count and at least one key is free. */
  available: boolean;
  /** Every night has a published key count or a stop-sell. */
  released: boolean;
  /** The occupancy read failed, so leftover must not be shown. */
  unknown: boolean;
  soldOutNights: string[];
};

export const FESTIVAL = [
  ["2026-06-26", "2026-07-06"], // Rath Yatra 2026
  ["2026-10-19", "2026-10-22"], // Diwali week
  ["2026-12-28", "2027-01-02"],
  ["2027-06-15", "2027-06-25"],
];

function isoDate(d: Date) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function addDays(iso: string, days: number) {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + days);
  return isoDate(d);
}

export function eachNight(checkIn: string, nights: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < nights; i++) out.push(addDays(checkIn, i));
  return out;
}

/** Calendar day in India. Vercel runs in UTC; check-in "today" follows Puri. */
export function todayIso(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** A saved check-in before today is not a date the guest can book. */
export function checkInOnOrAfterToday(iso: string | undefined, now = new Date()): string {
  const today = todayIso(now);
  if (iso && /^\d{4}-\d{2}-\d{2}$/.test(iso) && iso >= today) return iso;
  return today;
}

/** Next June Rath Yatra window. After the last listed window, that last window stays. */
export function nextRathWindow(now = new Date()): { start: string; end: string } {
  const today = todayIso(now);
  const windows = FESTIVAL.filter(([start]) => start.slice(5, 7) === "06");
  const upcoming = windows.find(([, end]) => end >= today) ?? windows[windows.length - 1]!;
  return { start: upcoming[0], end: upcoming[1] };
}

function inRange(iso: string, start: string, end: string) {
  return iso >= start && iso <= end;
}

function seasonCore(iso: string): { multiplier: number; label: string; kind: "base" | "high" | "weekend" | "festival" } {
  for (const [start, end] of FESTIVAL) {
    if (inRange(iso, start, end)) return { multiplier: 1.45, label: "Festival", kind: "festival" };
  }
  const d = new Date(`${iso}T12:00:00`);
  const month = d.getMonth() + 1;
  const dow = d.getDay();
  const high = month >= 10 || month <= 2;
  if (dow === 5 || dow === 6) {
    return {
      multiplier: high ? 1.28 : 1.12,
      label: high ? "High season weekend" : "Weekend",
      kind: "weekend",
    };
  }
  if (high) return { multiplier: 1.18, label: "High season", kind: "high" };
  return { multiplier: 1, label: "Standard", kind: "base" };
}

export function seasonFor(iso: string): { multiplier: number; label: string; kind: "base" | "high" | "weekend" | "festival" } {
  const season = seasonCore(iso);
  if (iso > FESTIVAL_CALENDAR_END && season.kind !== "festival") {
    return { ...season, label: `${season.label} · festival calendar ends Jun 2027` };
  }
  return season;
}

/**
 * Keys TripWeave may sell. A partner override wins. Otherwise suites are 2,
 * premium rooms 3 or 5, value rooms 6, and the rest 4.
 */
export function roomUnits(pkg: StayPackage, roomId: string): number {
  const edited = overlayFor(pkg.id)?.extras?.find((extra) => extra.optionId === `units:${roomId}`);
  if (edited && edited.delta >= 1) return edited.delta;
  const room = getRoom(pkg, roomId);
  const suite = /suite|villa|cottage/i.test(room.name);
  if (suite) return 2;
  if (room.occupancy >= 5) return 2;
  if (pkg.budget === "premium") return room.occupancy >= 4 ? 3 : 5;
  if (pkg.budget === "value") return 6;
  return 4;
}

/**
 * Keys the hotel has actually published for one night.
 * Desk allotment wins. A partner overlay `units:{roomId}` also counts.
 * The catalog guess from roomUnits is not stock.
 */
export function publishedNightUnits(pkg: StayPackage, roomId: string, night: string): number | null {
  const override = unitsOverride(pkg.id, roomId, night);
  if (override !== null) return override;
  const edited = overlayFor(pkg.id)?.extras?.find((extra) => extra.optionId === `units:${roomId}`);
  if (edited && edited.delta >= 1) return edited.delta;
  return null;
}

/** Per-night units: published allotment, otherwise the catalog estimate. Selling uses publishedNightUnits. */
export function unitsForNight(pkg: StayPackage, roomId: string, night: string): number {
  const published = publishedNightUnits(pkg, roomId, night);
  if (published !== null) return published;
  return roomUnits(pkg, roomId);
}

export function nightIsStopSell(packageId: string, roomId: string, night: string): boolean {
  return isDateStopSell(packageId, roomId, night);
}

const g = globalThis as typeof globalThis & { __twHolds__?: OccupancyHold[] };
if (!g.__twHolds__) g.__twHolds__ = [];

export function listHolds(): OccupancyHold[] {
  return g.__twHolds__ ?? [];
}

export function recordHold(hold: OccupancyHold) {
  const next = (g.__twHolds__ ?? []).filter((h) => {
    if (hold.holdId && h.holdId === hold.holdId) return false;
    return true;
  });
  g.__twHolds__ = [hold, ...next];
}

/** Check leftover keys and record a hold with no await between the two, so one isolate cannot double-sell the last key. */
export function tryReserveHold(hold: OccupancyHold): boolean {
  const quote = quoteStay({
    packageId: hold.packageId,
    roomId: hold.roomId,
    checkIn: hold.checkIn,
    nights: hold.nights,
  });
  if (!quote?.available) return false;
  recordHold(hold);
  return true;
}

/** Replace in-memory holds with the paid rows stored in Supabase. */
export function replacePaidHolds(holds: OccupancyHold[]) {
  g.__twHolds__ = holds.filter((h) => consumesInventory(h.status));
}

export function releaseHold(packageId: string, roomId: string, checkIn: string, nights: number, holdId?: string) {
  g.__twHolds__ = (g.__twHolds__ ?? []).map((h) => {
    if (holdId) return h.holdId === holdId ? { ...h, status: "cancelled" } : h;
    return h.packageId === packageId && h.roomId === roomId && h.checkIn === checkIn && h.nights === nights
      ? { ...h, status: "cancelled" }
      : h;
  });
}

export function releaseHoldById(holdId: string) {
  g.__twHolds__ = (g.__twHolds__ ?? []).map((h) =>
    h.holdId === holdId ? { ...h, status: "cancelled" } : h,
  );
}

function holdIsLive(hold: OccupancyHold, now = Date.now()) {
  if (!consumesInventory(hold.status)) return false;
  if (hold.expiresAt && Date.parse(hold.expiresAt) <= now) return false;
  return true;
}

function nightsOverlap(hold: OccupancyHold, date: string) {
  if (!holdIsLive(hold)) return false;
  const holdNights = eachNight(hold.checkIn, hold.nights);
  return holdNights.includes(date);
}

const OWN_HOLDS_KEY = "tripweave-own-holds";
let ownHoldIds: Set<string> | null = null;

function browserOwnHolds(): Set<string> {
  if (typeof window === "undefined") return new Set();
  if (ownHoldIds) return ownHoldIds;
  try {
    const raw = window.sessionStorage.getItem(OWN_HOLDS_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    ownHoldIds = new Set(Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : []);
  } catch {
    ownHoldIds = new Set();
  }
  return ownHoldIds;
}

/**
 * Browser only: remember a soft hold this guest placed, so their own hold does not
 * make the room look sold out to them on Travellers / Checkout. Servers never read this;
 * they pass `ignoreHoldIds` explicitly per user.
 */
export function rememberOwnHold(holdId: string) {
  if (typeof window === "undefined" || !holdId) return;
  const set = browserOwnHolds();
  set.add(holdId);
  try {
    window.sessionStorage.setItem(OWN_HOLDS_KEY, JSON.stringify([...set].slice(-20)));
  } catch {
    /* ignore */
  }
}

/** Stays and live holds already on this room for this night. Not capped by the published count. */
export function bookedOnNight(
  packageId: string,
  roomId: string,
  date: string,
  extraHolds: OccupancyHold[] = [],
  ignoreHoldIds: readonly string[] = [],
): number {
  const seen = new Set<string>();
  const ignore = new Set<string>([...ignoreHoldIds, ...browserOwnHolds()]);
  let held = 0;
  for (const [index, h] of [...listHolds(), ...extraHolds].entries()) {
    if (h.packageId !== packageId || h.roomId !== roomId || !nightsOverlap(h, date)) continue;
    if (h.holdId && ignore.has(h.holdId)) continue;
    const key = h.holdId ?? `row:${index}:${h.checkIn}:${h.nights}`;
    if (seen.has(key)) continue;
    seen.add(key);
    held += 1;
  }
  return held;
}

export function takenOnNight(
  packageId: string,
  roomId: string,
  date: string,
  extraHolds: OccupancyHold[] = [],
  ignoreHoldIds: readonly string[] = [],
): number {
  const pkg = getPackage(packageId);
  if (!pkg) return 0;
  return Math.min(unitsForNight(pkg, roomId, date), bookedOnNight(packageId, roomId, date, extraHolds, ignoreHoldIds));
}

export function quoteStay(input: {
  packageId: string;
  roomId?: string | null;
  checkIn: string;
  nights: number;
  swaps?: Record<string, string>;
  extraHolds?: OccupancyHold[];
  /** This guest's own checkout holds. They must not count against the guest holding them. */
  ignoreHoldIds?: readonly string[];
  /** False after a failed occupancy read. Prices still calculate; leftover does not. */
  inventoryKnown?: boolean;
}): StayQuote | null {
  const pkg = getPackage(input.packageId);
  if (!pkg) return null;
  const room = getRoom(pkg, input.roomId);
  const nights = clampNights(pkg, input.nights);
  const dates = eachNight(input.checkIn, nights);
  const known = input.inventoryKnown !== false;
  const nightsQuoted: NightQuote[] = dates.map((date) => {
    const season = seasonFor(date);
    const rate = Math.round((pkg.pricePerNight + room.deltaPerNight) * season.multiplier);
    if (!known) return { date, rate, label: season.label, remaining: 0, released: false };
    if (nightIsStopSell(pkg.id, room.id, date)) {
      return { date, rate, label: `${season.label} · stop-sell`, remaining: 0, released: true };
    }
    const published = publishedNightUnits(pkg, room.id, date);
    const nightUnits = published ?? roomUnits(pkg, room.id);
    const remaining = Math.max(0, nightUnits - takenOnNight(pkg.id, room.id, date, input.extraHolds, input.ignoreHoldIds));
    return { date, rate, label: season.label, remaining, released: true };
  });
  const published = dates.map((date) => publishedNightUnits(pkg, room.id, date) ?? roomUnits(pkg, room.id));
  const units = published.length ? Math.min(...published) : 0;
  const extras = stayTotal(pkg, nights, room.id, input.swaps ?? {}) - (pkg.pricePerNight + room.deltaPerNight) * nights;
  const roomSum = nightsQuoted.reduce((s, n) => s + n.rate, 0);
  const releasedNights = nightsQuoted.filter((n) => n.released);
  const remaining = releasedNights.length ? Math.min(...releasedNights.map((n) => n.remaining)) : 0;
  const soldOutNights = releasedNights.filter((n) => n.remaining <= 0).map((n) => n.date);
  const released = known && nightsQuoted.length > 0 && nightsQuoted.every((n) => n.released);
  return {
    packageId: pkg.id,
    roomId: room.id,
    checkIn: input.checkIn,
    nights,
    occupancy: room.occupancy,
    units,
    nightsQuoted,
    extras,
    /** Room total for these nights, including each selected add-on once. */
    perPerson: roomSum + extras,
    remaining,
    available: released && soldOutNights.length === 0 && remaining > 0,
    released,
    unknown: !known,
    soldOutNights,
  };
}

/**
 * Summary line for the "Dates and leftover rooms" card. While the occupancy read is still in
 * flight (`checking`) the quote is marked unknown too, so say we are checking instead of
 * reporting a failure.
 */
export function stayQuoteLine(quote: StayQuote, checking = false): string {
  if (quote.unknown) return checking ? "Checking rooms for these dates…" : "Couldn't check rooms for these dates.";
  if (quote.available) {
    return `${ALLOTMENT_LABEL}: ${quote.remaining} of ${quote.units} ${quote.occupancy}-guest rooms left for these nights.`;
  }
  if (quote.released) return `${ALLOTMENT_LABEL}: sold out on at least one of these nights. Change the date or room.`;
  return "On request. The hotel has not released a key count for these nights.";
}

/** Right-hand cell for one night. An unknown quote must not claim "On request" or a count. */
export function nightQuoteLabel(night: NightQuote, unknown: boolean, checking = false): string {
  if (unknown) return checking ? `${formatMoney(night.rate)} · checking` : formatMoney(night.rate);
  if (!night.released) return "On request";
  if (night.remaining <= 0) return "Sold out";
  return `${formatMoney(night.rate)} · ${night.remaining} left`;
}

export type RoomLeftover = {
  remaining: number;
  available: boolean;
  occupancy: number;
  released: boolean;
  soldOut: boolean;
};

export function leftoverForRooms(
  packageId: string,
  checkIn: string,
  nights: number,
  extraHolds: OccupancyHold[] = [],
  inventoryKnown = true,
): Record<string, RoomLeftover> {
  const pkg = getPackage(packageId);
  const out: Record<string, RoomLeftover> = {};
  if (!pkg) return out;
  for (const room of pkg.rooms) {
    const q = quoteStay({
      packageId,
      roomId: room.id,
      checkIn,
      nights,
      extraHolds,
      inventoryKnown,
    });
    const released = q?.released ?? false;
    const available = q?.available ?? false;
    out[room.id] = {
      remaining: q?.remaining ?? 0,
      available,
      occupancy: room.occupancy,
      released,
      soldOut: released && !available,
    };
  }
  return out;
}

export function travelersFitRoom(occupancy: number, travelers: number) {
  return travelers >= 1 && travelers <= occupancy;
}
