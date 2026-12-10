import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { Shell } from "@/components/shell";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DEFAULT_BRIEF, formatMoney, getPackage, guestsPhrase, loadBrief, nightsPhrase } from "@/lib/packages";
import { listBookings, type BookingRow } from "@/lib/server/bookings";
import { deskFor, hotelMailto } from "@/lib/hotel-desk";
import { readMeta } from "@/lib/booking-meta";
import { voucherClosedState } from "@/lib/refund-policy";
import {
  mapMarkers,
  parseTravelPlan,
  voucherMapFocus,
  quoteTravel,
  travelShareText,
  travelSummaryLine,
} from "@/lib/travel-plan";
import { MapplsMap } from "@/components/mappls-map";
import { stayPin } from "@/lib/places";
import { TravelShareButtons } from "@/components/travel-planner";
import { ArrivalChecklist } from "@/components/arrival-checklist";
import { AskTripWeaveButton } from "@/components/ask-sheet";
import { AddToWallet } from "@/components/wallet-pass";
import type { OriginId } from "@/lib/origins";
import { pageHead } from "@/lib/page-title";

export const Route = createFileRoute("/voucher/$code")({
  component: VoucherPage,
  head: () => pageHead("Voucher"),
  validateSearch: (s: Record<string, unknown>): { new?: string } => ({
    new: s.new === "1" || s.new === 1 ? "1" : undefined,
  }),
});

