import { trustScoreForPackage } from "./trust-score.ts";
import { factsFor, overlayFor, stayFacts } from "./catalog-store.ts";
import { attachPropertyMedia } from "./property-media.ts";
import { RAW } from "./packages-data.ts";
import { EXTRA_STAYS } from "./packages-data-c.ts";
import { getOrigin, type ArriveBy, type OriginId } from "./origins.ts";
import { isGuestVisible, type StayFacts } from "./stay-listing.ts";

export type Vibe = "culture" | "beach" | "relax" | "adventure";
export type StayArea =
  | "konark"
  | "marine"
  | "grand-road"
  | "chakratirtha"
  | "swargadwar"
  | "marine-drive"
  | "sipasurubali"
  | "chilika";
export type Budget = "value" | "mid" | "premium";
export type TravelStyle = "solo" | "couple" | "family" | "friends";
/** Audience tags on a stay. Not part of the plan-form style chips. */
export type TravellerFit = "pilgrims" | "elderly" | "groups";

/** Beach-facing catalog areas, including the legacy "marine" umbrella. */
export const BEACH_AREAS: readonly StayArea[] = [
  "marine",
  "chakratirtha",
  "swargadwar",
  "marine-drive",
  "sipasurubali",
];

export function isBeachArea(area: StayArea): boolean {
  return (BEACH_AREAS as readonly string[]).includes(area);
}

export function isTempleArea(area: StayArea): boolean {
  return area === "grand-road";
}

export type DayOption = {
  id: string;
  label: string;
  delta: number;
};

export type DayPlan = {
  title: string;
  base: string;
  options: DayOption[];
};

export type RoomType = {
  id: string;
  name: string;
  summary: string;
  /** Added to `pricePerNight` for this room. Base room is 0. */
  deltaPerNight: number;
  occupancy: number;
  image: string;
  /** Extra frames for the open room card. The first photo stays `image`. */
  images?: string[];
  /** The category name the photos carry at their source, when it differs from `name`. */
  photoLabel?: string;
  /** Floor(s) this room type is on, only when a recorded source states it (e.g. "Top floor"). */
  floors?: string;
};

export type PropertyVideo = {
  videoId: string;
  title: string;
};

export type StayPackage = {
  id: string;
  name: string;
  destination: string;
  country: string;
  /** Recommended stay length — used for matching. */
  nights: number;
  nightsMin: number;
  nightsMax: number;
  /** Nightly rate for the base room (room price — not multiplied by guests). */
  pricePerNight: number;
  /** Recommended-stay total for the base room (compat alias of nights × nightly). */
  pricePerPerson: number;
  /** From-price: one night in the base room. */
  priceFrom: number;
  /** Legacy editorial weight; prefer `trustScore` from the formula. */
  trust: number;
  /** Transparent 0–100 Trust Score (see `trust-score.ts`). */
  trustScore: number;
  /** @deprecated Not shown in UI — was a fake “verified” count. Prefer video count. */
  reviews: number;
  budget: Budget;
  vibe: Vibe;
  style: TravelStyle[];
  summary: string;
  image: string;
  images: string[];
  videos: PropertyVideo[];
  rooms: RoomType[];
  neighborhood: string;
  /** Explicit place flags. Ranking must not infer these from the hotel name. */
  area: StayArea;
  nearStation: boolean;
  hasAirportTransfer: boolean;
  includes: string[];
  days: DayPlan[];
  /** Pilgrims, elderly, or groups — catalog tags only, not plan-form filters. */
  fit?: TravellerFit[];
  /** Official booking page. When set, TripWeave does not take payment for this stay. */
  externalBookingUrl?: string;
  /** Hotel-saved address and house rules. Absent until the desk saves them. */
  listing?: {
    addr1: string;
    city: string;
    province: string;
    postalCode: string;
    checkIn: string;
    checkOut: string;
    smoking: "no" | "designated";
    pets: "no" | "on-request" | "yes";
  };
};

export type Brief = {
  vibe: Vibe;
  budget: Budget;
  style: TravelStyle;
  nights: number;
  flexible: boolean;
  origin: OriginId;
  /** Free-text city when origin is "other". Listed cities leave this empty. */
  originCity?: string;
  arriveBy: ArriveBy;
  adults: number;
  children: number;
};

