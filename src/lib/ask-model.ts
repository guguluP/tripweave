import { normalizeAsk } from "./ask-phrases.ts";
import { nearbyLead, routeStayQuestion, type AskBlock } from "./ask-intents.ts";
import { FESTIVAL, todayIso } from "./inventory.ts";
import type { Brief } from "./packages.ts";
import type { Pin } from "./places.ts";
import { visitReply, type AskPoint, type RoadLeg } from "./visit-places.ts";

/** IMD's public Puri city page. The JSON API needs a key this app does not buy. */
export const IMD_PURI_URL = "https://city.imd.gov.in/citywx/citywxnew_warnings.php?id=43053";

export const ASK_LIMIT =
  "TripWeave can answer about this stay, places to see, distances, arrival papers, the refund, and today's Puri weather, and it does not have an answer for that question.";

export type SkyIcon = "fog" | "storm" | "rain" | "cloud" | "clear";

export type ForecastDay = {
  label: string;
  iso: string;
  min: number;
  max: number;
  sky: string;
  warning: string;
  icon: SkyIcon;
};

export type LocalBulletin =
  | { ok: true; observed: string; today: string; warning: string; dated?: string; days?: ForecastDay[] }
  | { ok: false };

export type AskSource = "stay" | "official" | "weather" | "map" | "limit";

export type AskAction = "car" | "voucher" | "email" | "refund" | null;

export type AskReply = {
  text: string;
  markers: AskPoint[];
  source?: AskSource;
  action?: AskAction;
  block?: AskBlock;
  subjectId?: string | null;
  placeIds?: string[];
};

export type AskOptions = {
  history?: { question: string }[];
  arriveBy?: string;
  bulletin?: LocalBulletin | null;
  from?: Pin | null;
  roads?: RoadLeg[];
  packageId?: string;
  roomId?: string;
  nights?: number;
  checkIn?: string;
  swaps?: Record<string, string>;
  brief?: Partial<Brief>;
  subjectId?: string;
  placeIds?: string[];
  confirmationCode?: string;
};

function reply(text: string, markers: AskPoint[] = [], extra: Omit<AskReply, "text" | "markers"> = {}): AskReply {
  return { text, markers, ...extra };
}

const STAY_BLOCK =
  /\b(refund|cancel|cancellation|visa|passport|e-?visa|evisa|oci|checklist|pickup|desk|confirmed|confirmation|\broom\b|nights)\b/;

const LOCAL =
  /\b(weather|forecast|temperature|rain|raining|cyclone|storm|thunder|warning|humid|humidity|wind|heat|news|latest)\b/;

const DAY_PLAN = /\b(what should we do|lake day|outing)\b/;

/** Weather, a warning, or a local update. Money, papers, the room, and the desk do not qualify. */
export function needsLocalConditions(question: string): boolean {
  const q = normalizeAsk(question);
  if (STAY_BLOCK.test(q)) return false;
  if (DAY_PLAN.test(q)) return false;
  if (/^(today|tomorrow|now)$/.test(q)) return true;
  return LOCAL.test(q);
}

function bulletinWhen(question: string): "today" | "tomorrow" {
  const q = normalizeAsk(question);
  if (/\btomorrow\b/.test(q) && !/\btoday\b/.test(q)) return "tomorrow";
  return "today";
}

/** The day the sentence and the pill should show. Missing days keep the legacy string. */
export function forecastDay(bulletin: LocalBulletin, which: "today" | "tomorrow" = "today"): ForecastDay | null {
  if (!bulletin.ok || !bulletin.days?.length) return null;
  const today = todayIso();
  const index = bulletin.days.findIndex((day) => day.iso === today);
  const current = index >= 0 ? bulletin.days[index]! : bulletin.days[0]!;
  if (which === "today") return current;
  return (index >= 0 ? bulletin.days[index + 1] : bulletin.days[1]) ?? null;
}

function dayLine(day: ForecastDay, when: string): string {
  const quiet = /no warning|^nil$/i.test(day.warning);
  const warning = quiet ? "" : ` Warning: ${day.warning}.`;
  return `India Meteorological Department, Puri. ${when}: ${day.label}, ${day.min} to ${day.max}°C, ${day.sky}.${warning}`;
}

