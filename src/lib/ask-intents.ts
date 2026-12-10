import { seasonFor, quoteStay, travelersFitRoom } from "./inventory.ts";
import { ORIGINS, type ArriveBy, type OriginId } from "./origins.ts";
import {
  DEFAULT_BRIEF,
  RANK_LABELS,
  daysForStay,
  formatMoney,
  getPackage,
  getRoom,
  listPackages,
  matchPackages,
  originFitReason,
  type Brief,
  type StayPackage,
} from "./packages.ts";
import { deskFor } from "./hotel-desk.ts";
import { pickupQuoteFor } from "./travel-plan.ts";
import { getJourney } from "./transport.ts";
import { isVisitQuestion } from "./visit-places.ts";

export type AskBlock =
  | { kind: "includes"; items: string[] }
  | { kind: "days"; rows: { title: string; base: string }[] }
  | { kind: "stays"; rows: { id: string; name: string; reason: string }[] }
  | { kind: "price"; line: string }
  | {
      kind: "weather";
      day: {
        label: string;
        iso: string;
        min: number;
        max: number;
        sky: string;
        warning: string;
        icon: "fog" | "storm" | "rain" | "cloud" | "clear";
      };
    };

export type RoutedAsk = {
  text: string;
  source: "stay" | "official" | "map" | "limit";
  action?: "car" | "voucher" | "email" | "refund" | null;
  block?: AskBlock;
  subjectId?: string | null;
};

export type StayAskContext = {
  packet: { text: string; urls: string[] };
  packageId?: string;
  roomId?: string;
  nights?: number;
  checkIn?: string;
  arriveBy?: ArriveBy;
  swaps?: Record<string, string>;
  brief?: Partial<Brief>;
  subjectId?: string;
  confirmationCode?: string;
};

const NAME_STOP = new Set([
  "hotel",
  "puri",
  "resort",
  "beach",
  "palace",
  "spa",
  "road",
  "grand",
  "marine",
  "the",
  "and",
  "inn",
  "stay",
  "odisha",
]);

const AMENITIES: { key: string; label: string; re: RegExp }[] = [
  { key: "pool", label: "a pool", re: /\bpool\b/ },
  { key: "breakfast", label: "breakfast", re: /\bbreakfast\b/ },
  { key: "wi-fi", label: "Wi-Fi", re: /\bwi-fi\b/ },
  { key: "parking", label: "parking", re: /\bparking\b/ },
  { key: "spa", label: "a spa", re: /\bspa\b/ },
  { key: "air conditioning", label: "air conditioning", re: /\bair conditioning\b/ },
];

const ORIGIN_IDS = new Set(ORIGINS.map((origin) => origin.id));

function authoredAreaDay(pkg: StayPackage): StayPackage["days"][number] | undefined {
  const needle = pkg.area === "chilika" ? /lake|chilika/i : pkg.area === "konark" ? /outing|sun temple|konark/i : null;
  if (!needle) return undefined;
  return pkg.days.find((day) => needle.test(`${day.title} ${day.base}`));
}

/** The lake day at Satapada, or the outing at Konark, for a general nearby question. */
export function nearbyLead(packageId: string | undefined, _nights?: number): string | undefined {
  if (!packageId) return undefined;
  const pkg = getPackage(packageId);
  if (!pkg || (pkg.area !== "chilika" && pkg.area !== "konark")) return undefined;
  return authoredAreaDay(pkg)?.base ?? daysForStay(pkg, pkg.nights)[0]?.base;
}

function clip(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, 1200);
}

function packetLines(packet: { text: string }): string[] {
  return packet.text
    .split("\n")
    .map((raw) => raw.replace(/^- /, "").trim())
    .filter((text) => text && !text.startsWith("Rules checked"));
}

function mentions(question: string): StayPackage[] {
  const tokens = new Set(question.split(/\s+/).filter((token) => token.length >= 4 || token === "taj"));
  const hits: StayPackage[] = [];
  for (const pkg of listPackages()) {
    const nameTokens = pkg.name
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((token) => (token.length >= 4 || token === "taj") && !NAME_STOP.has(token));
    if (nameTokens.some((token) => tokens.has(token))) hits.push(pkg);
  }
  return hits;
}

