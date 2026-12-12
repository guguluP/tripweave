/**
 * Desk portal server functions: allotment, stop-sell, transitions.
 * Auth: per-property TW_DESK_TOKENS (preferred) or signed-in partner email (no email:*).
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getSupabaseAdmin } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { SUPABASE_WRITE_GATE } from "@/lib/supabase/write-gate";
import { assertPartnerStay } from "@/lib/server/partner";
import { packageIdsForPartner } from "@/lib/partner-access";
import { assertDeskTokenForPackage, verifyDeskAction } from "@/lib/server/desk-auth";
import { packagesForDeskToken } from "@/lib/server/stay-listing";
import { allowRequest, requestCoolingDown } from "@/lib/server/rate-limit";
import {
  listAllotment,
  listStopSell,
  setNightUnits,
  setStopSell,
  type NightAllotment,
  type StopSellRow,
} from "@/lib/allotment-store";
import { bookedOnNight, todayIso } from "@/lib/inventory";
import { isRealIsoDate } from "@/lib/check-in";
import { getPackage } from "@/lib/packages";
import { refreshStayInventory } from "@/lib/server/occupancy";
import { getSql } from "@/lib/db";
import { readMeta } from "@/lib/booking-meta";
import { loadForeignRegister, type ForeignGuestRow } from "@/lib/server/guest-arrivals";
import { notifyGuestCheckedIn, notifyGuestConfirmed } from "@/lib/server/desk-notify";
import { isDurableDbError, markDurableDbFailed, shouldSkipNeon } from "@/lib/server/db-fallback";

export type DeskOpsBooking = {
  id: number;
  packageId: string;
  packageName: string;
  checkIn: string;
  nights: number;
  travelers: number;
  payerName: string;
  status: string;
  confirmationCode: string;
  amountInr: number;
  guestEmail?: string | null;
  opsFlaggedAt?: string | null;
};

async function assertDeskAccess(packageId: string, deskToken?: string) {
  if (deskToken) {
    const open = await packagesForDeskToken(deskToken);
    if (open.includes(packageId) || assertDeskTokenForPackage(deskToken, packageId)) return { via: "token" as const };
  }
  try {
    await assertPartnerStay(packageId);
    return { via: "email" as const };
  } catch {
    throw new Error("Desk access denied for this property.");
  }
}

const rangeSchema = z.object({
  packageId: z.string().min(1).max(80),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  deskToken: z.string().max(200).optional(),
});

const DESK_KEY_MISSES = 10;
const DESK_KEY_WINDOW_MS = 15 * 60_000;

/** Wrong desk keys are counted per IP. A key that opens a hotel does not count. */
async function openDeskToken(token: string): Promise<{ ids: string[]; limited: boolean }> {
  const trimmed = token.trim();
  if (!trimmed) return { ids: [], limited: false };
  if (requestCoolingDown("desk-key-miss", DESK_KEY_MISSES)) return { ids: [], limited: true };
  const ids = await packagesForDeskToken(trimmed);
  if (ids.length > 0) return { ids, limited: false };
  const allowed = allowRequest("desk-key-miss", DESK_KEY_MISSES, DESK_KEY_WINDOW_MS);
  return { ids: [], limited: !allowed };
}

export const deskResolvePackages = createServerFn({ method: "POST" })
  .validator((data: unknown) => z.object({ deskToken: z.string().max(200).optional() }).parse(data))
  .handler(async ({ data }): Promise<{ ids: string[]; limited: boolean }> => {
    if (data.deskToken) return openDeskToken(data.deskToken);
    const { getSessionUser } = await import("@/lib/auth/verify.server");
    const user = await getSessionUser();
    if (!user?.email) return { ids: [], limited: false };
    return { ids: packageIdsForPartner(user.email), limited: false };
  });

