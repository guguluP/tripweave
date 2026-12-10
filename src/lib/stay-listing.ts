import { INCLUDE_ICON, type IncludeLabel } from "./include-icons.ts";
import { isAcceptablePhone } from "./phone.ts";

/** India launch box: Puri, the Puri–Konark road, Konark, and Satapada. */
export const PIN_BOX = { minLat: 19.6, maxLat: 19.95, minLng: 85.4, maxLng: 86.15 } as const;

export const LISTING_CITIES = ["Puri", "Konark", "Satapada"] as const;
export const LISTING_CATEGORIES = ["Hotel", "Resort", "Guest house", "Homestay", "Heritage"] as const;
export const BED_TYPES = ["King", "Queen", "Twin", "Double", "Single"] as const;
export const PHOTO_TAGS = ["Exterior", "Room", "Bathroom", "Lobby", "Dining", "Pool"] as const;
export const PHOTO_MAX_BYTES = 10 * 1024 * 1024;
export const SAC_ROOM = "996311";

export type ListingCategory = (typeof LISTING_CATEGORIES)[number];
export type BedType = (typeof BED_TYPES)[number];
export type PhotoTag = (typeof PHOTO_TAGS)[number];
export type SmokingPolicy = "no" | "designated";
export type PetsPolicy = "no" | "on-request" | "yes";
export type ListingStatus = "catalog" | "draft" | "published";

export type ListingRoom = {
  id: string;
  name: string;
  occupancy: number;
  deltaPerNight: number;
  bed: BedType;
  privateBathroom: boolean;
};

export type ListingPhoto = {
  path: string;
  displayPath: string;
  roomId: string | null;
  tag: PhotoTag;
  width: number;
  height: number;
  sha256: string;
};

export type StayPolicies = {
  checkIn: string;
  checkOut: string;
  smoking: SmokingPolicy;
  pets: PetsPolicy;
};

export type StayFacts = {
  packageId: string;
  name: string;
  category: ListingCategory;
  legalName: string;
  deskEmail: string;
  phoneE164: string;
  addr1: string;
  city: string;
  province: string;
  postalCode: string;
  country: string;
  latitude: number | null;
  longitude: number | null;
  timezone: string;
  currency: string;
  pricePerNight: number | null;
  tariffBeforeTax: number | null;
  gstin: string;
  formIii: boolean;
  includes: IncludeLabel[];
  rooms: ListingRoom[];
  policies: StayPolicies;
  status: ListingStatus;
  parentPackageId: string | null;
  photos: ListingPhoto[];
};

const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const PIN_RE = /^[1-9][0-9]{5}$/;
const TIME_RE = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function gstinOk(value: string): boolean {
  return GSTIN_RE.test(value.trim().toUpperCase());
}

export function pinCodeOk(value: string): boolean {
  return PIN_RE.test(value.trim());
}

export function pinInBox(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= PIN_BOX.minLat &&
    lat <= PIN_BOX.maxLat &&
    lng >= PIN_BOX.minLng &&
    lng <= PIN_BOX.maxLng
  );
}

/** 5% at a pre-tax tariff of ₹7,500 or under, 18% above that. */
export function gstSlab(tariffBeforeTax: number): 5 | 18 {
  return tariffBeforeTax <= 7500 ? 5 : 18;
}

/** Guest-facing nightly price must match the declared tariff within ₹1. */
export function tariffAgrees(inclusive: number, tariffBeforeTax: number): boolean {
  if (!Number.isInteger(inclusive) || !Number.isInteger(tariffBeforeTax)) return false;
  if (tariffBeforeTax <= 0 || tariffBeforeTax > 200000) return false;
  if (inclusive < 500 || inclusive > 200000) return false;
  const expected = Math.round(tariffBeforeTax * (1 + gstSlab(tariffBeforeTax) / 100));
  return Math.abs(expected - inclusive) <= 1;
}

export type PropertyGstSplit = {
  taxableInr: number;
  gstInr: number;
  rate: 5 | 18;
  cgstInr: number;
  sgstInr: number;
  sac: typeof SAC_ROOM;
};

