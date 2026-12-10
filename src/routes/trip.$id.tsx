import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, MapPin } from "lucide-react";
import { PuriWeatherPill } from "@/components/puri-weather";
import { loadPuriWeather } from "@/lib/server/local-conditions";
import type { ForecastDay } from "@/lib/ask-model";
import { Shell } from "@/components/shell";
import { TrustMeter } from "@/components/trust-meter";
import { IncludeChip } from "@/components/include-chip";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DigitPop, Stagger, TextSwap } from "@/components/motion";
import { RollingPrice } from "@/components/motion/rolling-price";
import { LikeButton } from "@/components/motion";
import { PropertyMedia } from "@/components/property-media";
import { STAY_MEDIA } from "@/lib/property-media";
import { StayCover } from "@/components/stay-cover";
import { ReviewerConsensus } from "@/components/reviewer-consensus";
import { TrustHonestyStrip } from "@/components/trust-honesty";
import { StayMap } from "@/components/stay-map";
import { stayAmenityFacts, isLimitedPhotoSet } from "@/lib/stay-amenities";
import { recommendRooms } from "@/lib/recommend-rooms";
import { refundPolicyFor } from "@/lib/refund-policy";
import { loadBriefWithDates } from "@/lib/brief-persist";
import { RoomPicker } from "@/components/room-picker";
import { formatCheckInLabel, StayQuoteCard } from "@/components/stay-quote";
import { StayBookingPanel } from "@/components/stay-booking-panel";
import { StayMoreTabs } from "@/components/stay-more-tabs";
import { ArrivalChecklist } from "@/components/arrival-checklist";
import { AskTripWeaveButton } from "@/components/ask-sheet";
import { DigiYatraPanel, TransportPanel, BusGuidePanel } from "@/components/transport-panel";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { computeTrustScore, youtubeSourceCount, type TrustScoreBreakdown } from "@/lib/trust-score";
import {
  clampNights,
  daysForStay,
  formatMoney,
  getPackage,
  getRoom,
  DEFAULT_BRIEF,
  loadPending,
  nightsPhrase,
  rememberLiveTrustScore,
  saveNext,
  savePending,
} from "@/lib/packages";
import { checkInOnOrAfterToday, leftoverForRooms, quoteStay, todayIso, travelersFitRoom } from "@/lib/inventory";
import { guestsForOccupancy } from "@/lib/occupancy-policy";
import { deskFor } from "@/lib/hotel-desk";
import { getSeededConsensus } from "@/lib/youtube/get-seeded";
import { useStayInventory } from "@/lib/use-occupancy";
import { cn } from "@/lib/utils";
import { getJourney } from "@/lib/transport";
import { guestSwaps, writeMeta } from "@/lib/booking-meta";
import {
  arrivalPinLabel,
  defaultTravelPlan,
  EMPTY_TRAVEL,
  patchTravelDraft,
  quoteTravel,
  type TravelPlan,
} from "@/lib/travel-plan";
import { pageTitle } from "@/lib/page-title";
import { loadTravelers } from "@/lib/travelers";
import { isAbroadCity } from "@/lib/world-cities";

export const Route = createFileRoute("/trip/$id")({
  component: TripDetail,
  head: ({ params }) => ({
    meta: [{ title: pageTitle(getPackage(params.id)?.name ?? "Stay") }],
  }),
});