export const deskListBookings = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z.object({ packageId: z.string().min(1).max(80), deskToken: z.string().max(200).optional() }).parse(data),
  )
  .handler(async ({ data }): Promise<DeskOpsBooking[]> => {
    await assertDeskAccess(data.packageId, data.deskToken);
    if (isSupabaseConfigured()) {
      const sb = getSupabaseAdmin();
      if (sb) {
        const { data: rows, error } = await sb.rpc("tw_desk_bookings", {
          p_gate: SUPABASE_WRITE_GATE,
          p_package: data.packageId,
        });
        if (!error && Array.isArray(rows)) return rows as DeskOpsBooking[];
      }
      return [];
    }
    if (!shouldSkipNeon()) {
      // DATABASE_URL (Postgres) store: the stays live in SQL.
      try {
        const { pgDeskBookings } = await import("@/lib/server/desk-pg");
        return await pgDeskBookings(data.packageId);
      } catch (err) {
        if (isDurableDbError(err)) markDurableDbFailed(err);
        else console.error("[desk] list bookings", err);
      }
    }
    return [];
  });

export const deskForeignRegister = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z.object({ packageId: z.string().min(1).max(80), deskToken: z.string().max(200).optional() }).parse(data),
  )
  .handler(async ({ data }): Promise<ForeignGuestRow[]> => {
    await assertDeskAccess(data.packageId, data.deskToken);
    return loadForeignRegister(data.packageId);
  });

export const deskListAllotment = createServerFn({ method: "POST" })
  .validator((data: unknown) => rangeSchema.parse(data))
  .handler(async ({ data }): Promise<NightAllotment[]> => {
    await assertDeskAccess(data.packageId, data.deskToken);
    if (isSupabaseConfigured()) {
      const sb = getSupabaseAdmin();
      if (sb) {
        const { data: rows, error } = await sb.rpc("tw_list_allotment", {
          p_gate: SUPABASE_WRITE_GATE,
          p_payload: { package_id: data.packageId, from: data.from, to: data.to },
        });
        if (!error && Array.isArray(rows)) return rows as NightAllotment[];
      }
    }
    return listAllotment().filter(
      (r) => r.packageId === data.packageId && r.night >= data.from && r.night <= data.to,
    );
  });

export const deskListStopSell = createServerFn({ method: "POST" })
  .validator((data: unknown) => rangeSchema.parse(data))
  .handler(async ({ data }): Promise<StopSellRow[]> => {
    await assertDeskAccess(data.packageId, data.deskToken);
    if (isSupabaseConfigured()) {
      const sb = getSupabaseAdmin();
      if (sb) {
        const { data: rows, error } = await sb.rpc("tw_list_stop_sell", {
          p_gate: SUPABASE_WRITE_GATE,
          p_payload: { package_id: data.packageId, from: data.from, to: data.to },
        });
        if (!error && Array.isArray(rows)) return rows as StopSellRow[];
      }
    }
    return listStopSell().filter(
      (r) => r.packageId === data.packageId && r.night >= data.from && r.night <= data.to,
    );
  });

/** A desk edit must name a real calendar night and, when given, a room this stay sells. */
function deskEditRefusal(packageId: string, night: string, roomId?: string): string | null {
  if (!isRealIsoDate(night)) return "That date doesn't exist.";
  if (night < todayIso()) return "That night has already passed.";
  if (roomId) {
    const pkg = getPackage(packageId);
    if (!pkg?.rooms.some((room) => room.id === roomId)) return "That room is not on this stay.";
  }
  return null;
}

const allotmentSchema = z.object({
  packageId: z.string().min(1).max(80),
  roomId: z.string().min(1).max(80),
  night: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  units: z.number().int().min(0).max(200),
  deskToken: z.string().max(200).optional(),
});