/** Used when a stored brief or link has a style but no headcount. */
export function guestsFromStyle(style: TravelStyle): { adults: number; children: number } {
  if (style === "solo") return { adults: 1, children: 0 };
  if (style === "family") return { adults: 2, children: 2 };
  if (style === "friends") return { adults: 3, children: 0 };
  return { adults: 2, children: 0 };
}

export const DEFAULT_BRIEF: Brief = {
  vibe: "beach",
  budget: "mid",
  style: "couple",
  nights: 3,
  flexible: false,
  origin: "kolkata",
  arriveBy: "fly",
  adults: 2,
  children: 0,
};

export const BRIEF_KEY = "tripweave-brief";
export const PENDING_KEY = "tripweave-pending";
export const NEXT_KEY = "tripweave-next";

export type PendingTravel = {
  lastMileId: string;
  includePickup: boolean;
  carrierRef: string;
  arrivalTime: string;
  arriveBy: ArriveBy;
  origin: OriginId;
};

export type PendingBooking = {
  packageId: string;
  swaps: Record<string, string>;
  nights: number;
  roomId: string;
  checkIn?: string;
  travel?: PendingTravel;
  /** Headcount for the room. Old carts omit this and fall back to the brief style. */
  travelers?: number;
  adults?: number;
  children?: number;
};

export function formatMoney(amount: number, currency = "INR") {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    maximumFractionDigits: 0,
  }).format(amount);
}

export function nightsPhrase(n: number) {
  return n === 1 ? "1 night" : `${n} nights`;
}

export function guestsPhrase(n: number) {
  return n === 1 ? "1 guest" : `${n} guests`;
}


const LEISURE_DAY: DayPlan = {
  title: "Leisure day",
  base: "Pool, beach, or a slow walk into town — your call.",
  options: [{ id: "konark", label: "Konark half-day", delta: 1600 }],
};

/**
 * Place flags are written here, not guessed from the name.
 * Area follows the verified pin, not the hotel name: Empires and Regenta are
 * on New Marine Drive, Mayfair and Holiday Resort are on Chakratirtha Road.
 */
const STAY_PLACES: Record<string, { area: StayArea; nearStation: boolean; hasAirportTransfer: boolean }> = {
  "taj-puri-resort-spa": { area: "sipasurubali", nearStation: false, hasAirportTransfer: true },
  "mayfair-heritage-puri": { area: "chakratirtha", nearStation: false, hasAirportTransfer: true },
  "swosti-premium-beach-resort": { area: "marine-drive", nearStation: false, hasAirportTransfer: false },
  "regenta-central-puri": { area: "marine-drive", nearStation: false, hasAirportTransfer: false },
  "hans-coco-palms": { area: "swargadwar", nearStation: false, hasAirportTransfer: true },
  "empires-hotel-puri": { area: "marine-drive", nearStation: false, hasAirportTransfer: false },
  "mayfair-waves-puri": { area: "chakratirtha", nearStation: false, hasAirportTransfer: false },
  "toshali-sands-puri": { area: "konark", nearStation: false, hasAirportTransfer: false },
  "chariot-resort-puri": { area: "sipasurubali", nearStation: false, hasAirportTransfer: false },
  "chanakya-bnr-puri": { area: "grand-road", nearStation: true, hasAirportTransfer: false },
  "mahodadhi-palace-puri": { area: "swargadwar", nearStation: false, hasAirportTransfer: false },
  "holiday-resort-puri": { area: "chakratirtha", nearStation: false, hasAirportTransfer: false },
  ...Object.fromEntries(
    EXTRA_STAYS.map((stay) => [
      stay.id,
      { area: stay.area, nearStation: stay.nearStation, hasAirportTransfer: false as const },
    ]),
  ),
};


const liveTrustScores = new Map<string, number>();

/** After saved reviewer notes load, list and detail meters share this score for the session. */
export function rememberLiveTrustScore(packageId: string, score: number) {
  liveTrustScores.set(packageId, score);
}

export const PACKAGES: StayPackage[] = RAW.map((p) => {
  const place = STAY_PLACES[p.id];
  if (!place) throw new Error(`Missing place flags for ${p.id}`);
  // Media is property-owned and vendored under /stays — not YouTube thumbs.
  const media = attachPropertyMedia(p);
  const base = {
    ...p,
    ...place,
    ...media,
    pricePerPerson: p.pricePerNight * p.nights,
    priceFrom: p.pricePerNight,
    /** Placeholder; overwritten below from the Trust Score formula. */
    trustScore: 0,
  };
  return {
    ...base,
    // Transparent 0–100 from YouTube consensus + review depth + property completeness.
    trustScore: trustScoreForPackage(base),
  };
});