/**
 * Split an inclusive total only when the hotel has a GSTIN, a street, and a
 * tariff that matches the base nightly price. Otherwise return null.
 */
export function propertyGstSplit(input: {
  amountInr: number;
  pricePerNight: number | null;
  tariffBeforeTax: number | null;
  gstin: string;
  addr1: string;
}): PropertyGstSplit | null {
  if (!input.gstin.trim() || !input.addr1.trim()) return null;
  if (input.tariffBeforeTax == null || input.pricePerNight == null) return null;
  if (!tariffAgrees(input.pricePerNight, input.tariffBeforeTax)) return null;
  const rate = gstSlab(input.tariffBeforeTax);
  const total = Math.max(0, Math.round(input.amountInr));
  const taxableInr = Math.round(total / (1 + rate / 100));
  const gstInr = total - taxableInr;
  const cgstInr = Math.floor(gstInr / 2);
  return {
    taxableInr,
    gstInr,
    rate,
    cgstInr,
    sgstInr: gstInr - cgstInr,
    sac: SAC_ROOM,
  };
}

export function photoPixelsOk(width: number, height: number): boolean {
  if (!Number.isFinite(width) || !Number.isFinite(height)) return false;
  const long = Math.max(width, height);
  const short = Math.min(width, height);
  return long >= 1024 && short >= 683;
}

export function photoBytesOk(bytes: number): boolean {
  return Number.isInteger(bytes) && bytes > 0 && bytes <= PHOTO_MAX_BYTES;
}

/** A photo has to be a file upload. A URL is not a photo. */
export function isPhotoUrl(value: string): boolean {
  return /^https?:\/\//i.test(value.trim());
}

export function containsPhotoUrl(value: unknown): boolean {
  if (typeof value === "string") return isPhotoUrl(value);
  if (Array.isArray(value)) return value.some(containsPhotoUrl);
  if (value && typeof value === "object") return Object.values(value).some(containsPhotoUrl);
  return false;
}

/** JPEG, PNG, or WebP dimensions. Returns null when the header is not one of those. */
export function readImageSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return { width: view.getUint32(16), height: view.getUint32(20) };
  }
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) return jpegSize(bytes);
  if (
    bytes.length >= 30 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    String.fromCharCode(...bytes.slice(8, 12)) === "WEBP"
  ) {
    return webpSize(bytes);
  }
  return null;
}

function jpegSize(bytes: Uint8Array): { width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let i = 2;
  while (i + 8 < bytes.length) {
    if (bytes[i] !== 0xff) {
      i += 1;
      continue;
    }
    while (bytes[i] === 0xff) i += 1;
    const marker = bytes[i] ?? 0;
    i += 1;
    if (marker === 0xd8 || marker === 0x01) continue;
    if (marker === 0xd9 || marker === 0xda) return null;
    if (i + 2 > bytes.length) return null;
    const length = view.getUint16(i);
    if (length < 2 || i + length > bytes.length) return null;
    const sof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (sof) {
      return { height: view.getUint16(i + 3), width: view.getUint16(i + 5) };
    }
    i += length;
  }
  return null;
}

function webpSize(bytes: Uint8Array): { width: number; height: number } | null {
  const four = String.fromCharCode(...bytes.slice(12, 16));
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (four === "VP8X" && bytes.length >= 30) {
    const width = 1 + (bytes[24]! | (bytes[25]! << 8) | (bytes[26]! << 16));
    const height = 1 + (bytes[27]! | (bytes[28]! << 8) | (bytes[29]! << 16));
    return { width, height };
  }
  if (four === "VP8 " && bytes.length >= 30) {
    return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
  }
  if (four === "VP8L" && bytes.length >= 25) {
    const b0 = bytes[21]!;
    const b1 = bytes[22]!;
    const b2 = bytes[23]!;
    const b3 = bytes[24]!;
    const width = 1 + (((b1 & 0x3f) << 8) | b0);
    const height = 1 + (((b3 & 0xf) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6));
    return { width, height };
  }
  return null;
}