function stayIntent(question: string): boolean {
  if (AMENITIES.some((row) => row.re.test(question))) return true;
  if (/\b(included|includes|inclusions)\b/.test(question)) return true;
  if (isRoom(question) || isDays(question) || isPrice(question)) return true;
  if (/\b(airport car|airport transfer|getting there|get there|last mile)\b/.test(question)) return true;
  if (/\b(check-?in|check-?out|pets?|smoking|gstin|street address)\b/.test(question)) return true;
  return false;
}

function isRoom(question: string): boolean {
  if (/\b(which|what)\s+(stay|hotel)\b/.test(question) && /\bfits?\b/.test(question)) return false;
  if (/\bhow many (people|guests)\b/.test(question)) return true;
  if (/\b(sleeps?|occupancy|which room)\b/.test(question)) return true;
  if (/\broom\b/.test(question) && /\bfits?\b/.test(question)) return true;
  if (/\b\d+\s+adults?\b/.test(question)) return true;
  if (/\b\d+\s+(kids?|children|child)\b/.test(question)) return true;
  return false;
}

function isDays(question: string): boolean {
  return /\b(what should we do|lake day|outing|what can i add|addons|add ons)\b/.test(question) || /\bday \d+\b/.test(question);
}

function isPrice(question: string): boolean {
  if (/\b(refund|cancel)\b/.test(question)) return false;
  if (/\bwhy\b/.test(question) && /\b(night|rate|price|cost)\b/.test(question)) return true;
  return /\b(rate|price|how much|per night|total)\b/.test(question);
}

function isRank(question: string): boolean {
  if (/\bwhich room\b/.test(question)) return false;
  if (/\b(which|what)\s+(stay|hotel)\b/.test(question) && /\b(fits?|best|recommend)\b/.test(question)) return true;
  if (/\b(best stay|where should (i|we) stay|which stay)\b/.test(question)) return true;
  return false;
}

function partyOf(question: string, brief?: Partial<Brief>): { adults: number; children: number } {
  const adults = question.match(/\b(\d+)\s+adults?\b/);
  const kids = question.match(/\b(\d+)\s+(?:kids?|children|child)\b/);
  return {
    adults: adults ? Number(adults[1]) : brief?.adults ?? 2,
    children: kids ? Number(kids[1]) : brief?.children ?? 0,
  };
}

function asOrigin(value: string | undefined): OriginId {
  return value && ORIGIN_IDS.has(value as OriginId) ? (value as OriginId) : "other";
}

function briefFor(question: string, base?: Partial<Brief>): Brief {
  const brief: Brief = {
    vibe: base?.vibe ?? DEFAULT_BRIEF.vibe,
    budget: base?.budget ?? DEFAULT_BRIEF.budget,
    style: base?.style ?? DEFAULT_BRIEF.style,
    nights: base?.nights ?? DEFAULT_BRIEF.nights,
    flexible: base?.flexible ?? DEFAULT_BRIEF.flexible,
    origin: asOrigin(base?.origin),
    originCity: base?.originCity,
    arriveBy: base?.arriveBy ?? DEFAULT_BRIEF.arriveBy,
    adults: base?.adults ?? DEFAULT_BRIEF.adults,
    children: base?.children ?? DEFAULT_BRIEF.children,
  };
  if (/\btrain\b/.test(question)) brief.arriveBy = "train";
  else if (/\b(fly|flight)\b/.test(question)) brief.arriveBy = "fly";
  else if (/\bbus\b/.test(question)) brief.arriveBy = "bus";
  else if (/\b(road|drive|driving)\b/.test(question)) brief.arriveBy = "road";
  for (const origin of ORIGINS) {
    if (question.includes(origin.id) || question.includes(origin.label.toLowerCase())) {
      brief.origin = origin.id;
      break;
    }
  }
  return brief;
}

function listedInclude(pkg: StayPackage, key: string): string | undefined {
  const needle = key.replace(/-/g, " ");
  return pkg.includes.find((item) => item.toLowerCase().replace(/-/g, " ").includes(needle));
}