function photoSrc(photo: StayFacts["photos"][number]): string {
  return photo.displayPath || photo.path;
}

function applyStayFacts(pkg: StayPackage): StayPackage {
  const facts = factsFor(pkg.id);
  if (!facts || !isGuestVisible(facts.status)) return pkg;
  let next = pkg;
  if (facts.pricePerNight && facts.pricePerNight > 0) {
    next = {
      ...next,
      pricePerNight: facts.pricePerNight,
      priceFrom: facts.pricePerNight,
      pricePerPerson: facts.pricePerNight * next.nights,
    };
  }
  if (facts.name.trim()) next = { ...next, name: facts.name };
  if (facts.includes.length) next = { ...next, includes: [...facts.includes] };
  if (facts.rooms.length) {
    next = {
      ...next,
      rooms: facts.rooms.map((room) => {
        const previous = pkg.rooms.find((item) => item.id === room.id);
        const prior = previous?.images ?? (previous?.image ? [previous.image] : []);
        const uploaded = facts.photos.filter((photo) => photo.roomId === room.id).map(photoSrc);
        const images = [...prior];
        for (const src of uploaded) {
          if (!images.includes(src)) images.push(src);
        }
        return {
          id: room.id,
          name: room.name,
          summary: room.privateBathroom ? `${room.bed} · Private bathroom` : room.bed,
          deltaPerNight: room.deltaPerNight,
          occupancy: room.occupancy,
          image: images[0] ?? previous?.image ?? "",
          images,
        };
      }),
    };
  }
  const propertyPhotos = facts.photos.filter((photo) => !photo.roomId).map(photoSrc);
  if (propertyPhotos.length) {
    const images = [...next.images];
    for (const src of propertyPhotos) {
      if (!images.includes(src)) images.push(src);
    }
    next = images.length
      ? { ...next, image: images[0] ?? next.image, images }
      : { ...next, image: propertyPhotos[0] ?? "", images: propertyPhotos };
  }
  next = {
    ...next,
    listing: {
      addr1: facts.addr1,
      city: facts.city,
      province: facts.province,
      postalCode: facts.postalCode,
      checkIn: facts.policies.checkIn,
      checkOut: facts.policies.checkOut,
      smoking: facts.policies.smoking,
      pets: facts.policies.pets,
    },
  };
  return next;
}

function areaForCity(city: string): StayArea {
  if (city === "Konark") return "konark";
  if (city === "Satapada") return "chilika";
  return "marine-drive";
}

export function packageFromFacts(facts: StayFacts): StayPackage {
  const price = facts.pricePerNight ?? 0;
  const propertyPhotos = facts.photos.filter((photo) => !photo.roomId).map(photoSrc);
  const rooms = facts.rooms.map((room) => {
    const images = facts.photos.filter((photo) => photo.roomId === room.id).map(photoSrc);
    return {
      id: room.id,
      name: room.name,
      summary: room.privateBathroom ? `${room.bed} · Private bathroom` : room.bed,
      deltaPerNight: room.deltaPerNight,
      occupancy: room.occupancy,
      image: images[0] ?? "",
      images,
    };
  });
  const base: StayPackage = {
    id: facts.packageId,
    name: facts.name,
    destination: facts.city || "Puri",
    country: "India",
    nights: 2,
    nightsMin: 1,
    nightsMax: 14,
    pricePerNight: price,
    pricePerPerson: price * 2,
    priceFrom: price,
    trust: 0,
    trustScore: 0,
    reviews: 0,
    budget: price < 2500 ? "value" : price < 6000 ? "mid" : "premium",
    vibe: "beach",
    style: ["couple", "family"],
    summary: facts.name,
    image: propertyPhotos[0] ?? "",
    images: propertyPhotos,
    videos: [],
    rooms,
    neighborhood: facts.addr1 || facts.city || "Puri",
    area: areaForCity(facts.city),
    nearStation: false,
    hasAirportTransfer: false,
    includes: [...facts.includes],
    days: [
      { title: "Arrive", base: "Check in and settle.", options: [] },
      { title: "Depart", base: "Checkout.", options: [] },
    ],
    listing: {
      addr1: facts.addr1,
      city: facts.city,
      province: facts.province,
      postalCode: facts.postalCode,
      checkIn: facts.policies.checkIn,
      checkOut: facts.policies.checkOut,
      smoking: facts.policies.smoking,
      pets: facts.policies.pets,
    },
  };
  return { ...base, trustScore: 0 };
}