function VoucherPage() {
  const { code } = Route.useParams();
  const search = Route.useSearch();
  const { user, isPending } = useCurrentUserState();
  const [booking, setBooking] = useState<BookingRow | null>(null);
  const [lookedUp, setLookedUp] = useState(false);
  const [claimMessage, setClaimMessage] = useState<string | null>(null);

  useEffect(() => {
    if (isPending) return;
    if (!user) {
      setBooking(null);
      setLookedUp(true);
      return;
    }
    setLookedUp(false);
    setClaimMessage(null);
    void listBookings()
      .then((rows) => {
        const found = rows.find((b) => b.confirmationCode === code);
        setBooking(found ?? null);
      })
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : "";
        if (/refresh my trips/i.test(message)) setClaimMessage(message);
        setBooking(null);
      })
      .finally(() => setLookedUp(true));
  }, [code, user, isPending]);

  if (isPending || !lookedUp) {
    return (
      <Shell>
        <div className="mx-auto max-w-lg px-4 py-16">
          <h1 className="font-display text-3xl">Opening voucher…</h1>
          <p className="mt-3 text-sm text-muted">Checking the account that paid for this stay.</p>
        </div>
      </Shell>
    );
  }

  if (claimMessage) {
    return (
      <Shell>
        <div className="mx-auto max-w-lg px-4 py-16">
          <h1 className="font-display text-3xl">Refresh My trips</h1>
          <p className="mt-3 text-sm text-muted">{claimMessage}</p>
          <Button asChild className="mt-6">
            <Link to="/trips">My trips</Link>
          </Button>
        </div>
      </Shell>
    );
  }

  if (!booking) {
    return (
      <Shell>
        <div className="mx-auto max-w-lg px-4 py-16">
          <h1 className="font-display text-3xl">{user ? "Voucher not found" : "Sign in to open this voucher"}</h1>
          <p className="mt-3 text-sm text-muted">
            {user
              ? "This confirmation code is not on the signed-in account. A code does not open someone else’s voucher."
              : "Vouchers are private to the account that paid. Sign in, then open this link again."}
          </p>
          {user ? (
            <Button asChild className="mt-6">
              <Link to="/trips">My trips</Link>
            </Button>
          ) : (
            <Button asChild className="mt-6">
              <Link to="/login">Sign in</Link>
            </Button>
          )}
        </div>
      </Shell>
    );
  }

  const desk = deskFor(booking.packageId);
  const meta = readMeta(booking.swaps);
  // Cancelled / refunded / refund pending: not valid at the hotel.
  const closedState = voucherClosedState(booking.status, meta);
  const brief = typeof window === "undefined" ? DEFAULT_BRIEF : loadBrief();
  const plan = parseTravelPlan(meta.travel);
  const travelQuote = quoteTravel(
    booking.packageId,
    {
      ...brief,
      origin: (plan.origin as OriginId) || brief.origin,
      arriveBy: plan.arriveBy || brief.arriveBy,
    },
    plan,
  );
  const travelBody = travelShareText({
    confirmationCode: booking.confirmationCode,
    hotelName: booking.packageName,
    checkIn: booking.checkIn,
    quote: travelQuote,
    plan,
    guests: booking.travelers,
  });
  const mailto = hotelMailto({
    packageId: booking.packageId,
    packageName: booking.packageName,
    confirmationCode: booking.confirmationCode,
    checkIn: booking.checkIn,
    nights: booking.nights,
    travelers: booking.travelers,
    payerName: booking.payerName,
    amountInr: booking.amountInr,
    travelSummary: travelBody,
  });

  return (
    <Shell>
      <div className="mx-auto max-w-lg px-4 py-10">
        {meta.groupTripId ? (
          <div className="mb-6 rounded-xl border border-border bg-elevated px-4 py-4">
            <p className="font-medium">Part of a group trip</p>
            <p className="mt-1 text-sm text-muted">The hotel confirmed these rooms together.</p>
            {meta.groupCodes?.filter((code) => code !== booking.confirmationCode).map((code) => (
              <Link key={code} to="/voucher/$code" params={{ code }} className="mt-2 block text-sm font-medium">
                {code}
              </Link>
            ))}
            <Link to="/group/$id" params={{ id: meta.groupTripId }} className="mt-3 inline-block text-sm font-medium">
              Open the group
            </Link>
          </div>
        ) : null}
        {search.new === "1" ? (
          <div className="mb-6 rounded-xl border border-border bg-elevated px-4 py-4" role="status">
            <p className="font-display text-2xl">Booked</p>
            <p className="mt-1 text-sm text-muted">
              {booking.confirmationCode} is awaiting hotel desk confirmation.
            </p>
          </div>
        ) : null}
        {closedState ? (
          <div
            className="mb-6 rounded-xl border border-danger/40 bg-danger/5 px-4 py-4"
            role="alert"
            data-testid="voucher-closed"
          >
            <p className="font-display text-2xl">Not valid at the hotel</p>
            <p className="mt-1 text-sm text-muted">{closedState.notice}</p>
          </div>
        ) : null}
        <p className="eyebrow">{closedState ? "Cancelled stay" : "Hotel desk copy"}</p>
        <h1 className={`mt-2 font-display text-4xl${closedState ? " text-muted line-through" : ""}`}>
          {booking.confirmationCode}
        </h1>
        <Card className="mt-6 p-5 shadow-none">
          <p className="font-display text-2xl">{booking.packageName}</p>
          <dl className="mt-4 grid gap-2 text-sm">
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Check-in</dt>
              <dd>{booking.checkIn}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Stay</dt>
              <dd>
                {nightsPhrase(booking.nights)} · {guestsPhrase(booking.travelers)}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Paid</dt>
              <dd className="tabular-nums">{formatMoney(booking.amountInr)}</dd>
            </div>
            {closedState?.refundLine ? (
              <div className="flex justify-between gap-3">
                <dt className="text-muted">Refund</dt>
                <dd className="text-right">{closedState.refundLine}</dd>
              </div>
            ) : null}
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Guest</dt>
              <dd>{booking.payerName}</dd>
            </div>
            {desk.legalName ? (
              <div className="flex justify-between gap-3">
                <dt className="text-muted">Legal name</dt>
                <dd className="text-right">{desk.legalName}</dd>
              </div>
            ) : null}
            {getPackage(booking.packageId)?.listing?.addr1 ? (
              <div className="flex justify-between gap-3">
                <dt className="text-muted">Address</dt>
                <dd className="text-right">
                  {getPackage(booking.packageId)?.listing?.addr1}, {getPackage(booking.packageId)?.listing?.city}
                </dd>
              </div>
            ) : null}
            <div className="flex justify-between gap-3">
              <dt className="text-muted">GSTIN</dt>
              <dd className="text-right font-mono text-xs">
                {desk.gstin ?? "Ask the desk — not published"}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Desk</dt>
              <dd className="text-right">{desk.email}</dd>
            </div>
            {plan.lastMileId ? (
              <div className="flex justify-between gap-3">
                <dt className="text-muted">Travel</dt>
                <dd className="text-right">{travelSummaryLine(travelQuote, plan)}</dd>
              </div>
            ) : null}
            {plan.carrierRef ? (
              <div className="flex justify-between gap-3">
                <dt className="text-muted">Carrier</dt>
                <dd>{plan.carrierRef}</dd>
              </div>
            ) : null}
            {plan.arrivalTime ? (
              <div className="flex justify-between gap-3">
                <dt className="text-muted">ETA</dt>
                <dd>{plan.arrivalTime}</dd>
              </div>
            ) : null}
            {plan.includePickup ? (
              <div className="flex justify-between gap-3">
                <dt className="text-muted">Airport car</dt>
                <dd className="text-right">Hotel car requested (pay the hotel)</dd>
              </div>
            ) : null}
          </dl>
          <div className="map-frame relative mt-4 h-40 overflow-hidden rounded-md border border-border">
            <MapplsMap
              title={`Map of ${booking.packageName}`}
              className="h-full w-full"
              markers={mapMarkers(plan.origin, stayPin(booking.packageId, booking.packageName))}
              focus={voucherMapFocus(stayPin(booking.packageId, booking.packageName))}
            />
          </div>
          {((meta.guestFlags ?? []).some((row) => row.nationality !== "IN") ||
            (meta.guestNationalities ?? []).some((code) => code !== "IN")) ? (
            <div className="mt-4">
              <ArrivalChecklist
                nationalities={
                  meta.guestFlags?.length
                    ? meta.guestFlags.map((row) => row.nationality)
                    : (meta.guestNationalities ?? [])
                }
                oci={meta.guestFlags?.map((row) => row.oci)}
                priorIndianVisa={meta.guestFlags?.map((row) => row.priorIndianVisa)}
                checkIn={booking.checkIn}
                arrivalAirport="BBI"
                showEmail
                confirmationCode={booking.confirmationCode}
                packageId={booking.packageId}
                roomId={meta.roomId}
                nights={booking.nights}
                arriveBy={plan.arriveBy || brief.arriveBy}
                hideAsk
              />
            </div>
          ) : null}
          <p className="mt-4">
            <AskTripWeaveButton
              hotelName={booking.packageName}
              nationalities={
                meta.guestFlags?.length
                  ? meta.guestFlags.map((row) => row.nationality)
                  : (meta.guestNationalities ?? [])
              }
              oci={meta.guestFlags?.map((row) => row.oci)}
              priorIndianVisa={meta.guestFlags?.map((row) => row.priorIndianVisa)}
              checkIn={booking.checkIn}
              arrivalAirport="BBI"
              packageId={booking.packageId}
              roomId={meta.roomId}
              nights={booking.nights}
              arriveBy={plan.arriveBy || brief.arriveBy}
              confirmationCode={booking.confirmationCode}
              includePickup={plan.includePickup}
              amountInr={booking.amountInr}
              status={booking.status}
            />
          </p>
          <p className="mt-4 text-xs text-subtle">
            {closedState
              ? closedState.notice
              : booking.status === "paid"
              ? "Payment received. The hotel has not confirmed the room yet — show this code once the desk confirms."
              : booking.status === "desk_confirmed" || booking.status === "confirmed" || booking.status === "checked_in"
                ? "Hotel confirmed. Show this at the desk on arrival."
                : "Show this at the hotel."}
            {meta.hotelNotifiedAt ? " Desk was notified from this device." : ""}
          </p>
        </Card>
        <div className="mt-6 grid gap-3">
          {closedState ? null : (
            <>
              <AddToWallet booking={booking} />
              <TravelShareButtons
                hotelName={booking.packageName}
                quote={travelQuote}
                plan={plan}
                confirmationCode={booking.confirmationCode}
                checkIn={booking.checkIn}
                guests={booking.travelers}
                emailHref={mailto}
              />
            </>
          )}
          <div className="flex flex-wrap gap-3">
            {closedState ? null : (
              <Button type="button" variant="outline" onClick={() => window.print()}>
                Print pass
              </Button>
            )}
            <Button asChild variant="outline">
              <a href={`/api/invoice/${encodeURIComponent(booking.confirmationCode)}`}>
                Download GST invoice
              </a>
            </Button>
            <Button asChild variant="outline">
              <Link to="/trips">Back to trips</Link>
            </Button>
          </div>
        </div>
      </div>
    </Shell>
  );
}