export function listingId(name: string, suffix: string): string {
  const base = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48);
  const tail = suffix.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8);
  return `${base || "stay"}-${tail || "stay"}`;
}

export function deskMayWrite(openIds: readonly string[], packageId: string, parentPackageId: string | null): boolean {
  if (openIds.includes(packageId)) return true;
  return Boolean(parentPackageId && openIds.includes(parentPackageId));
}

export function removedRoomIds(previous: readonly string[], next: readonly string[]): string[] {
  const keep = new Set(next);
  return previous.filter((id) => !keep.has(id));
}

export function roomDeleteBlocked(removed: readonly string[], booked: readonly string[]): string | null {
  return removed.find((id) => booked.includes(id)) ?? null;
}

export function isGuestVisible(status: ListingStatus): boolean {
  return status === "published" || status === "catalog";
}

const DEFAULT_POLICIES: StayPolicies = {
  checkIn: "14:00",
  checkOut: "12:00",
  smoking: "no",
  pets: "no",
};

export function defaultPolicies(): StayPolicies {
  return { ...DEFAULT_POLICIES };
}

function asInclude(value: unknown): IncludeLabel[] {
  if (!Array.isArray(value)) return [];
  const allowed = new Set(Object.keys(INCLUDE_ICON));
  const out: IncludeLabel[] = [];
  for (const item of value) {
    if (typeof item === "string" && allowed.has(item) && !out.includes(item as IncludeLabel)) {
      out.push(item as IncludeLabel);
    }
  }
  return out;
}

function asRoom(value: unknown, index: number): ListingRoom | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const name = typeof row.name === "string" ? row.name.trim().slice(0, 80) : "";
  const idRaw = typeof row.id === "string" ? row.id.trim().toLowerCase() : "";
  const id = (idRaw || listingId(name || "room", String(index + 1))).replace(/[^a-z0-9-]/g, "").slice(0, 40);
  const occupancy = Number(row.occupancy);
  const delta = Number(row.deltaPerNight);
  const bed = BED_TYPES.includes(row.bed as BedType) ? (row.bed as BedType) : null;
  if (!name || !id || !bed) return null;
  if (!Number.isInteger(occupancy) || occupancy < 1 || occupancy > 8) return null;
  if (!Number.isInteger(delta) || delta < 0 || delta > 100000) return null;
  return {
    id,
    name,
    occupancy,
    deltaPerNight: index === 0 ? 0 : delta,
    bed,
    privateBathroom: row.privateBathroom !== false,
  };
}

export type ListingInput = {
  name?: unknown;
  category?: unknown;
  legalName?: unknown;
  deskEmail?: unknown;
  phoneE164?: unknown;
  addr1?: unknown;
  city?: unknown;
  province?: unknown;
  postalCode?: unknown;
  latitude?: unknown;
  longitude?: unknown;
  pricePerNight?: unknown;
  tariffBeforeTax?: unknown;
  gstin?: unknown;
  formIii?: unknown;
  includes?: unknown;
  rooms?: unknown;
  policies?: unknown;
};

export type NormalizedListing = {
  name: string;
  category: ListingCategory;
  legalName: string;
  deskEmail: string;
  phoneE164: string;
  addr1: string;
  city: string;
  province: string;
  postalCode: string;
  latitude: number | null;
  longitude: number | null;
  pricePerNight: number | null;
  tariffBeforeTax: number | null;
  gstin: string;
  formIii: boolean;
  includes: IncludeLabel[];
  rooms: ListingRoom[];
  policies: StayPolicies;
};