export const deskSetAllotment = createServerFn({ method: "POST" })
  .validator((data: unknown) => allotmentSchema.parse(data))
  .handler(async ({ data }) => {
    await assertDeskAccess(data.packageId, data.deskToken);
    const refused = deskEditRefusal(data.packageId, data.night, data.roomId);
    if (refused) return { ok: false as const, message: refused };
    const loaded = await refreshStayInventory(data.packageId, data.night, data.night).catch(() => ({
      ok: false as const,
      holds: [],
    }));
    if (!loaded.ok) {
      return { ok: false as const, message: "Could not check stays already booked for this night. Units were not changed." };
    }
    const booked = bookedOnNight(data.packageId, data.roomId, data.night);
    if (data.units < booked) {
      return {
        ok: false as const,
        message: `${booked} ${booked === 1 ? "stay is" : "stays are"} already booked for this room on ${data.night}. Those stays stay as they are. Set at least ${booked} units.`,
      };
    }
    const payload = {
      package_id: data.packageId,
      room_id: data.roomId,
      night: data.night,
      units: data.units,
      updated_by: "desk",
    };
    if (isSupabaseConfigured()) {
      const sb = getSupabaseAdmin();
      if (sb) {
        const { error } = await sb.rpc("tw_set_allotment", {
          p_gate: SUPABASE_WRITE_GATE,
          p_payload: payload,
        });
        if (error) {
          const below = error.message.match(/below_booked:(\d+)/);
          if (below) {
            const already = Number(below[1]);
            return {
              ok: false as const,
              message: `${already} ${already === 1 ? "stay is" : "stays are"} already booked for this room on ${data.night}. Those stays stay as they are. Set at least ${already} units.`,
            };
          }
          return { ok: false as const, message: error.message };
        }
      }
    } else if (!shouldSkipNeon()) {
      try {
        const sql = await getSql();
        await sql`select tw_set_allotment(${JSON.stringify(payload)}::jsonb)`;
      } catch (err) {
        if (isDurableDbError(err)) markDurableDbFailed(err);
        // fall through to memory
      }
    }
    setNightUnits({
      packageId: data.packageId,
      roomId: data.roomId,
      night: data.night,
      units: data.units,
    });
    return { ok: true as const };
  });

const stopSellSchema = z.object({
  packageId: z.string().min(1).max(80),
  roomId: z.string().max(80).optional(),
  night: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  closed: z.boolean(),
  reason: z.string().max(200).optional(),
  deskToken: z.string().max(200).optional(),
});

export const deskSetStopSell = createServerFn({ method: "POST" })
  .validator((data: unknown) => stopSellSchema.parse(data))
  .handler(async ({ data }) => {
    await assertDeskAccess(data.packageId, data.deskToken);
    const refused = deskEditRefusal(data.packageId, data.night, data.roomId || undefined);
    if (refused) return { ok: false as const, message: refused };
    const payload = {
      package_id: data.packageId,
      room_id: data.roomId ?? "",
      night: data.night,
      closed: data.closed,
      reason: data.reason ?? "",
      updated_by: "desk",
    };
    if (isSupabaseConfigured()) {
      const sb = getSupabaseAdmin();
      if (sb) {
        const { error } = await sb.rpc("tw_set_stop_sell", {
          p_gate: SUPABASE_WRITE_GATE,
          p_payload: payload,
        });
        if (error) return { ok: false as const, message: error.message };
      }
    } else if (!shouldSkipNeon()) {
      try {
        const sql = await getSql();
        await sql`select tw_set_stop_sell(${JSON.stringify(payload)}::jsonb)`;
      } catch (err) {
        if (isDurableDbError(err)) markDurableDbFailed(err);
      }
    }
    setStopSell(
      {
        packageId: data.packageId,
        roomId: data.roomId ?? "",
        night: data.night,
        reason: data.reason,
      },
      data.closed,
    );
    return { ok: true as const };
  });

const transitionSchema = z.object({
  id: z.number().int().positive(),
  packageId: z.string().min(1).max(80),
  action: z.enum(["desk_confirm", "desk_decline", "check_in"]),
  note: z.string().max(400).optional(),
  deskToken: z.string().max(200).optional(),
});