function houseAnswer(question: string, pkg: StayPackage): RoutedAsk | null {
  const listing = pkg.listing;
  if (/\bcheck-?in\b/.test(question) || (/\bcheck-?out\b/.test(question) && !/\brefund\b/.test(question))) {
    if (!listing) return { text: "Check-in time is not on file.", source: "stay" };
    return { text: `Check-in is ${listing.checkIn}. Check-out is ${listing.checkOut}.`, source: "stay" };
  }
  if (/\bpets?\b/.test(question)) {
    if (!listing) return { text: "A pet rule is not on file.", source: "stay" };
    const text =
      listing.pets === "yes"
        ? "Pets are allowed."
        : listing.pets === "on-request"
          ? "Pets are allowed on request."
          : "Pets are not allowed.";
    return { text, source: "stay" };
  }
  if (/\bsmoking\b/.test(question)) {
    if (!listing) return { text: "A smoking rule is not on file.", source: "stay" };
    return {
      text: listing.smoking === "designated" ? "Smoking is allowed in a designated area." : "Smoking is not allowed.",
      source: "stay",
    };
  }
  if (/\bgstin\b/.test(question)) {
    const gstin = deskFor(pkg.id).gstin;
    return { text: gstin ? `GSTIN ${gstin}.` : "GSTIN is not published.", source: "stay" };
  }
  if (/\bstreet address\b/.test(question)) {
    if (!listing?.addr1) return { text: "The street address is not on file.", source: "stay" };
    return {
      text: [listing.addr1, listing.city, listing.postalCode, listing.province].filter(Boolean).join(", ") + ".",
      source: "stay",
    };
  }
  return null;
}

/** One desk line from the same stay replies a guest would hear. */
export function savedListingLine(packageId: string): string | null {
  const ctx: StayAskContext = { packet: { text: "", urls: [] }, packageId };
  const included = routeStayQuestion("what is included", ctx);
  const times = routeStayQuestion("check-in time", ctx);
  const text = [included?.text, times?.text].filter(Boolean).join(" ");
  return text || null;
}

function includesAnswer(question: string, pkg: StayPackage): RoutedAsk | null {
  const asked = AMENITIES.filter((row) => row.re.test(question));
  const listAll = /\b(included|includes|inclusions)\b/.test(question);
  if (!listAll && asked.length === 0) return null;
  if (listAll && asked.length === 0) {
    const items = pkg.includes;
    const text = items.length ? `This stay lists ${items.join(", ")}.` : "This stay does not list inclusions.";
    return { text, source: "stay", block: { kind: "includes", items } };
  }
  const sentences = asked.map((row) => {
    const hit = listedInclude(pkg, row.key);
    return hit ? `This stay lists ${hit}.` : `This stay does not list ${row.label}.`;
  });
  return { text: sentences.join(" "), source: "stay", block: { kind: "includes", items: pkg.includes } };
}

function roomAnswer(question: string, pkg: StayPackage, ctx: StayAskContext): RoutedAsk | null {
  if (!isRoom(question)) return null;
  const room = getRoom(pkg, ctx.roomId);
  const party = partyOf(question, ctx.brief);
  const travelers = party.adults + party.children;
  const who = `${party.adults} ${party.adults === 1 ? "adult" : "adults"}${
    party.children ? ` and ${party.children} ${party.children === 1 ? "child" : "children"}` : ""
  }`;
  const askedFit = /\bfits?\b/.test(question) || /\b\d+\s+adults?\b/.test(question) || /\b\d+\s+(kids?|children|child)\b/.test(question);
  const text = !askedFit
    ? `The ${room.name} sleeps ${room.occupancy}.`
    : travelersFitRoom(room.occupancy, travelers)
      ? `The ${room.name} sleeps ${room.occupancy}. ${who} fit.`
      : `The ${room.name} sleeps ${room.occupancy}. ${who} do not fit.`;
  return { text, source: "stay" };
}

function onPlan(swaps: Record<string, string> | undefined, index: number, optId: string): boolean {
  if (!swaps) return false;
  return swaps[String(index)] === optId;
}

function daysAnswer(question: string, pkg: StayPackage, ctx: StayAskContext): RoutedAsk | null {
  if (!isDays(question)) return null;
  const days = daysForStay(pkg, ctx.nights ?? pkg.nights);
  const dayMatch = question.match(/\bday (\d+)\b/);
  const wantsAdd = /\b(what can i add|addons|add ons)\b/.test(question);
  if (wantsAdd && !dayMatch) {
    const bits: string[] = [];
    days.forEach((day, index) => {
      for (const opt of day.options) {
        const selected = onPlan(ctx.swaps, index, opt.id);
        bits.push(`${opt.label} ${formatMoney(opt.delta)}${selected ? " (on the plan)" : ""}`);
      }
    });
    const text = bits.length ? `Add-ons: ${bits.join(". ")}.` : "This stay lists no add-ons.";
    return {
      text,
      source: "stay",
      block: { kind: "days", rows: days.map((day) => ({ title: day.title, base: day.base })) },
    };
  }
  const named = !dayMatch && /\b(lake|outing)\b/.test(question) ? authoredAreaDay(pkg) : undefined;
  const index = dayMatch ? Number(dayMatch[1]) - 1 : 0;
  const day = named ?? days[index];
  if (!day) return { text: "That day is not on this stay.", source: "stay" };
  const options = day.options
    .map((opt) => `${opt.label} ${formatMoney(opt.delta)}${onPlan(ctx.swaps, index, opt.id) ? ", on the plan" : ""}`)
    .join("; ");
  const text = `${day.title}. ${day.base}${options ? ` Options: ${options}.` : ""}`;
  return { text, source: "stay", block: { kind: "days", rows: [{ title: day.title, base: day.base }] } };
}