function withCatalog(pkg: StayPackage): StayPackage {
  const overlay = overlayFor(pkg.id);
  let next = pkg;
  if (!overlay) {
    const liveOnly = liveTrustScores.get(pkg.id);
    next = liveOnly == null ? pkg : { ...pkg, trustScore: liveOnly };
    return applyStayFacts(next);
  }
  if (overlay.pricePerNight && overlay.pricePerNight > 0) {
    next = {
      ...next,
      pricePerNight: overlay.pricePerNight,
      priceFrom: overlay.pricePerNight,
      pricePerPerson: overlay.pricePerNight * next.nights,
    };
  }
  if (overlay.image) {
    next = { ...next, image: overlay.image, images: [overlay.image, ...next.images.filter((src) => src !== overlay.image)] };
  }
  if (overlay.extras && overlay.extras.length > 0) {
    const prices = new Map(overlay.extras.map((extra) => [extra.optionId, extra]));
    next = {
      ...next,
      days: next.days.map((day) => ({
        ...day,
        options: day.options.map((option) => {
          const edited = prices.get(option.id);
          return edited ? { ...option, delta: edited.delta, label: edited.label || option.label } : option;
        }),
      })),
    };
  }
  // Recompute Trust Score when TripWeave guest notes exist on the overlay.
  if (
    (overlay.guestCount ?? 0) > 0 &&
    overlay.guestRating != null &&
    Number.isFinite(overlay.guestRating)
  ) {
    next = {
      ...next,
      trustScore: trustScoreForPackage(next, {
        guestRating: overlay.guestRating,
        guestCount: overlay.guestCount,
      }),
    };
  }
  const live = liveTrustScores.get(pkg.id);
  if (live != null) next = { ...next, trustScore: live };
  return applyStayFacts(next);
}

export function listPackages() {
  const base = PACKAGES.map(withCatalog);
  const known = new Set(PACKAGES.map((pkg) => pkg.id));
  const extras = stayFacts()
    .filter((row) => row.status === "published" && !known.has(row.packageId))
    .map(packageFromFacts);
  return [...base, ...extras];
}

const COUNT_SMALL = [
  "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
  "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen",
];
const COUNT_TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

/** "Fifty-seven" for the catalog count. Falls back to digits outside 0–99. */
export function countWords(count: number): string {
  const whole = Math.trunc(count);
  if (!Number.isFinite(whole) || whole < 0 || whole > 99) return String(count);
  const phrase = whole < 20
    ? COUNT_SMALL[whole]!
    : whole % 10 === 0
      ? COUNT_TENS[Math.floor(whole / 10)]!
      : `${COUNT_TENS[Math.floor(whole / 10)]}-${COUNT_SMALL[whole % 10]}`;
  return phrase.charAt(0).toUpperCase() + phrase.slice(1);
}

/** Stays a guest can open from the catalog. A desk-published extra is not in this count. */
export function catalogStayCount(): number {
  return PACKAGES.length;
}

/** Equal match and Trust Score keep catalog order, even if the list was shuffled first. */
export function compareStayRank(
  a: { id: string; trustScore: number; matchScore?: number },
  b: { id: string; trustScore: number; matchScore?: number },
  order: ReadonlyMap<string, number>,
): number {
  return (b.matchScore ?? 0) - (a.matchScore ?? 0) || b.trustScore - a.trustScore || (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0);
}

export function getPackage(id: string) {
  const pkg = PACKAGES.find((p) => p.id === id);
  if (pkg) return withCatalog(pkg);
  const facts = factsFor(id);
  if (facts && facts.status === "published") return packageFromFacts(facts);
  return undefined;
}

export function getRoom(pkg: StayPackage, roomId?: string | null): RoomType {
  return pkg.rooms.find((r) => r.id === roomId) ?? pkg.rooms[0]!;
}