/** Used when tw_desk_transition was never created. Aligns with SQL: desk_confirmed / checked_in. */
export async function transitionBookingRow(
  sb: NonNullable<ReturnType<typeof getSupabaseAdmin>>,
  input: {
    id: number;
    packageId: string;
    action: "desk_confirm" | "desk_decline" | "check_in";
    note?: string;
    refundId?: string | null;
    refundAmount?: number;
  },
) {
  const { data: row, error: readError } = await sb
    .from("bookings")
    .select("id,status,swaps")
    .eq("id", input.id)
    .eq("package_id", input.packageId)
    .maybeSingle();
  if (readError) return { ok: false as const, message: readError.message };
  if (!row) return { ok: false as const, message: "That stay was not found." };
  const status = String(row.status);
  const now = new Date().toISOString();
  let next = "";
  const stamp: Record<string, string> = {};
  if (input.action === "desk_confirm") {
    if (status !== "paid") return { ok: false as const, message: "That stay is not waiting for this action." };
    next = "desk_confirmed";
    stamp.desk_confirmed_at = now;
  } else if (input.action === "desk_decline") {
    if (status !== "paid" && status !== "refund_pending" && status !== "cancelled") {
      return { ok: false as const, message: "That stay is not waiting for this action." };
    }
    next = input.refundId ? "refunded" : status === "refund_pending" ? "refund_pending" : "cancelled";
  } else if (status !== "desk_confirmed" && status !== "confirmed") {
    return { ok: false as const, message: "That stay is not waiting for this action." };
  } else {
    next = "checked_in";
    stamp.checked_in_at = now;
  }
  const swaps =
    row.swaps && typeof row.swaps === "object" && !Array.isArray(row.swaps)
      ? (row.swaps as Record<string, unknown>)
      : {};
  const { error } = await sb
    .from("bookings")
    .update({
      status: next,
      ops_flagged_at: null,
      ...stamp,
      swaps: {
        ...swaps,
        deskNote: input.note ?? "",
        deskAction: input.action,
        deskAt: now,
        ...(input.refundId
          ? { refundId: input.refundId, refundAmount: input.refundAmount ?? 0, refundedAt: now }
          : {}),
      },
    })
    .eq("id", input.id)
    .eq("package_id", input.packageId);
  if (error) return { ok: false as const, message: error.message };
  return { ok: true as const, status: next };
}