function TripDetail() {
  const { id } = Route.useParams();
  // getPackage() returns a new object on every call once a catalog overlay or a live Trust
  // Score applies. Effects and memos below key on `pkg`, so an unstable object made them set
  // state, re-render and run again ("Maximum update depth exceeded"). Keep the same object
  // until the stay's data really changes.
  const freshPkg = getPackage(id);
  const pkgKey = freshPkg ? JSON.stringify(freshPkg) : "";
  // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on content, see above
  const pkg = useMemo(() => freshPkg, [pkgKey]);
  const nav = useNavigate();
  const { user, isPending } = useCurrentUserState();
  const [swaps, setSwaps] = useState<Record<string, string>>({});
  const [booking, setBooking] = useState(false);
  const [nights, setNights] = useState(pkg?.nights ?? 1);
  const [roomId, setRoomId] = useState(pkg?.rooms[0]?.id ?? "");
  const [checkIn, setCheckIn] = useState(() => todayIso());
  const [liveTrust, setLiveTrust] = useState<number | null>(null);
  const [liveBreakdown, setLiveBreakdown] = useState<TrustScoreBreakdown | null>(null);
  const [travel, setTravel] = useState<TravelPlan>(EMPTY_TRAVEL);
  /** Set when a saved / linked check-in had already passed and Stay moved it to today. */
  const [dateMoved, setDateMoved] = useState<string | null>(null);
  const [fitError, setFitError] = useState<string | null>(null);
  const [weatherDay, setWeatherDay] = useState<ForecastDay | null>(null);
  const inventory = useStayInventory(pkg?.id, checkIn, nights);
  const inventoryKnown = inventory === "ready";

  useEffect(() => {
    if (!pkg) return;
    const briefNow = loadBriefWithDates();
    const pending = loadPending();
    // Coming back from Travellers / Checkout: the cart for this stay wins over the brief,
    // so the guest's room, nights, add-ons, and date survive Back.
    const cart = pending?.packageId === pkg.id ? pending : null;
    setNights(clampNights(pkg, cart?.nights ?? briefNow.nights));
    const party = guestsForOccupancy({ adults: briefNow.adults, children: briefNow.children });
    const recommended = recommendRooms(pkg.rooms, briefNow.style, party);
    const cartRoom =
      cart?.roomId && pkg.rooms.some((r) => r.id === cart.roomId && travelersFitRoom(r.occupancy, party))
        ? cart.roomId
        : "";
    setRoomId(
      cartRoom ||
        recommended[0]?.id ||
        pkg.rooms.find((r) => travelersFitRoom(r.occupancy, party))?.id ||
        pkg.rooms[0]!.id,
    );
    setSwaps(cart ? guestSwaps(cart.swaps) : {});
    setBooking(false);
    const wanted = cart?.checkIn ?? briefNow.checkIn ?? pending?.checkIn;
    const nextCheckIn = checkInOnOrAfterToday(wanted);
    setCheckIn(nextCheckIn);
    setDateMoved(wanted && wanted !== nextCheckIn ? wanted : null);
    setTravel(defaultTravelPlan(pkg.id, briefNow, cart?.travel));
    // Only when the stay changes. Catalog overlays rebuild `pkg` every render,
    // and depending on that object wiped the room the guest had just picked.
  }, [pkg?.id]);

  useEffect(() => {
    let cancel = false;
    void loadPuriWeather()
      .then((result) => {
        if (!cancel) setWeatherDay(result.ok ? result.day : null);
      })
      .catch(() => {
        if (!cancel) setWeatherDay(null);
      });
    return () => {
      cancel = true;
    };
  }, [pkg?.id]);

  useEffect(() => {
    if (!pkg || !inventoryKnown) return;
    const leftover = leftoverForRooms(pkg.id, checkIn, nights, [], true);
    setRoomId((current) => {
      const briefNow = loadBriefWithDates();
      const party = guestsForOccupancy({ adults: briefNow.adults, children: briefNow.children });
      const currentRoom = pkg.rooms.find((r) => r.id === current);
      if (
        leftover[current] &&
        !leftover[current].soldOut &&
        currentRoom &&
        travelersFitRoom(currentRoom.occupancy, party)
      ) {
        return current;
      }
      const recommended = recommendRooms(pkg.rooms, briefNow.style, party);
      const fits = (id: string) => {
        const row = pkg.rooms.find((r) => r.id === id);
        return Boolean(row && travelersFitRoom(row.occupancy, party) && leftover[id] && !leftover[id]!.soldOut);
      };
      const next =
        recommended.find((r) => fits(r.id)) ??
        pkg.rooms.find((r) => fits(r.id));
      return next?.id ?? current;
    });
  }, [pkg, inventoryKnown, checkIn, nights]);

  const gallery = useMemo(() => {
    if (!pkg) return [] as string[];
    const list = pkg.images.filter(Boolean);
    if (pkg.image && !list.includes(pkg.image)) return [pkg.image, ...list];
    return list.length ? list : pkg.image ? [pkg.image] : [];
  }, [pkg]);
  const [openToken, setOpenToken] = useState(0);
  const [photoIndex, setPhotoIndex] = useState(0);
  // Seed the cover badge from the media data so SSR (and the first paint on phones) shows the
  // real "1 / N" instead of flashing "No photos yet" until PropertyMedia reports its first frame.
  // Mirrors PropertyMedia's property filmstrip (pkg.images), falling back to the cover gallery.
  const initialFrame = () => {
    const filmstrip = pkg ? pkg.images.filter(Boolean) : [];
    const list = filmstrip.length ? filmstrip : gallery;
    return { src: list[0] ?? "", position: 1, total: list.length };
  };
  const [frame, setFrame] = useState(initialFrame);
  const [roomGallery, setRoomGallery] = useState<{
    id: string;
    name: string;
    images: string[];
    token: number;
  } | null>(null);
  const [roomGalleryFor, setRoomGalleryFor] = useState(id);
  if (roomGalleryFor !== id) {
    setRoomGalleryFor(id);
    setRoomGallery(null);
    setFrame(initialFrame());
  }

  useEffect(() => {
    if (!gallery.length) return;
    setFrame((prev) =>
      prev.src ? prev : { src: gallery[0]!, position: 1, total: gallery.length },
    );
  }, [gallery]);

  // Server render has no localStorage; the saved brief is read after mount (see below).
  const [briefReady, setBriefReady] = useState(false);
  useEffect(() => setBriefReady(true), []);

  if (!pkg) {
    return (
      <Shell>
        <div className="mx-auto max-w-3xl px-4 py-16">
          <h1 className="font-display text-3xl">Stay not found</h1>
          <Button asChild className="mt-6">
            <Link to="/">Back to Discover</Link>
          </Button>
        </div>
      </Shell>
    );
  }

  const room = getRoom(pkg, roomId);
  const days = daysForStay(pkg, nights);
  const quote = quoteStay({
    packageId: pkg.id,
    roomId: room.id,
    checkIn,
    nights,
    swaps,
    inventoryKnown,
  });
  const price = quote?.perPerson ?? 0;
  // Reading the saved brief during the first client render caused a hydration mismatch.
  const brief = briefReady ? loadBriefWithDates() : DEFAULT_BRIEF;
  const amenities = stayAmenityFacts(pkg);
  const journey = getJourney(pkg.id, brief.origin, brief.arriveBy);
  const travelQuote = quoteTravel(pkg.id, { ...brief, checkIn, nights }, travel);
  const party = guestsForOccupancy({ adults: brief.adults, children: brief.children });
  const roomFits = travelersFitRoom(room.occupancy, party);
  const trust = computeTrustScore(pkg);
  const seedConsensus = getSeededConsensus(pkg.id);
  const nightlyRate = quote && quote.nights > 0 ? Math.round(quote.perPerson / quote.nights) : pkg.pricePerNight + (room.deltaPerNight || 0);
  const desk = deskFor(pkg.id);
  const gstLine = desk.gstin
    ? `GSTIN ${desk.gstin} · taxes included at checkout`
    : "GST as billed by the hotel at checkout";
  const refundLabel = refundPolicyFor(checkIn).label;
  const rateLine =
    inventory === "loading"
      ? "Checking rooms for these dates"
      : inventory === "failed" || quote?.unknown
        ? "Couldn't check rooms for these dates"
        : !quote?.released
          ? "On request — the hotel has not released these nights"
          : quote.available
            ? `${formatMoney(nightlyRate)} / night · ${room.name} · ${nightsPhrase(nights)} · sleeps ${room.occupancy}`
            : "Sold out — pick another date";
  const finePrint = quote?.available
    ? `Stay total ${formatMoney(price)}${travelQuote.pickup.available ? " · Pickup on request, paid to the hotel" : ""} · ${gstLine} · ${refundLabel}`
    : null;

  const setTravelAndDraft = (next: TravelPlan) => {
    const merged = { ...next, arriveBy: brief.arriveBy, origin: brief.origin };
    setTravel(merged);
    patchTravelDraft(pkg.id, merged);
  };

  const toggleSwap = (dayIdx: number, optionId: string) => {
    setSwaps((s) => {
      const key = String(dayIdx);
      const next = { ...s };
      if (next[key] === optionId) delete next[key];
      else next[key] = optionId;
      return next;
    });
  };

  const goBook = () => {
    if (!roomFits) {
      setFitError(`This room sleeps ${room.occupancy}. It's too small for ${party}.`);
      return;
    }
    setFitError(null);
    const plan = { ...travel, arriveBy: brief.arriveBy, origin: brief.origin };
    savePending({
      packageId: pkg.id,
      swaps: writeMeta(swaps, { travel: plan, roomId: room.id }),
      nights,
      roomId: room.id,
      checkIn,
      travel: plan,
      travelers: party,
      adults: brief.adults,
      children: brief.children,
    });
    setBooking(true);
    if (isPending) {
      void nav({ to: "/checkout" });
      return;
    }
    if (!user) {
      saveNext("/checkout");
      void nav({ to: "/login", search: { next: "/checkout" } });
      return;
    }
    void nav({ to: "/checkout" });
  };

  const pin = arrivalPinLabel(brief.arriveBy);

  const partyLabel =
    `For ${brief.adults} ${brief.adults === 1 ? "adult" : "adults"}` +
    (brief.children > 0
      ? ` · ${brief.children} ${brief.children === 1 ? "child" : "children"}`
      : "");

  return (
    <Shell>
      <div className="lg:hidden">
      <StayCover
        image={frame.src}
        name={pkg.name}
        detail={`${pkg.neighborhood} · ${pkg.destination} · ${pkg.nightsMin}–${pkg.nightsMax} nights`}
      >
        {gallery.length > 0 ? (
        <button
          type="button"
          className="absolute inset-0 z-10"
          aria-label={`View photos of ${pkg.name}`}
          onClick={() => setOpenToken((n) => n + 1)}
        />
        ) : null}
        <span className="pointer-events-none absolute left-3 top-3 z-20 rounded-full bg-elevated/95 px-3 py-1 text-xs font-medium text-fg">
          {frame.total > 0
            ? `${frame.position} / ${frame.total}${frame.total < 4 ? " · hotel-published, limited set" : ""}`
            : "No photos yet"}
        </span>
        {pin ? (
          <span className="pointer-events-none absolute left-3 top-12 z-20 inline-flex items-center gap-1 rounded-full bg-primary px-3 py-1 text-xs font-medium text-primary-fg">
            <MapPin className="size-3" />
            {pin}
          </span>
        ) : null}
        <div className="absolute right-3 top-3 z-20">
          <LikeButton id={pkg.id} />
        </div>
        {weatherDay ? <PuriWeatherPill day={weatherDay} placement="cover" /> : null}
        {gallery.length > 1 ? (
          <div className="absolute inset-x-0 top-1/2 z-20 flex -translate-y-1/2 justify-between px-3">
            <button
              type="button"
              className="flex size-11 items-center justify-center rounded-full bg-elevated/95 text-fg"
              aria-label="Previous photo"
              onClick={() => setPhotoIndex((n) => (n - 1 + gallery.length) % gallery.length)}
            >
              <ChevronLeft className="size-5" />
            </button>
            <button
              type="button"
              className="flex size-11 items-center justify-center rounded-full bg-elevated/95 text-fg"
              aria-label="Next photo"
              onClick={() => setPhotoIndex((n) => (n + 1) % gallery.length)}
            >
              <ChevronRight className="size-5" />
            </button>
          </div>
        ) : null}
      </StayCover>
      </div>
      <div className="lg:flex lg:items-start">
      <aside className="lg:sticky lg:top-14 lg:z-10 lg:h-[calc(100dvh-3.5rem)] lg:w-[55%] lg:shrink-0 lg:self-start">
      <div id="stay-photos" className="h-full min-h-0">
      <PropertyMedia
        id={pkg.id}
        name={pkg.name}
        images={pkg.images}
        roomImages={pkg.rooms.flatMap((room) => room.images ?? (room.image ? [room.image] : []))}
        videos={pkg.videos}
        hideHero
        arrivalPin={pin}
        activeIndex={photoIndex}
        onActiveIndex={setPhotoIndex}
        onPhoto={(src, position, total) => setFrame({ src, position, total })}
        openToken={openToken}
        focusRoom={roomGallery}
        weather={weatherDay}
      />
      </div>
      </aside>
      <div className="min-w-0 lg:flex-1">
      <div className="mx-auto max-w-3xl px-4 pb-64 md:pb-32 lg:flex lg:max-w-none lg:flex-col lg:px-6 lg:pb-16">
        <div className="order-first hidden pt-6 lg:block">
          <StayBookingPanel
            pkg={pkg}
            price={price}
            rateLine={rateLine}
            finePrint={finePrint}
            nights={nights}
            onNights={(next) => setNights(clampNights(pkg, next))}
            checkIn={checkIn}
            onCheckIn={(next) => {
              setCheckIn(next);
              setDateMoved(null);
            }}
            dateMoved={dateMoved}
            quote={quote}
            checking={inventory === "loading"}
            trustScore={liveTrust ?? trust.total}
            trustBreakdown={liveBreakdown ?? trust}
            youtubeSources={youtubeSourceCount(pkg)}
            roomOccupancy={room.occupancy}
            party={party}
            roomFits={roomFits}
            fitError={fitError}
            partyLabel={partyLabel}
            booking={booking}
            bookDisabled={isPending || !quote?.available || !roomFits}
            onBook={goBook}
            arriveBy={brief.arriveBy}
            includePickup={travel.includePickup}
            onRequestCar={() =>
              setTravelAndDraft({
                ...travel,
                includePickup: true,
                arriveBy: brief.arriveBy,
                origin: brief.origin,
              })
            }
            roomId={room.id}
            swaps={swaps}
          />
        </div>

        <div className="mt-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between lg:order-2">
          <Stagger>
            <p className="eyebrow">{pkg.destination}</p>
            <h1 className="font-display text-4xl text-fg">{pkg.name}</h1>
            <p className="mt-1 flex items-center gap-1.5 text-sm text-muted">
              <MapPin className="size-3.5" />
              {pkg.listing?.addr1
                ? `${pkg.listing.addr1}, ${pkg.listing.city} ${pkg.listing.postalCode}`
                : pkg.neighborhood}{" "}
              · {pkg.nightsMin}–{pkg.nightsMax} nights
            </p>
            {pkg.listing ? (
              <p className="mt-1 text-sm text-muted">
                Check-in {pkg.listing.checkIn} · Check-out {pkg.listing.checkOut}
              </p>
            ) : null}
          </Stagger>
          <div className="contents lg:hidden">
          <TrustMeter
            score={liveTrust ?? trust.total}
            youtubeSources={youtubeSourceCount(pkg)}
            breakdown={liveBreakdown ?? trust}
          />
          </div>
        </div>

        <div className="lg:order-4">
        <TrustHonestyStrip
          packageId={pkg.id}
          consensus={liveBreakdown ? undefined : seedConsensus}
          honestyBonus={(liveBreakdown ?? trust).honestyBonus}
        />
        </div>

        <p className="mt-6 text-muted lg:order-5">{pkg.summary}</p>
        <div className="lg:order-7">
          <StayMap packageId={pkg.id} name={pkg.name} />
        </div>

        <div className="mt-6 flex flex-wrap gap-2 lg:order-3">
          {pkg.includes.map((item) => (
            <IncludeChip key={item} label={item} />
          ))}
        </div>

        {amenities.length > 0 ? (
          <section className="mt-8 lg:order-6" aria-labelledby="stay-amenities-title">
            <h2 id="stay-amenities-title" className="font-display text-2xl">
              At a glance
            </h2>
            <p className="mt-1 text-sm text-muted">
              Only facts we already have — walking times are straight-line estimates.
              {isLimitedPhotoSet(pkg.images.length)
                ? " Photos are hotel-published, limited set."
                : ""}
            </p>
            <ul className="mt-4 grid gap-2 sm:grid-cols-2">
              {amenities.map((fact) => (
                <li
                  key={fact.id}
                  className="rounded-lg border border-border bg-elevated px-3 py-2 text-sm"
                >
                  <p className="font-medium">{fact.label}</p>
                  <p className="text-muted">{fact.value}</p>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <div className="mt-8 lg:hidden">
          <p className="text-sm font-medium">Nights</p>
          <div className="mt-3 flex items-center gap-3">
            <Button
              type="button"
              variant="outline"
              size="icon"
              onClick={() => setNights((n) => clampNights(pkg, n - 1))}
              aria-label="Fewer nights"
              disabled={nights <= pkg.nightsMin}
            >
              −
            </Button>
            <span className="min-w-16 text-center font-display text-2xl tabular-nums">
              <DigitPop value={nights} />
            </span>
            <Button
              type="button"
              variant="outline"
              size="icon"
              onClick={() => setNights((n) => clampNights(pkg, n + 1))}
              aria-label="More nights"
              disabled={nights >= pkg.nightsMax}
            >
              +
            </Button>
          </div>
          <p className="mt-2 text-xs text-muted">
            One-night temple trips are welcome. Recommended here: {nightsPhrase(pkg.nights)}.
          </p>
        </div>

        {dateMoved ? (
          <p className="mt-6 rounded-md border border-border bg-elevated px-3 py-2 text-sm text-muted lg:hidden" role="status">
            Your saved check-in ({formatCheckInLabel(dateMoved)}) has already passed, so we moved it to{" "}
            {formatCheckInLabel(checkIn)}. Pick another date below if you prefer.
          </p>
        ) : null}
        <div className="lg:hidden">
        <StayQuoteCard
          quote={quote}
          checking={inventory === "loading"}
          checkIn={checkIn}
          minDate={todayIso()}
          onCheckIn={(next) => {
            setCheckIn(next);
            setDateMoved(null);
          }}
        />
        </div>

        <div className="lg:order-8">
        <RoomPicker
          rooms={pkg.rooms}
          selectedId={room.id}
          onSelect={setRoomId}
          pricePerNight={pkg.pricePerNight}
          leftover={leftoverForRooms(pkg.id, checkIn, nights, [], inventoryKnown)}
          gallery={pkg.images}
          style={brief.style}
          guestCount={party}
          publishedRooms={
            Object.keys(STAY_MEDIA[pkg.id]?.rooms ?? {}).length > 0 &&
            !pkg.rooms.every((r) => r.id === "standard" || r.id === "larger")
          }
          onViewPhotos={(picked, photos) => {
            setRoomGallery((current) => ({
              id: picked.id,
              name: picked.name,
              images: photos,
              token: (current?.token ?? 0) + 1,
            }));
          }}
        />
        </div>

        <div className="lg:order-9">
        <StayMoreTabs
          reviews={
            <ReviewerConsensus
              packageId={pkg.id}
              roomId={room.id}
              roomName={room.name}
              onConsensus={(consensus) => {
                const next = computeTrustScore(pkg, consensus);
                rememberLiveTrustScore(pkg.id, next.total);
                setLiveTrust(next.total);
                setLiveBreakdown(next);
              }}
            />
          }
          gettingThere={
            <TransportPanel
              journey={journey}
              quote={travelQuote}
              plan={{ ...travel, arriveBy: brief.arriveBy, origin: brief.origin }}
              onChange={setTravelAndDraft}
              interactive
            />
          }
          buses={journey.showBusGuide ? <BusGuidePanel /> : undefined}
          digiYatra={journey.showDigiYatra ? <DigiYatraPanel /> : undefined}
          arrival={<TripArrival originCity={brief.origin === "other" ? brief.originCity ?? "" : ""} />}
        />
        </div>

        <div className="lg:order-10">
        <h2 className="mt-10 font-display text-2xl">Stay plan</h2>
        <p className="mt-1 text-sm text-muted">
          Swap activities — the room price updates live.
        </p>
        <div className="mt-5 grid gap-3">
          {days.map((day, i) => (
            <Card key={`${day.title}-${i}`} className="p-4 shadow-none">
              <p className="eyebrow">Day {i + 1}</p>
              <h3 className="mt-1 font-display text-lg">{day.title}</h3>
              <p className="mt-1 text-sm text-muted">{day.base}</p>
              {day.options.length > 0 ? (
                <div className="mt-3 flex flex-wrap gap-2">
                  {day.options.map((o) => {
                    const on = swaps[String(i)] === o.id;
                    return (
                      <button
                        key={o.id}
                        type="button"
                        onClick={() => toggleSwap(i, o.id)}
                        className={cn(
                          "rounded-full border px-3 py-1.5 text-xs font-medium transition-colors duration-150",
                          on
                            ? "border-primary bg-primary text-primary-fg"
                            : "border-border bg-surface text-muted hover:text-fg",
                        )}
                      >
                        {o.label} ({o.delta >= 0 ? "+" : ""}
                        {formatMoney(o.delta)})
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </Card>
          ))}
        </div>
        </div>
      </div>
      </div>
      </div>
      <div className="fixed inset-x-0 bottom-14 z-40 border-t border-border bg-elevated/95 px-4 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur-md md:bottom-0 md:pb-3 lg:hidden">
        <div className="mx-auto flex max-w-3xl items-start justify-between gap-3">
          <div className="min-w-0 flex-1 text-left">
            <p className="font-display text-xl tabular-nums">
              <RollingPrice value={price} />
            </p>
            <p className="mt-1 text-left text-xs leading-snug text-muted">{rateLine}</p>
            <p className="mt-0.5 text-left text-xs text-muted">
              {partyLabel}{" "}
              · <Link to="/plan" className="underline">change</Link>
            </p>
            {finePrint ? (
              <p className="mt-0.5 text-left text-[0.65rem] leading-snug text-subtle">{finePrint}</p>
            ) : null}
            {!roomFits || fitError ? (
              <p className="mt-1 text-left text-xs text-danger" role="alert">
                {fitError ?? `This room sleeps ${room.occupancy} · too small for ${party}.`}
              </p>
            ) : null}
          </div>
          <div className="flex shrink-0 flex-col items-stretch gap-2">
            <Button
              size="lg"
              className="whitespace-nowrap"
              onClick={goBook}
              disabled={isPending || !quote?.available || !roomFits}
            >
              <TextSwap text={booking ? "Opening checkout…" : "Book this stay"} shimmer={booking} />
            </Button>
            <AskTripWeaveButton
              hotelName={pkg.name}
              nationalities={loadTravelers().map((guest) => guest.nationality)}
              packageId={pkg.id}
              roomId={room.id}
              checkIn={checkIn}
              nights={nights}
              swaps={swaps}
              arriveBy={brief.arriveBy}
              includePickup={travel.includePickup}
              amountInr={price}
              onRequestCar={() => setTravelAndDraft({ ...travel, includePickup: true, arriveBy: brief.arriveBy, origin: brief.origin })}
            />
          </div>
        </div>
      </div>
    </Shell>
  );
}

function TripArrival({ originCity }: { originCity: string }) {
  const nationalities = loadTravelers().map((guest) => guest.nationality);
  const foreign = nationalities.some((code) => (code || "IN").toUpperCase() !== "IN");
  if (foreign) {
    return (
      <ArrivalChecklist nationalities={nationalities} arrivalAirport="BBI" hideAsk />
    );
  }
  if (!isAbroadCity(originCity)) return null;
  return <ArrivalChecklist nationalities={["IN"]} promptOnly />;
}