export function formatBulletin(bulletin: LocalBulletin, which: "today" | "tomorrow" = "today"): string {
  if (!bulletin.ok) {
    return `Today's Puri forecast could not be checked. India Meteorological Department: ${IMD_PURI_URL}`;
  }
  if (!bulletin.days?.length) {
    return `India Meteorological Department, Puri. ${bulletin.observed} Today: ${bulletin.today} Warning: ${bulletin.warning} ${IMD_PURI_URL}`;
  }
  const today = todayIso();
  const index = bulletin.days.findIndex((day) => day.iso === today);
  const current = index >= 0 ? bulletin.days[index]! : bulletin.days[0]!;
  const todayWord = index >= 0 ? "Today" : current.label;
  if (which === "tomorrow") {
    const next = forecastDay(bulletin, "tomorrow");
    if (!next) return `Tomorrow is not on the Puri bulletin. ${dayLine(current, todayWord)} ${IMD_PURI_URL}`;
    return `${dayLine(next, "Tomorrow")} ${IMD_PURI_URL}`;
  }
  return `${dayLine(current, todayWord)} ${IMD_PURI_URL}`;
}

function rathAnswer(question: string, checkIn?: string): AskReply | null {
  if (!/\brath yatra\b|\brathyatra\b/.test(question)) return null;
  const [start, end] = FESTIVAL.find(([from]) => from.startsWith("2027-06")) ?? ["2027-06-15", "2027-06-25"];
  let text = `Rath Yatra ${start.slice(0, 4)} is ${start} through ${end}.`;
  if (checkIn && /^\d{4}-\d{2}-\d{2}$/.test(checkIn) && /\bcheckin\b/.test(question)) {
    const hit = FESTIVAL.find(([from, to]) => checkIn >= from && checkIn <= to);
    text += hit
      ? ` This check-in ${checkIn} is inside ${hit[0]} through ${hit[1]}.`
      : ` This check-in ${checkIn} is outside those festival dates.`;
  }
  return reply(text, [], { source: "stay" });
}

/**
 * Answer from owned facts. Weather uses the bulletin, including the failure
 * bulletin when the forecast page could not be read. Everything else is a
 * fixed rule over the catalog, the booking packet, or the road legs.
 */
export function answerAsk(
  question: string,
  packet: { text: string; urls: string[] },
  opts: AskOptions = {},
): AskReply {
  const normalized = normalizeAsk(question);
  if (needsLocalConditions(normalized)) {
    const which = bulletinWhen(normalized);
    const bulletin = opts.bulletin?.ok ? opts.bulletin : { ok: false as const };
    const day = bulletin.ok ? forecastDay(bulletin, which) : null;
    return reply(formatBulletin(bulletin, which), [], {
      source: "weather",
      block: day ? { kind: "weather", day } : undefined,
    });
  }
  const routed = routeStayQuestion(normalized, {
    packet,
    packageId: opts.packageId,
    roomId: opts.roomId,
    nights: opts.nights,
    checkIn: opts.checkIn,
    arriveBy: opts.arriveBy === "fly" || opts.arriveBy === "train" || opts.arriveBy === "bus" || opts.arriveBy === "road" ? opts.arriveBy : opts.brief?.arriveBy,
    swaps: opts.swaps,
    brief: opts.brief,
    subjectId: opts.subjectId,
    confirmationCode: opts.confirmationCode,
  });
  if (routed) return reply(routed.text, [], routed);
  const leadId = /\bback to this hotel\b/.test(normalized) ? opts.packageId : opts.subjectId || opts.packageId;
  const visit = visitReply(normalized, opts.from ?? null, opts.roads, {
    focusIds: opts.placeIds,
    lead: nearbyLead(leadId, opts.nights),
  });
  if (visit) return { text: visit.text, markers: visit.markers, source: "map", placeIds: visit.placeIds };
  const rath = rathAnswer(normalized, opts.checkIn);
  if (rath) return rath;
  return reply(ASK_LIMIT, [], { source: "limit" });
}