export function clampNights(pkg: StayPackage, nights: number) {
  const n = Math.round(Number(nights));
  if (!Number.isFinite(n)) return pkg.nightsMin;
  return Math.min(pkg.nightsMax, Math.max(pkg.nightsMin, n));
}

export function daysForStay(pkg: StayPackage, nights: number): DayPlan[] {
  const n = clampNights(pkg, nights);
  const days = pkg.days;
  if (days.length === 0) return [LEISURE_DAY];
  if (n === 1) {
    const first = days[0]!;
    return [
      {
        title: "Arrive & depart next morning",
        base: `${first.base} Checkout the next morning.`,
        options: first.options,
      },
    ];
  }
  if (n === days.length) return days;
  if (n < days.length) {
    const last = days[days.length - 1]!;
    return [...days.slice(0, n - 1), last];
  }
  const head = days[0]!;
  const last = days[days.length - 1]!;
  const middle = days.slice(1, -1);
  const extraCount = n - days.length;
  const extras = Array.from({ length: extraCount }, () => LEISURE_DAY);
  return [head, ...middle, ...extras, last];
}

export function stayTotal(
  pkg: StayPackage,
  nights: number,
  roomId?: string | null,
  swaps: Record<string, string> = {},
) {
  const n = clampNights(pkg, nights);
  const room = getRoom(pkg, roomId);
  let total = (pkg.pricePerNight + room.deltaPerNight) * n;
  daysForStay(pkg, n).forEach((day, i) => {
    const optId = swaps[String(i)] ?? swaps[i as unknown as string];
    if (!optId) return;
    const opt = day.options.find((o) => o.id === optId);
    if (opt) total += opt.delta;
  });
  return total;
}

export function originTraits(pkg: StayPackage) {
  return {
    temple: isTempleArea(pkg.area),
    beach: isBeachArea(pkg.area),
    far: pkg.area === "konark" || pkg.area === "chilika",
    airportTransfer: pkg.hasAirportTransfer,
    nearStation: pkg.nearStation,
  };
}

export function originFitScore(pkg: StayPackage, brief: Brief): number {
  const { temple, beach, far, airportTransfer, nearStation } = originTraits(pkg);
  const local =
    brief.origin === "bhubaneswar" ||
    brief.origin === "cuttack" ||
    brief.origin === "khordha" ||
    brief.origin === "puri";
  let score = 0;
  if (brief.arriveBy === "train" || brief.arriveBy === "bus") {
    if (temple) score += 2.2;
    if (nearStation) score += 0.8;
    if (far) score -= 1.6;
    if (beach && !temple) score += 0.4;
  }
  if (brief.arriveBy === "fly") {
    if (airportTransfer) score += 1.8;
    if (beach) score += 0.8;
    if (temple && !airportTransfer) score -= 0.3;
  }
  if (brief.arriveBy === "road" && !far) score += 0.6;
  if (local && !far) score += 1.3;
  if (local && far) score -= 1.1;
  if (brief.origin === "puri" && temple) score += 1.4;
  return score;
}

export function originFitReason(pkg: StayPackage, brief: Brief): string {
  const { temple, beach, far, airportTransfer, nearStation } = originTraits(pkg);
  const city = originPlace(brief);
  if (brief.arriveBy === "train" || brief.arriveBy === "bus") {
    if (nearStation) {
      return `Near the station — shorter last mile after a ${brief.arriveBy} from ${city}.`;
    }
    if (temple) {
      return `Temple / station side — shorter last mile after a ${brief.arriveBy} from ${city}.`;
    }
    if (far) {
      if (pkg.area === "chilika") {
        return `On Chilika at Satapada — a longer hop after a ${brief.arriveBy} from ${city}.`;
      }
      return `Out toward Konark — longer hop after a ${brief.arriveBy} from ${city}.`;
    }
  }
  if (brief.arriveBy === "fly" && airportTransfer) {
    return `Hotel can arrange airport pickup and drop — useful flying in from ${city}.`;
  }
  const local =
    brief.origin === "bhubaneswar" ||
    brief.origin === "cuttack" ||
    brief.origin === "khordha" ||
    brief.origin === "puri";
  if (local && !far) return `Closer to town — a short hop from ${city}.`;
  if (brief.arriveBy === "fly" && beach) return `Beach stay after a flight from ${city}.`;
  return `Ranked for a ${brief.arriveBy} trip from ${city}.`;
}