/** Hotel declined: refund after the row left paid (cancelled / refund_pending). */
async function refundDeskCancellation(
  sb: NonNullable<ReturnType<typeof getSupabaseAdmin>>,
  input: { id: number; packageId: string },
) {
  const { data: row, error } = await sb
    .from("bookings")
    .select("id,status,amount_inr,payment_ref,payment_method,user_id")
    .eq("id", input.id)
    .eq("package_id", input.packageId)
    .maybeSingle();
  if (error) return { ok: false as const, message: error.message };
  if (!row) return { ok: false as const, message: "That stay was not found." };
  const status = String(row.status);
  // Decline path transitions first; accept cancelled / refund_pending / legacy paid.
  if (status !== "cancelled" && status !== "refund_pending" && status !== "paid" && status !== "refunded") {
    return { ok: false as const, message: "That stay is not waiting for this action." };
  }
  const amountInr = Number(row.amount_inr) || 0;
  const ref = String(row.payment_ref ?? "");
  const method = String(row.payment_method ?? "");
  if (method !== "razorpay" || !ref.startsWith("pay_") || amountInr <= 0) {
    return { ok: true as const, refundId: null, amountInr: 0 };
  }
  const { fetchRazorpayPayment, refundRazorpayPayment } = await import("@/lib/server/razorpay");
  const payment = await fetchRazorpayPayment(ref);
  const already = (payment?.amountRefundedPaise ?? 0) >= Math.round(amountInr * 100);
  let refundId = already ? "already_refunded" : "";
  if (!already) {
    const refunded = await refundRazorpayPayment(ref, amountInr);
    if (!refunded.ok) return { ok: false as const, message: refunded.message };
    refundId = refunded.refundId;
  }
  const userId = String(row.user_id ?? "");
  if (userId) {
    const { persistRefundIntent } = await import("@/lib/server/payment-ops");
    await persistRefundIntent({
      id: `refund_${userId}_${input.id}`,
      userId,
      bookingId: input.id,
      paymentRef: ref,
      amountInr,
      status: "gateway_done",
      refundId,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
  }
  return { ok: true as const, refundId, amountInr };
}

async function runTransition(input: {
  id: number;
  packageId: string;
  action: "desk_confirm" | "desk_decline" | "check_in";
  note?: string;
}) {
  const payload = {
    id: input.id,
    package_id: input.packageId,
    action: input.action,
    note: input.note ?? "",
  };
  if (isSupabaseConfigured()) {
    const sb = getSupabaseAdmin();
    if (!sb) return { ok: false as const, message: "Database not connected." };

    // Confirm / check-in: transition only (mail after). Decline: status first, then refund.
    const { data: result, error } = await sb.rpc("tw_desk_transition", {
      p_gate: SUPABASE_WRITE_GATE,
      p_payload: payload,
    });
    let status = (result as { status?: string } | null)?.status;
    if (error) {
      if (!/schema cache|could not find the function|PGRST202/i.test(error.message)) {
        const msg = error.message.includes("not_open")
          ? "That stay is not waiting for this action."
          : error.message;
        return { ok: false as const, message: msg };
      }
      const saved = await transitionBookingRow(sb, input);
      if (!saved.ok) return saved;
      status = saved.status;
    }

    const { action } = input;
    if (action === "desk_confirm" || action === "check_in") {
      await mailGuestAfterDesk({ id: input.id, packageId: input.packageId, action });
      return { ok: true as const, status: status ?? (action === "check_in" ? "checked_in" : "desk_confirmed") };
    }

    // desk_decline: row is cancelled (or refund_pending). Refund next; never leave paid+refunded.
    const refund = await refundDeskCancellation(sb, input);
    if (!refund.ok) {
      // Status already left paid; queue the refund so cron/resume can finish.
      const { data: row } = await sb
        .from("bookings")
        .select("user_id,payment_ref,amount_inr")
        .eq("id", input.id)
        .eq("package_id", input.packageId)
        .maybeSingle();
      const userId = String(row?.user_id ?? "");
      const ref = String(row?.payment_ref ?? "");
      const amountInr = Number(row?.amount_inr) || 0;
      if (userId && ref.startsWith("pay_")) {
        const { persistRefundIntent } = await import("@/lib/server/payment-ops");
        await persistRefundIntent({
          id: `refund_${userId}_${input.id}`,
          userId,
          bookingId: input.id,
          paymentRef: ref,
          amountInr,
          status: "pending",
          refundId: undefined,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
        await sb
          .from("bookings")
          .update({ status: "refund_pending" })
          .eq("id", input.id)
          .eq("package_id", input.packageId)
          .eq("status", "cancelled");
      }
      return {
        ok: true as const,
        status: "refund_pending",
        message: `Declined. The stay is closed; automatic refund failed and is queued. ${refund.message}`,
      };
    }
    const refundId = refund.refundId;
    const refundAmount = refund.amountInr;
    if (refundId) {
      const saved = await transitionBookingRow(sb, {
        ...input,
        refundId,
        refundAmount,
      });
      if (!saved.ok) {
        // Money moved; keep gateway_done intent and surface refund_pending so resume can apply.
        await sb
          .from("bookings")
          .update({ status: "refund_pending" })
          .eq("id", input.id)
          .eq("package_id", input.packageId);
        return {
          ok: true as const,
          status: "refund_pending",
          message: `Declined. ₹${refundAmount.toLocaleString("en-IN")} was sent back; stay status will catch up shortly.`,
        };
      }
      return {
        ok: true as const,
        status: "refunded",
        message: `Declined. ₹${refundAmount.toLocaleString("en-IN")} will return to the original payment.`,
      };
    }
    return { ok: true as const, status: status ?? "cancelled" };
  }
  if (!shouldSkipNeon()) {
    try {
      const { pgDeskTransition } = await import("@/lib/server/desk-pg");
      const result = await pgDeskTransition(payload);
      if (!result.ok) return result;
      if (input.action === "desk_decline" && result.status === "cancelled") {
        // The hotel said no: send the guest's money back (Postgres store; Supabase does this above).
        const { pgRefundDeclinedStay } = await import("@/lib/server/desk-pg");
        return await pgRefundDeclinedStay(input);
      }
      return { ok: true as const, status: result.status };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (isDurableDbError(err)) markDurableDbFailed(err);
      const { deskTransitionErrorMessage } = await import("@/lib/server/desk-pg");
      return { ok: false as const, message: deskTransitionErrorMessage(message) };
    }
  }
  return { ok: false as const, message: "Desk transition needs the database." };
}

function swapRecord(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === "string") out[key] = value;
    else if (value != null) out[key] = JSON.stringify(value);
  }
  return out;
}

function guestEmailFromSwaps(swaps: unknown): string {
  if (!swaps || typeof swaps !== "object" || Array.isArray(swaps)) return "";
  const record = swaps as Record<string, unknown>;
  const raw = record.__tw;
  const meta =
    typeof raw === "string"
      ? readMeta(record as Record<string, string>)
      : raw && typeof raw === "object"
        ? (raw as { accountEmail?: string; guestEmail?: string })
        : {};
  const email = (meta.accountEmail || meta.guestEmail || "").trim().toLowerCase();
  return email.includes("@") ? email : "";
}

/** Guest mail after the desk confirms or checks the stay in. A mail failure does not undo the desk action. */
export async function mailGuestAfterDesk(input: {
  id: number;
  packageId: string;
  action: "desk_confirm" | "check_in";
}) {
  const sb = getSupabaseAdmin();
  if (!sb) return;
  const { data } = await sb
    .from("bookings")
    .select("package_name,confirmation_code,check_in,nights,travelers,amount_inr,payer_name,swaps")
    .eq("id", input.id)
    .eq("package_id", input.packageId)
    .maybeSingle();
  if (!data) return;
  const guestEmail = guestEmailFromSwaps(data.swaps);
  if (!guestEmail) return;
  const notice = {
    bookingId: input.id,
    guestEmail,
    packageId: input.packageId,
    packageName: String(data.package_name ?? ""),
    confirmationCode: String(data.confirmation_code ?? ""),
    checkIn: String(data.check_in ?? "").slice(0, 10),
    nights: Number(data.nights) || 1,
    travelers: Number(data.travelers) || 1,
    amountInr: Number(data.amount_inr) || 0,
    payerName: String(data.payer_name ?? ""),
    swaps: swapRecord(data.swaps),
  };
  if (input.action === "desk_confirm") await notifyGuestConfirmed(notice);
  else await notifyGuestCheckedIn(notice);
}

export const deskTransitionBooking = createServerFn({ method: "POST" })
  .validator((data: unknown) => transitionSchema.parse(data))
  .handler(async ({ data }) => {
    await assertDeskAccess(data.packageId, data.deskToken);
    return runTransition(data);
  });

export const deskApplyActionToken = createServerFn({ method: "POST" })
  .validator((data: unknown) => z.object({ token: z.string().min(10).max(2000) }).parse(data))
  .handler(async ({ data }) => {
    const payload = verifyDeskAction(data.token);
    if (!payload) return { ok: false as const, message: "Link expired or invalid." };
    if (payload.groupTripId) {
      const { settleGroupDesk } = await import("@/lib/server/group-desk");
      return settleGroupDesk({
        tripId: payload.groupTripId,
        packageId: payload.packageId,
        action: payload.action === "accept" ? "desk_confirm" : "desk_decline",
      });
    }
    const action = payload.action === "accept" ? "desk_confirm" : "desk_decline";
    return runTransition({
      id: payload.bookingId,
      packageId: payload.packageId,
      action,
      note: payload.action === "accept" ? "Confirmed via email link" : "Declined via email link",
    });
  });
