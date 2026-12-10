import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { setStayFacts } from "@/lib/catalog-store";
import { PACKAGES } from "@/lib/packages";
import { hasCatalogPin } from "@/lib/places";
import { deskTokenHash, packageIdsForDeskToken } from "@/lib/server/desk-auth";
import { getSupabaseAdmin } from "@/lib/supabase/server";
import { isSupabaseConfigured, supabaseUrl } from "@/lib/supabase/env";
import { SUPABASE_WRITE_GATE } from "@/lib/supabase/write-gate";
import {
  PHOTO_TAGS,
  blankFacts,
  bookableMissing,
  deskMayWrite,
  listingId,
  normalizeListing,
  pinInBox,
  photoBytesOk,
  photoPixelsOk,
  readImageSize,
  type ListingPhoto,
  type ListingStatus,
  type PhotoTag,
  type StayFacts,
  type StayPolicies,
} from "@/lib/stay-listing";

const PHOTO_TYPES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

function randomHex(size: number): string {
  const bytes = new Uint8Array(size);
  crypto.getRandomValues(bytes);
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function randomKey(): string {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/g, "");
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function policiesOf(value: unknown): StayPolicies {
  const row = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const pets = row.pets === "yes" || row.pets === "on-request" ? row.pets : "no";
  return {
    checkIn: typeof row.checkIn === "string" ? row.checkIn : "14:00",
    checkOut: typeof row.checkOut === "string" ? row.checkOut : "12:00",
    smoking: row.smoking === "designated" ? "designated" : "no",
    pets,
  };
}

function asFacts(value: unknown): StayFacts | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const packageId = typeof row.packageId === "string" ? row.packageId : "";
  if (!packageId) return null;
  const base = blankFacts(packageId, typeof row.name === "string" ? row.name : packageId);
  const rooms = Array.isArray(row.rooms) ? row.rooms : [];
  const photos = Array.isArray(row.photos) ? row.photos : [];
  const status: ListingStatus =
    row.status === "catalog" || row.status === "published" || row.status === "draft" ? row.status : "draft";
  return {
    ...base,
    name: typeof row.name === "string" ? row.name : base.name,
    category: (row.category as StayFacts["category"]) || "Hotel",
    legalName: typeof row.legalName === "string" ? row.legalName : "",
    deskEmail: typeof row.deskEmail === "string" ? row.deskEmail : "",
    phoneE164: typeof row.phoneE164 === "string" ? row.phoneE164 : "",
    addr1: typeof row.addr1 === "string" ? row.addr1 : "",
    city: typeof row.city === "string" ? row.city : "",
    province: typeof row.province === "string" ? row.province : "Odisha",
    postalCode: typeof row.postalCode === "string" ? row.postalCode : "",
    country: typeof row.country === "string" ? row.country : "IN",
    latitude: typeof row.latitude === "number" ? row.latitude : null,
    longitude: typeof row.longitude === "number" ? row.longitude : null,
    pricePerNight: typeof row.pricePerNight === "number" ? row.pricePerNight : null,
    tariffBeforeTax: typeof row.tariffBeforeTax === "number" ? row.tariffBeforeTax : null,
    gstin: typeof row.gstin === "string" ? row.gstin : "",
    formIii: row.formIii === true,
    includes: Array.isArray(row.includes) ? (row.includes as StayFacts["includes"]) : [],
    rooms: rooms as StayFacts["rooms"],
    policies: policiesOf(row.policies),
    status,
    parentPackageId: typeof row.parentPackageId === "string" ? row.parentPackageId : null,
    photos: photos as ListingPhoto[],
  };
}

async function rpc(name: string, payload: Record<string, unknown>) {
  const sb = getSupabaseAdmin();
  if (!sb || !isSupabaseConfigured()) return { data: null, error: { message: "Listing storage is not connected." } };
  return sb.rpc(name, { p_gate: SUPABASE_WRITE_GATE, p_payload: payload });
}

async function readFacts(payload: Record<string, unknown>): Promise<StayFacts[] | null> {
  const { data, error } = await rpc("tw_list_stay_facts", payload);
  if (error || !Array.isArray(data)) return null;
  return data.map(asFacts).filter((row): row is StayFacts => Boolean(row));
}

export async function packagesForDeskToken(token: string): Promise<string[]> {
  const envIds = packageIdsForDeskToken(token);
  const { data, error } = await rpc("tw_desk_packages", {
    token_hash: deskTokenHash(token),
    parents: envIds,
  });
  const extra = !error && Array.isArray(data) ? data.filter((id): id is string => typeof id === "string") : [];
  return [...new Set([...envIds, ...extra])];
}

export async function assertListingAccess(token: string, packageId: string): Promise<StayFacts | null> {
  const open = await packagesForDeskToken(token);
  const rows = (await readFacts({ package_id: packageId })) ?? [];
  const current = rows[0] ?? null;
  if (!deskMayWrite(open, packageId, current?.parentPackageId ?? null)) {
    throw new Error("Desk access denied for this property.");
  }
  return current;
}