function priceAnswer(question: string, pkg: StayPackage, ctx: StayAskContext): RoutedAsk | null {
  if (!isPrice(question)) return null;
  const room = getRoom(pkg, ctx.roomId);
  const checkIn = ctx.checkIn && /^\d{4}-\d{2}-\d{2}$/.test(ctx.checkIn) ? ctx.checkIn : undefined;
  if (/\bwhy\b/.test(question)) {
    if (!checkIn) return { text: "Add dates to see why a night costs more.", source: "stay" };
    const label = seasonFor(checkIn).label;
    return { text: `${checkIn} is ${label}.`, source: "stay", block: { kind: "price", line: label } };
  }
  if (!checkIn) {
    const line = `${formatMoney(pkg.pricePerNight + room.deltaPerNight)} a night for the ${room.name}. Add dates for the stay-page total.`;
    return { text: line, source: "stay", block: { kind: "price", line } };
  }
  const quote = quoteStay({
    packageId: pkg.id,
    roomId: room.id,
    checkIn,
    nights: ctx.nights ?? pkg.nights,
    swaps: ctx.swaps,
    inventoryKnown: false,
  });
  if (!quote) return null;
  const labels = [...new Set(quote.nightsQuoted.map((night) => night.label))].join(", ");
  const line = `${formatMoney(quote.perPerson)} for ${quote.nights} ${quote.nights === 1 ? "night" : "nights"} in the ${room.name}. ${labels}.`;
  return { text: line, source: "stay", block: { kind: "price", line } };
}

function journeyAnswer(question: string, pkg: StayPackage, ctx: StayAskContext): RoutedAsk | null {
  const car = /\b(airport car|airport transfer)\b/.test(question);
  const going = /\b(getting there|get there|how do i (get|reach|arrive)|last mile)\b/.test(question);
  if (!car && !going) return null;
  if (car && isVisitQuestion(question) && /\b(far|distance)\b/.test(question)) return null;
  if (car) {
    const matched = packetLines(ctx.packet).filter((line) => /car|ola|airport|cab/i.test(line));
    const available = ctx.arriveBy === "fly" && pickupQuoteFor(pkg.id, "fly").available;
    const text = matched.length ? clip(matched.join(" ")) : "This stay does not list an airport car.";
    return { text, source: "stay", action: available ? "car" : null };
  }
  const origin = asOrigin(ctx.brief?.origin);
  const arriveBy = ctx.arriveBy ?? ctx.brief?.arriveBy ?? "fly";
  const journey = getJourney(pkg.id, origin, arriveBy);
  const text = `${journey.inbound.label}. ${journey.inbound.duration}. ${journey.inbound.why} Last mile: ${journey.lastMile.mode}, ${journey.lastMile.duration}.`;
  return { text: clip(text), source: "stay" };
}

function rankAnswer(question: string, ctx: StayAskContext): RoutedAsk | null {
  if (!isRank(question)) return null;
  const brief = briefFor(question, ctx.brief);
  const ranked = matchPackages(brief);
  if (ranked.length === 0) return null;
  const rows = ranked.map((stay, index) => ({
    id: stay.id,
    name: stay.name,
    reason: originFitReason(stay, brief),
    label: RANK_LABELS[index] ?? "Worth a look",
  }));
  return {
    text: clip(rows.map((row) => `${row.label}: ${row.name}. ${row.reason}`).join(" ")),
    source: "stay",
    block: { kind: "stays", rows: rows.map(({ id, name, reason }) => ({ id, name, reason })) },
  };
}