export function originPlace(brief: Brief) {
  const typed = brief.origin === "other" ? brief.originCity?.trim() : "";
  return typed || getOrigin(brief.origin).label;
}

const RELATED_VIBE: Record<Vibe, Vibe> = {
  beach: "relax",
  relax: "beach",
  culture: "adventure",
  adventure: "culture",
};

export function rankingBlurb(brief: Brief): string {
  const city = originPlace(brief);
  if (brief.arriveBy === "train" || brief.arriveBy === "bus") {
    return `Temple-side stays rank higher than Konark for a ${brief.arriveBy} from ${city}.`;
  }
  if (brief.arriveBy === "fly") {
    return `Airport-transfer hotels lift for a flight from ${city}.`;
  }
  if (
    brief.origin === "khordha" ||
    brief.origin === "bhubaneswar" ||
    brief.origin === "cuttack" ||
    brief.origin === "puri"
  ) {
    return `Town stays rank above far-out Konark for a trip from ${city}.`;
  }
  return `Ranked for a ${brief.arriveBy} trip from ${city}.`;
}

/** Below this, the short list still returns three stays but labels them weak. */
export const WEAK_MATCH_BELOW = 4;

export type MatchedStay = StayPackage & { matchScore: number; weakMatch: boolean };

export function matchPackages(brief: Brief): MatchedStay[] {
  const scored = listPackages().map((p) => {
    let score = 0;
    if (p.vibe === brief.vibe) score += 4;
    else if (p.vibe === RELATED_VIBE[brief.vibe]) score += 1.5;
    if (p.budget === brief.budget) score += 2;
    if (p.style.includes(brief.style)) score += 2;
    if (brief.flexible) {
      score += 1.5;
    } else {
      const wanted = brief.nights || 3;
      const inRange = wanted >= p.nightsMin && wanted <= p.nightsMax;
      if (inRange) {
        const nightDiff = Math.abs(p.nights - wanted);
        score += Math.max(0, 2 - nightDiff / 2);
      }
    }
    score += originFitScore(p, brief);
    // Sums of 0.1-steps drift (0.9 vs 0.8999999999999999). Without rounding, equal fits
    // skipped the Trust Score tie-break and a lower-trust stay could rank first.
    score = Math.round(score * 100) / 100;
    return { ...p, matchScore: score, weakMatch: score < WEAK_MATCH_BELOW };
  });
  const order = new Map(scored.map((stay, index) => [stay.id, index]));
  return scored.sort((a, b) => compareStayRank(a, b, order)).slice(0, 3);
}

export function priceWithSwaps(
  pkg: StayPackage,
  swaps: Record<string, string> = {},
  nights?: number,
  roomId?: string | null,
) {
  return stayTotal(pkg, nights ?? pkg.nights, roomId, swaps);
}

export function variantLabel(pkg: StayPackage) {
  if (pkg.budget === "value") return "Value";
  if (pkg.budget === "premium") return "Premium";
  return "Mid-range";
}

export const RANK_LABELS = ["Best match", "Also strong", "Worth a look"] as const;

export function loadBrief(): Brief {
  if (typeof window === "undefined") return DEFAULT_BRIEF;
  try {
    const raw = window.localStorage.getItem(BRIEF_KEY);
    if (!raw) return DEFAULT_BRIEF;
    const parsed = JSON.parse(raw) as Partial<Brief>;
    const nights = Number(parsed.nights);
    const origin = getOrigin(parsed.origin as string | undefined).id;
    const allowed = getOrigin(origin).inbound.map((l) => l.mode);
    const arriveBy = allowed.includes(parsed.arriveBy as ArriveBy)
      ? (parsed.arriveBy as ArriveBy)
      : getOrigin(origin).defaultArriveBy;
    const style = parsed.style ?? DEFAULT_BRIEF.style;
    const preset = guestsFromStyle(style);
    const adults = parsed.adults == null ? preset.adults : clampHeadcount(parsed.adults, preset.adults);
    const children = parsed.children == null ? preset.children : clampHeadcount(parsed.children, preset.children);
    return {
      vibe: parsed.vibe ?? DEFAULT_BRIEF.vibe,
      budget: parsed.budget ?? DEFAULT_BRIEF.budget,
      style,
      nights: Number.isFinite(nights) && nights >= 1 ? Math.min(14, nights) : DEFAULT_BRIEF.nights,
      flexible: Boolean(parsed.flexible),
      origin,
      originCity: typeof parsed.originCity === "string" ? parsed.originCity.slice(0, 80) : undefined,
      arriveBy,
      adults,
      children,
    };
  } catch {
    return DEFAULT_BRIEF;
  }
}