export async function loadPropertyFacts(packageId: string): Promise<StayFacts | null> {
  const rows = await readFacts({ package_id: packageId, public: true });
  return rows?.[0] ?? null;
}

export async function ensurePublicStayFacts(): Promise<void> {
  const rows = await readFacts({ public: true });
  if (rows) setStayFacts(rows);
}

function isCatalogStay(packageId: string): boolean {
  return PACKAGES.some((pkg) => pkg.id === packageId) || hasCatalogPin(packageId);
}

function payloadOf(facts: StayFacts) {
  return {
    package_id: facts.packageId,
    name: facts.name,
    category: facts.category,
    legal_name: facts.legalName,
    desk_email: facts.deskEmail,
    phone_e164: facts.phoneE164,
    addr1: facts.addr1,
    city: facts.city,
    province: facts.province,
    postal_code: facts.postalCode,
    country: "IN",
    latitude: facts.latitude,
    longitude: facts.longitude,
    price_per_night: facts.pricePerNight,
    tariff_before_tax: facts.tariffBeforeTax,
    gstin: facts.gstin,
    form_iii: facts.formIii,
    includes: facts.includes,
    rooms: facts.rooms,
    policies: facts.policies,
    status: facts.status,
    parent_package_id: facts.parentPackageId,
  };
}

async function writeStatus(packageId: string, status: ListingStatus) {
  await rpc("tw_set_stay_status", { package_id: packageId, status });
}

const saveSchema = z.object({
  deskToken: z.string().min(1).max(200),
  packageId: z.string().min(1).max(80),
  listing: z.record(z.string(), z.unknown()),
});

export const loadStayFacts = createServerFn({ method: "GET" }).handler(async (): Promise<StayFacts[]> => {
  // Every visitor gets this list. The reservation email is where desk notices go, so it stays on the server.
  return ((await readFacts({ public: true })) ?? []).map((row) => ({ ...row, deskEmail: "" }));
});

export const deskLoadListing = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z.object({ deskToken: z.string().min(1).max(200), packageId: z.string().min(1).max(80) }).parse(data),
  )
  .handler(async ({ data }) => {
    const current = await assertListingAccess(data.deskToken, data.packageId);
    return current;
  });

export const deskSaveListing = createServerFn({ method: "POST" })
  .validator((data: unknown) => saveSchema.parse(data))
  .handler(async ({ data }) => {
    const current = await assertListingAccess(data.deskToken, data.packageId);
    const parsed = normalizeListing(data.listing);
    if (!parsed.ok) return { ok: false as const, message: parsed.message };
    const catalog = isCatalogStay(data.packageId);
    const next = blankFacts(data.packageId, parsed.value.name);
    const latitude = catalog ? current?.latitude ?? null : parsed.value.latitude ?? current?.latitude ?? null;
    const longitude = catalog ? current?.longitude ?? null : parsed.value.longitude ?? current?.longitude ?? null;
    if (!catalog && (latitude == null || longitude == null || !pinInBox(latitude, longitude))) {
      return { ok: false as const, message: "That pin is outside Puri, Konark, and Satapada." };
    }
    const draft: StayFacts = {
      ...next,
      ...parsed.value,
      packageId: data.packageId,
      latitude: catalog ? null : latitude,
      longitude: catalog ? null : longitude,
      country: "IN",
      timezone: "Asia/Kolkata",
      currency: "INR",
      photos: current?.photos ?? [],
      status: catalog ? "catalog" : current?.status ?? "draft",
      parentPackageId: current?.parentPackageId ?? null,
    };
    if (!catalog) {
      draft.status = bookableMissing(draft, true).length ? "draft" : "published";
    }
    const saved = await rpc("tw_save_stay_facts", payloadOf(draft));
    if (saved.error) {
      const message = saved.error.message.includes("room_booked")
        ? "A future stay still uses that room."
        : saved.error.message;
      return { ok: false as const, message };
    }
    await ensurePublicStayFacts();
    return { ok: true as const, status: draft.status, facts: draft };
  });