/** Field checks for a save. A blank GSTIN, phone, or tariff is allowed. A bad one is not. */
export function normalizeListing(input: ListingInput): { ok: true; value: NormalizedListing } | { ok: false; message: string } {
  if (containsPhotoUrl(input)) return { ok: false, message: "Upload the photo. A link is not accepted." };
  const name = typeof input.name === "string" ? input.name.trim().slice(0, 120) : "";
  if (name.length < 2) return { ok: false, message: "The property needs a name." };
  const category = LISTING_CATEGORIES.includes(input.category as ListingCategory)
    ? (input.category as ListingCategory)
    : "Hotel";
  const legalName = typeof input.legalName === "string" ? input.legalName.trim().slice(0, 160) : "";
  const deskEmail = typeof input.deskEmail === "string" ? input.deskEmail.trim().toLowerCase().slice(0, 120) : "";
  if (deskEmail && !EMAIL_RE.test(deskEmail)) return { ok: false, message: "That reservation email is not usable." };
  const phoneRaw = typeof input.phoneE164 === "string" ? input.phoneE164.trim() : "";
  if (phoneRaw && !isAcceptablePhone(phoneRaw)) return { ok: false, message: "Phone needs a country code, like +91…" };
  const addr1 = typeof input.addr1 === "string" ? input.addr1.trim().slice(0, 160) : "";
  const city = typeof input.city === "string" ? input.city.trim().slice(0, 80) : "";
  const province = typeof input.province === "string" ? input.province.trim().slice(0, 80) : "Odisha";
  const postalCode = typeof input.postalCode === "string" ? input.postalCode.trim() : "";
  if (postalCode && !pinCodeOk(postalCode)) return { ok: false, message: "PIN needs 6 digits." };
  const gstin = typeof input.gstin === "string" ? input.gstin.trim().toUpperCase() : "";
  if (gstin && !gstinOk(gstin)) return { ok: false, message: "That GSTIN does not match." };

  let latitude: number | null = null;
  let longitude: number | null = null;
  const hasLat = input.latitude !== null && input.latitude !== undefined && input.latitude !== "";
  const hasLng = input.longitude !== null && input.longitude !== undefined && input.longitude !== "";
  if (hasLat || hasLng) {
    latitude = Number(input.latitude);
    longitude = Number(input.longitude);
    if (!pinInBox(latitude, longitude)) return { ok: false, message: "That pin is outside Puri, Konark, and Satapada." };
  }

  let pricePerNight: number | null = null;
  if (input.pricePerNight !== null && input.pricePerNight !== undefined && input.pricePerNight !== "") {
    pricePerNight = Number(input.pricePerNight);
    if (!Number.isInteger(pricePerNight) || pricePerNight < 500 || pricePerNight > 200000) {
      return { ok: false, message: "Nightly rate must be a whole number of rupees from 500 to 200000." };
    }
  }
  let tariffBeforeTax: number | null = null;
  if (input.tariffBeforeTax !== null && input.tariffBeforeTax !== undefined && input.tariffBeforeTax !== "") {
    tariffBeforeTax = Number(input.tariffBeforeTax);
    if (!Number.isInteger(tariffBeforeTax) || tariffBeforeTax <= 0 || tariffBeforeTax > 200000) {
      return { ok: false, message: "Tariff before tax must be a whole number of rupees." };
    }
    if (pricePerNight == null || !tariffAgrees(pricePerNight, tariffBeforeTax)) {
      return { ok: false, message: "The nightly rate does not match that tariff at 5% or 18%." };
    }
  }

  const roomsIn = Array.isArray(input.rooms) ? input.rooms : [];
  const rooms: ListingRoom[] = [];
  for (let i = 0; i < roomsIn.length; i += 1) {
    const room = asRoom(roomsIn[i], i);
    if (!room) return { ok: false, message: "Each room needs a name, a bed, and how many it sleeps." };
    if (rooms.some((existing) => existing.id === room.id)) return { ok: false, message: "Two rooms share a name." };
    rooms.push(room);
  }

  const policy = input.policies && typeof input.policies === "object" ? (input.policies as Record<string, unknown>) : {};
  const checkIn = typeof policy.checkIn === "string" && TIME_RE.test(policy.checkIn) ? policy.checkIn : DEFAULT_POLICIES.checkIn;
  const checkOut = typeof policy.checkOut === "string" && TIME_RE.test(policy.checkOut) ? policy.checkOut : DEFAULT_POLICIES.checkOut;
  const smoking: SmokingPolicy = policy.smoking === "designated" ? "designated" : "no";
  const pets: PetsPolicy = policy.pets === "yes" || policy.pets === "on-request" ? policy.pets : "no";

  return {
    ok: true,
    value: {
      name,
      category,
      legalName,
      deskEmail,
      phoneE164: phoneRaw,
      addr1,
      city,
      province: province || "Odisha",
      postalCode,
      latitude,
      longitude,
      pricePerNight,
      tariffBeforeTax,
      gstin,
      formIii: input.formIii === true,
      includes: asInclude(input.includes),
      rooms,
      policies: { checkIn, checkOut, smoking, pets },
    },
  };
}