function compareAnswer(question: string): RoutedAsk | null {
  if (!/\b(or|vs|versus|compare)\b/.test(question)) return null;
  const hits = mentions(question);
  if (hits.length < 2) return null;
  if (hits.length > 2) {
    return { text: `More than one stay matches: ${hits.map((stay) => stay.name).join(", ")}.`, source: "stay" };
  }
  const [left, right] = hits;
  return {
    text: `${left!.name} is in ${left!.neighborhood}, from ${formatMoney(left!.priceFrom)} a night. ${right!.name} is in ${right!.neighborhood}, from ${formatMoney(right!.priceFrom)} a night.`,
    source: "stay",
  };
}

/**
 * Stay, price, rank, and booking-packet answers.
 * A pure visit question returns null so the road reply can run.
 * This module does not import the bulletin formatter.
 */
export function routeStayQuestion(question: string, ctx: StayAskContext): RoutedAsk | null {
  const q = question;
  if (/\b(refund|cancel|cancellation)\b/.test(q)) {
    const matched = packetLines(ctx.packet).filter((line) => /refund|cancel/i.test(line));
    if (matched.length === 0) return { text: "Open your booking to read the refund.", source: "stay", action: "refund" };
    return { text: clip(matched.join(" ")), source: "stay", action: "refund" };
  }
  if (/\b(visa|passport|oci|checklist|arrival papers)\b/.test(q)) {
    const matched = packetLines(ctx.packet).filter((line) => /visa|passport|\boci\b|indianvisaonline|checklist/i.test(line));
    if (matched.length === 0) return { text: "Arrival papers for this trip are not on file.", source: "official", action: "email" };
    return { text: clip(matched.join(" ")), source: "official", action: "email" };
  }

  let subjectId = ctx.subjectId && getPackage(ctx.subjectId) ? ctx.subjectId : undefined;
  if (/\bback to this hotel\b/.test(q)) {
    const page = ctx.packageId ? getPackage(ctx.packageId) : undefined;
    if (!stayIntent(q)) {
      return { text: page ? `You are on ${page.name}.` : "Open a stay.", source: "stay", subjectId: null };
    }
    subjectId = undefined;
  }
  if (/\b(what about|how about)\b/.test(q)) {
    const hits = mentions(q);
    if (hits.length > 1) {
      return { text: `More than one stay matches: ${hits.map((stay) => stay.name).join(", ")}.`, source: "stay" };
    }
    if (hits.length === 1) {
      subjectId = hits[0]!.id;
      if (!stayIntent(q)) return { text: `${hits[0]!.name}.`, source: "stay", subjectId };
    }
  }

  if (
    /\bwhere am i staying\b/.test(q) ||
    /\bwhat is this (hotel|stay) called\b/.test(q) ||
    /\bname of this hotel\b/.test(q)
  ) {
    const page = ctx.packageId ? getPackage(ctx.packageId) : undefined;
    return {
      text: page ? `You are on ${page.name}.` : "Open a stay to see its name.",
      source: "stay",
      subjectId: null,
    };
  }

  const pkg = getPackage(subjectId ?? ctx.packageId ?? "");
  const tagged = subjectId ? { subjectId } : {};
  if (pkg) {
    const includes = includesAnswer(q, pkg);
    if (includes) return { ...includes, ...tagged };
    const house = houseAnswer(q, pkg);
    if (house) return { ...house, ...tagged };
    const room = roomAnswer(q, pkg, ctx);
    if (room) return { ...room, ...tagged };
    const days = daysAnswer(q, pkg, ctx);
    if (days) return { ...days, ...tagged };
    const price = priceAnswer(q, pkg, ctx);
    if (price) return { ...price, ...tagged };
  }

  if (/\b(voucher|desk|confirmed this stay|hotel confirmed|my booking)\b/.test(q)) {
    const matched = packetLines(ctx.packet).filter((line) => /confirm|payment received|checked in|cancelled|refunded|voucher/i.test(line));
    const action = /\bvoucher\b/.test(q) && ctx.confirmationCode ? ("voucher" as const) : null;
    if (matched.length === 0) {
      const text = /\bvoucher\b/.test(q) ? "A voucher is available after you book." : "The hotel has not confirmed a booking on this page.";
      return { text, source: "stay", action };
    }
    return { text: clip(matched.join(" ")), source: "stay", action };
  }

  if (pkg) {
    const journey = journeyAnswer(q, pkg, ctx);
    if (journey) return { ...journey, ...tagged };
  }

  if (isVisitQuestion(q)) return null;
  const compared = compareAnswer(q);
  if (compared) return compared;
  const ranked = rankAnswer(q, ctx);
  if (ranked) return ranked;
  return null;
}