function clampHeadcount(value: unknown, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.min(12, Math.round(n));
}

export function saveBrief(brief: Brief) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(BRIEF_KEY, JSON.stringify(brief));
}

function asArriveBy(value: unknown): ArriveBy {
  return value === "train" || value === "bus" || value === "road" || value === "fly" ? value : "fly";
}

function asPendingTravel(raw: unknown): PendingTravel | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const t = raw as Record<string, unknown>;
  if (typeof t.lastMileId !== "string" || !t.lastMileId) return undefined;
  return {
    lastMileId: t.lastMileId,
    includePickup: Boolean(t.includePickup),
    carrierRef: typeof t.carrierRef === "string" ? t.carrierRef : "",
    arrivalTime: typeof t.arrivalTime === "string" ? t.arrivalTime : "",
    arriveBy: asArriveBy(t.arriveBy),
    origin: getOrigin(typeof t.origin === "string" ? t.origin : "kolkata").id,
  };
}

export function savePending(pending: PendingBooking) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(PENDING_KEY, JSON.stringify(pending));
  window.localStorage.setItem("tripweave-plan-at", new Date().toISOString());
  window.dispatchEvent(new Event("tripweave-plan"));
}

/** Old carts have no headcount. Fill from the saved travel style. */
function pendingParty(parsed: Partial<PendingBooking>): Pick<PendingBooking, "adults" | "children" | "travelers"> {
  const preset = guestsFromStyle(loadBrief().style);
  const adults = parsed.adults == null ? preset.adults : clampHeadcount(parsed.adults, preset.adults);
  const children = parsed.children == null ? preset.children : clampHeadcount(parsed.children, preset.children);
  const sum = Math.max(1, adults + children);
  const travelers = parsed.travelers == null ? sum : Math.max(1, clampHeadcount(parsed.travelers, sum));
  return { adults, children, travelers };
}

export function loadPending(): PendingBooking | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(PENDING_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingBooking>;
    if (!parsed.packageId) return null;
    const pkg = getPackage(parsed.packageId);
    const nightsRaw = Number(parsed.nights);
    return {
      packageId: parsed.packageId,
      swaps: parsed.swaps && typeof parsed.swaps === "object" ? parsed.swaps : {},
      nights:
        pkg && Number.isFinite(nightsRaw)
          ? clampNights(pkg, nightsRaw)
          : (pkg?.nights ?? DEFAULT_BRIEF.nights),
      roomId: typeof parsed.roomId === "string" && parsed.roomId ? parsed.roomId : (pkg?.rooms[0]?.id ?? ""),
      checkIn: typeof parsed.checkIn === "string" && /^\d{4}-\d{2}-\d{2}$/.test(parsed.checkIn) ? parsed.checkIn : undefined,
      travel: asPendingTravel(parsed.travel),
      ...pendingParty(parsed),
    };
  } catch {
    return null;
  }
}

export function clearPending() {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(PENDING_KEY);
  window.localStorage.setItem("tripweave-plan-at", new Date().toISOString());
  window.dispatchEvent(new Event("tripweave-plan"));
}

export function saveNext(path: string) {
  if (typeof window === "undefined") return;
  window.sessionStorage.setItem(NEXT_KEY, path);
}

/** Same-origin app path only. Rejects protocol-relative, backslash, and /login loops. */
export function safeNextPath(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const next = raw.trim();
  if (!next.startsWith("/") || next.startsWith("//") || next.includes("\\")) return null;
  if (next === "/login" || next.startsWith("/login?") || next.startsWith("/login/")) return null;
  for (let i = 0; i < next.length; i += 1) if (next.charCodeAt(i) < 32) return null;
  return next.slice(0, 500);
}

export function loadNext(): string {
  if (typeof window === "undefined") return "/";
  try {
    return safeNextPath(window.sessionStorage.getItem(NEXT_KEY)) ?? "/";
  } catch {
    return "/";
  }
}

export function consumeNext(): string {
  const next = loadNext();
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.removeItem(NEXT_KEY);
    } catch {
      /* ignore */
    }
  }
  return next;
}