export function propertyPhotoCount(photos: readonly ListingPhoto[]): number {
  return photos.filter((photo) => !photo.roomId).length;
}

export function roomReadyCount(rooms: readonly ListingRoom[], photos: readonly ListingPhoto[]): number {
  return rooms.filter((room) => {
    const frames = photos.filter((photo) => photo.roomId === room.id);
    const bathroom = frames.some((photo) => photo.tag === "Bathroom") || photos.some((photo) => !photo.roomId && photo.tag === "Bathroom");
    return frames.length >= 4 && bathroom;
  }).length;
}

/** Counts for the desk. Missing identity fields are named. This does not block a save. */
export function readinessLine(facts: Pick<StayFacts, "addr1" | "city" | "province" | "postalCode" | "country" | "phoneE164" | "rooms" | "photos">): string {
  const photos = propertyPhotoCount(facts.photos);
  const roomsReady = roomReadyCount(facts.rooms, facts.photos);
  const parts = [`Photos ${photos}/10`, `Rooms ${roomsReady}/${Math.max(facts.rooms.length, 1)}`];
  const address = Boolean(facts.addr1 && facts.city && facts.province && facts.postalCode && facts.country);
  if (!address) parts.push("Address");
  if (!facts.phoneE164) parts.push("Phone");
  return parts.join(" · ");
}

export function bookableMissing(facts: StayFacts, isNew: boolean): string[] {
  const missing: string[] = [];
  if (facts.name.trim().length < 2) missing.push("name");
  if (!LISTING_CATEGORIES.includes(facts.category)) missing.push("category");
  if (facts.country !== "IN") missing.push("country");
  if (isNew) {
    if (!facts.addr1.trim()) missing.push("street");
    if (!pinCodeOk(facts.postalCode)) missing.push("pin");
    if (!LISTING_CITIES.includes(facts.city as (typeof LISTING_CITIES)[number])) missing.push("city");
    if (!facts.deskEmail || facts.deskEmail === "tripweavedesk@gmail.com") missing.push("email");
    if (facts.latitude == null || facts.longitude == null || !pinInBox(facts.latitude, facts.longitude)) missing.push("pin-map");
  }
  if (!facts.province.trim()) missing.push("state");
  if (!facts.phoneE164 || !isAcceptablePhone(facts.phoneE164)) missing.push("phone");
  if (facts.pricePerNight == null) missing.push("rate");
  if (facts.rooms.length < 2) missing.push("rooms");
  if (facts.rooms[0] && facts.rooms[0].deltaPerNight !== 0) missing.push("base-room");
  if (propertyPhotoCount(facts.photos) < 1) missing.push("property-photo");
  for (const room of facts.rooms) {
    if (!facts.photos.some((photo) => photo.roomId === room.id)) missing.push(`room-photo:${room.id}`);
  }
  if (facts.timezone !== "Asia/Kolkata") missing.push("timezone");
  if (facts.currency !== "INR") missing.push("currency");
  return missing;
}

export function blankFacts(packageId: string, name: string): StayFacts {
  return {
    packageId,
    name,
    category: "Hotel",
    legalName: "",
    deskEmail: "",
    phoneE164: "",
    addr1: "",
    city: "",
    province: "Odisha",
    postalCode: "",
    country: "IN",
    latitude: null,
    longitude: null,
    timezone: "Asia/Kolkata",
    currency: "INR",
    pricePerNight: null,
    tariffBeforeTax: null,
    gstin: "",
    formIii: false,
    includes: [],
    rooms: [],
    policies: defaultPolicies(),
    status: "draft",
    parentPackageId: null,
    photos: [],
  };
}