export const deskAddStay = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z
      .object({
        deskToken: z.string().min(1).max(200),
        parentPackageId: z.string().min(1).max(80),
        name: z.string().min(2).max(120),
        latitude: z.number(),
        longitude: z.number(),
      })
      .parse(data),
  )
  .handler(async ({ data }) => {
    await assertListingAccess(data.deskToken, data.parentPackageId);
    if (!pinInBox(data.latitude, data.longitude)) {
      return { ok: false as const, message: "That pin is outside Puri, Konark, and Satapada." };
    }
    const taken = new Set(PACKAGES.map((pkg) => pkg.id));
    let packageId = "";
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const suffix = randomHex(3);
      const candidate = listingId(data.name, suffix);
      if (!taken.has(candidate)) {
        packageId = candidate;
        break;
      }
    }
    if (!packageId) return { ok: false as const, message: "Could not reserve a stay id." };
    const deskKey = randomKey();
    const facts = blankFacts(packageId, data.name.trim());
    facts.latitude = data.latitude;
    facts.longitude = data.longitude;
    facts.parentPackageId = data.parentPackageId;
    facts.status = "draft";
    const saved = await rpc("tw_save_stay_facts", payloadOf(facts));
    if (saved.error) return { ok: false as const, message: saved.error.message };
    const keyed = await rpc("tw_save_desk_key", { package_id: packageId, token_hash: deskTokenHash(deskKey) });
    if (keyed.error) return { ok: false as const, message: keyed.error.message };
    return { ok: true as const, packageId, deskKey };
  });

const prepareSchema = z.object({
  deskToken: z.string().min(1).max(200),
  packageId: z.string().min(1).max(80),
  contentType: z.string().max(40),
  bytes: z.number().int().positive(),
  roomId: z.string().max(40).optional(),
  tag: z.string().max(40),
});

export const deskPreparePhoto = createServerFn({ method: "POST" })
  .validator((data: unknown) => prepareSchema.parse(data))
  .handler(async ({ data }) => {
    await assertListingAccess(data.deskToken, data.packageId);
    const ext = PHOTO_TYPES[data.contentType];
    if (!ext) return { ok: false as const, message: "Use a JPEG, PNG, or WebP." };
    if (!photoBytesOk(data.bytes)) return { ok: false as const, message: "That photo is over 10 MB." };
    if (!PHOTO_TAGS.includes(data.tag as PhotoTag)) return { ok: false as const, message: "Pick a photo tag." };
    const folder = data.roomId ? `${data.packageId}/rooms` : data.packageId;
    const objectPath = `${folder}/${data.roomId || "property"}-${randomHex(4)}.${ext}`;
    const sb = getSupabaseAdmin();
    if (!sb) return { ok: false as const, message: "Listing storage is not connected." };
    const signed = await sb.storage.from("stay-photos").createSignedUploadUrl(objectPath);
    if (signed.error || !signed.data) return { ok: false as const, message: signed.error?.message ?? "Could not start the upload." };
    return { ok: true as const, path: objectPath, signedUrl: signed.data.signedUrl, token: signed.data.token };
  });

function publicPhotoUrl(objectPath: string): string {
  return `${supabaseUrl()}/storage/v1/object/public/stay-photos/${objectPath}`;
}

export const deskCommitPhoto = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z
      .object({
        deskToken: z.string().min(1).max(200),
        packageId: z.string().min(1).max(80),
        path: z.string().min(1).max(200),
        roomId: z.string().max(40).optional(),
        tag: z.string().max(40),
      })
      .parse(data),
  )
  .handler(async ({ data }) => {
    const current = await assertListingAccess(data.deskToken, data.packageId);
    if (!data.path.startsWith(`${data.packageId}/`)) return { ok: false as const, message: "That photo is for a different stay." };
    if (!PHOTO_TAGS.includes(data.tag as PhotoTag)) return { ok: false as const, message: "Pick a photo tag." };
    const sb = getSupabaseAdmin();
    if (!sb) return { ok: false as const, message: "Listing storage is not connected." };
    const downloaded = await sb.storage.from("stay-photos").download(data.path);
    if (downloaded.error || !downloaded.data) return { ok: false as const, message: "The photo did not upload." };
    const bytes = new Uint8Array(await downloaded.data.arrayBuffer());
    if (!photoBytesOk(bytes.byteLength)) return { ok: false as const, message: "That photo is over 10 MB." };
    const size = readImageSize(bytes);
    if (!size || !photoPixelsOk(size.width, size.height)) {
      return { ok: false as const, message: "Use a photo at least 1024 pixels on the long side and 683 on the short side." };
    }
    const hash = await sha256Hex(bytes);
    const url = publicPhotoUrl(data.path);
    const saved = await rpc("tw_save_stay_photo", {
      package_id: data.packageId,
      room_id: data.roomId ?? "",
      tag: data.tag,
      path: url,
      display_path: url,
      width: size.width,
      height: size.height,
      bytes: bytes.byteLength,
      sha256: hash,
    });
    if (saved.error) return { ok: false as const, message: saved.error.message };
    if (current && !isCatalogStay(data.packageId)) {
      const photos = [
        ...current.photos,
        {
          path: url,
          displayPath: url,
          roomId: data.roomId || null,
          tag: data.tag as PhotoTag,
          width: size.width,
          height: size.height,
          sha256: hash,
        },
      ];
      const status = bookableMissing({ ...current, photos }, true).length ? "draft" : "published";
      if (status !== current.status) await writeStatus(data.packageId, status);
    }
    await ensurePublicStayFacts();
    return { ok: true as const, url };
  });
