import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { catalogStayCount, compareStayRank, countWords, DEFAULT_BRIEF, getPackage, matchPackages, originFitReason, originFitScore } from "./packages.ts";
import { setNightUnits, replaceAllotment } from "./allotment-store.ts";
import { checkInOnOrAfterToday, leftoverForRooms, nextRathWindow, quoteStay, recordHold, releaseHoldById, roomUnits, seasonFor, todayIso, travelersFitRoom } from "./inventory.ts";
import { guestsForOccupancy } from "./occupancy-policy.ts";
import { refundAmountInr, refundPolicyFor } from "./refund-policy.ts";

describe("dated rates", () => {
  it("names today in India as YYYY-MM-DD and drops a past check-in", () => {
    const eveningBefore = new Date("2026-09-29T19:30:00Z");
    assert.equal(todayIso(eveningBefore), "2026-09-30");
    assert.match(todayIso(eveningBefore), /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(checkInOnOrAfterToday("2026-06-26", eveningBefore), "2026-09-30");
    assert.equal(checkInOnOrAfterToday("2026-10-02", eveningBefore), "2026-10-02");
  });

  it("points Rath Yatra at the next June window", () => {
    assert.deepEqual(nextRathWindow(new Date("2026-01-15T04:00:00Z")), { start: "2026-06-26", end: "2026-07-06" });
    assert.deepEqual(nextRathWindow(new Date("2026-12-12T04:00:00Z")), { start: "2027-06-15", end: "2027-06-25" });
  });

  it("counts the bookable catalog in words", () => {
    assert.equal(catalogStayCount(), 57);
    assert.equal(countWords(catalogStayCount()), "Fifty-seven");
  });

  it("keeps catalog order when the match and Trust Score are equal", () => {
    const order = new Map([["earlier", 0], ["later", 1]]);
    const rows = [
      { id: "later", trustScore: 40, matchScore: 8 },
      { id: "earlier", trustScore: 40, matchScore: 8 },
    ];
    rows.sort((a, b) => compareStayRank(a, b, order));
    assert.equal(rows[0]?.id, "earlier");
  });

  it("says the festival calendar has ended after June 2027", () => {
    const s = seasonFor("2027-07-08");
    assert.match(s.label, /festival calendar ends Jun 2027/);
    assert.notEqual(s.kind, "festival");
  });

  it("counts two guests on the same dates as two holds", () => {
    const pkg = getPackage("taj-puri-resort-spa")!;
    const roomId = "superior-king-balcony";
    const units = roomUnits(pkg, roomId);
    setNightUnits({ packageId: pkg.id, roomId, night: "2026-08-12", units });
    const before = quoteStay({ packageId: pkg.id, roomId, checkIn: "2026-08-12", nights: 1 });
    recordHold({
      holdId: "guest-a",
      packageId: pkg.id,
      roomId,
      checkIn: "2026-08-12",
      nights: 1,
      status: "paid",
    });
    recordHold({
      holdId: "guest-b",
      packageId: pkg.id,
      roomId,
      checkIn: "2026-08-12",
      nights: 1,
      status: "paid",
    });
    const after = quoteStay({ packageId: pkg.id, roomId, checkIn: "2026-08-12", nights: 1 });
    assert.ok(before && after);
    assert.equal(after!.remaining, Math.max(0, before!.remaining - 2));
    assert.ok(after!.remaining <= units - 2 || before!.remaining < 2);
    releaseHoldById("guest-a");
    releaseHoldById("guest-b");
    replaceAllotment([]);
  });

  it("does not count a guest's own checkout hold against them", () => {
    const pkg = getPackage("taj-puri-resort-spa")!;
    const roomId = "superior-king-balcony";
    setNightUnits({ packageId: pkg.id, roomId, night: "2026-08-14", units: 1 });
    recordHold({
      holdId: "own-soft-hold",
      packageId: pkg.id,
      roomId,
      checkIn: "2026-08-14",
      nights: 1,
      status: "held",
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });
    const others = quoteStay({ packageId: pkg.id, roomId, checkIn: "2026-08-14", nights: 1 });
    const mine = quoteStay({
      packageId: pkg.id,
      roomId,
      checkIn: "2026-08-14",
      nights: 1,
      ignoreHoldIds: ["own-soft-hold"],
    });
    assert.equal(others!.available, false);
    assert.equal(mine!.available, true);
    assert.equal(mine!.remaining, 1);
    releaseHoldById("own-soft-hold");
    replaceAllotment([]);
  });

  it("marks Rath Yatra nights as festival", () => {
    const s = seasonFor("2026-06-28");
    assert.equal(s.kind, "festival");
    assert.ok(s.multiplier > 1.2);
  });

  it("quotes a higher per-person total on a festival night than a quiet midweek", () => {
    const quiet = quoteStay({
      packageId: "taj-puri-resort-spa",
      roomId: "superior-king-balcony",
      checkIn: "2026-07-15",
      nights: 1,
    });
    const fest = quoteStay({
      packageId: "taj-puri-resort-spa",
      roomId: "superior-king-balcony",
      checkIn: "2026-06-28",
      nights: 1,
    });
    assert.ok(quiet && fest);
    assert.ok(fest!.perPerson > quiet!.perPerson);
    assert.equal(quiet!.occupancy, 4);
  });

  it("exposes leftover rooms against a finite inventory", () => {
    const pkg = getPackage("chanakya-bnr-puri")!;
    const units = roomUnits(pkg, pkg.rooms[0]!.id);
    assert.ok(units >= 2 && units <= 8);
    const catalog = quoteStay({
      packageId: pkg.id,
      roomId: pkg.rooms[0]!.id,
      checkIn: "2026-08-12",
      nights: 2,
    });
    assert.equal(catalog!.released, true);
    assert.equal(catalog!.available, true);
    assert.ok(catalog!.remaining <= units);
    setNightUnits({ packageId: pkg.id, roomId: pkg.rooms[0]!.id, night: "2026-08-12", units });
    setNightUnits({ packageId: pkg.id, roomId: pkg.rooms[0]!.id, night: "2026-08-13", units });
    const q = quoteStay({
      packageId: pkg.id,
      roomId: pkg.rooms[0]!.id,
      checkIn: "2026-08-12",
      nights: 2,
    });
    assert.ok(q);
    assert.equal(q!.released, true);
    assert.ok(q!.remaining <= units);
    const leftover = leftoverForRooms(pkg.id, "2026-08-12", 2);
    assert.ok(leftover[pkg.rooms[0]!.id]);
    assert.equal(leftover[pkg.rooms[0]!.id]!.occupancy, pkg.rooms[0]!.occupancy);
    const hidden = quoteStay({
      packageId: pkg.id,
      roomId: pkg.rooms[0]!.id,
      checkIn: "2026-08-12",
      nights: 2,
      inventoryKnown: false,
    });
    assert.equal(hidden!.unknown, true);
    assert.equal(hidden!.available, false);
    replaceAllotment([]);
  });
});

describe("occupancy cap", () => {
  it("rejects more guests than the room sleeps", () => {
    assert.equal(travelersFitRoom(2, 2), true);
    assert.equal(travelersFitRoom(2, 3), false);
    assert.equal(travelersFitRoom(4, 1), true);
  });

  it("counts children toward the room cap", () => {
    const guests = guestsForOccupancy({ adults: 2, children: 1 });
    assert.equal(guests, 3);
    assert.equal(travelersFitRoom(3, guests), true);
    assert.equal(travelersFitRoom(2, guests), false);
    assert.equal(travelersFitRoom(2, guestsForOccupancy({ adults: 2, children: 0 })), true);
  });
});

describe("refund policy", () => {
  it("is full when check-in is more than 48 hours out", () => {
    const now = new Date("2026-09-18T08:00:00");
    const policy = refundPolicyFor("2026-09-22", now);
    assert.equal(policy.fraction, 1);
    assert.equal(refundAmountInr(10000, "2026-09-22", now), 10000);
  });

  it("is half inside 48 hours", () => {
    const now = new Date("2026-09-21T10:00:00");
    assert.equal(refundPolicyFor("2026-09-22", now).fraction, 0.5);
  });

  it("is none after check-in noon", () => {
    const now = new Date("2026-09-22T15:00:00");
    assert.equal(refundPolicyFor("2026-09-22", now).fraction, 0);
  });
});

describe("origin ranking", () => {
  it("prefers temple-side stays for train arrivals", () => {
    const brief = { ...DEFAULT_BRIEF, origin: "kolkata" as const, arriveBy: "train" as const, vibe: "culture" as const };
    const chanakya = getPackage("chanakya-bnr-puri")!;
    const toshali = getPackage("toshali-sands-puri")!;
    assert.ok(originFitScore(chanakya, brief) > originFitScore(toshali, brief));
    const top = matchPackages(brief).map((p) => p.id);
    assert.ok(top.length === 3);
  });

  it("lifts airport-transfer hotels for flyers", () => {
    const brief = { ...DEFAULT_BRIEF, origin: "delhi" as const, arriveBy: "fly" as const, budget: "premium" as const };
    const taj = getPackage("taj-puri-resort-spa")!;
    assert.ok(originFitScore(taj, brief) > 0);
  });

  it("keeps Jatani bus guests closer to town than Konark", () => {
    const brief = { ...DEFAULT_BRIEF, origin: "khordha" as const, arriveBy: "bus" as const };
    const town = originFitScore(getPackage("empires-hotel-puri")!, brief);
    const far = originFitScore(getPackage("toshali-sands-puri")!, brief);
    assert.ok(town > far);
  });

  it("uses explicit place flags instead of the hotel name", () => {
    const waves = getPackage("mayfair-waves-puri")!;
    const regenta = getPackage("regenta-central-puri")!;
    const empires = getPackage("empires-hotel-puri")!;
    const holiday = getPackage("holiday-resort-puri")!;
    const toshali = getPackage("toshali-sands-puri")!;
    const chanakya = getPackage("chanakya-bnr-puri")!;
    assert.equal(waves.area, "chakratirtha");
    assert.equal(holiday.area, "chakratirtha");
    assert.equal(holiday.neighborhood, "Chakratirtha Road");
    assert.equal(regenta.area, "marine-drive");
    assert.equal(empires.area, "marine-drive");
    assert.equal(regenta.nearStation, false);
    assert.equal(toshali.area, "konark");
    assert.equal(chanakya.area, "grand-road");
    assert.equal(chanakya.nearStation, true);
    assert.equal(getPackage("taj-puri-resort-spa")!.hasAirportTransfer, true);
  });

  it("lifts nearStation stays for train and bus arrivals", () => {
    const brief = { ...DEFAULT_BRIEF, origin: "kolkata" as const, arriveBy: "train" as const };
    const near = getPackage("chanakya-bnr-puri")!;
    const farMarine = getPackage("mayfair-heritage-puri")!;
    assert.equal(near.nearStation, true);
    assert.equal(farMarine.nearStation, false);
    assert.ok(originFitScore(near, brief) > originFitScore(farMarine, brief));
    assert.match(originFitReason(near, brief), /Near the station/i);
  });

  it("marks a low score as a weak match", () => {
    const brief = {
      ...DEFAULT_BRIEF,
      vibe: "adventure" as const,
      budget: "value" as const,
      style: "solo" as const,
      flexible: true,
      origin: "kolkata" as const,
      arriveBy: "road" as const,
    };
    const matches = matchPackages(brief);
    assert.equal(matches.length, 3);
    for (const stay of matches) {
      assert.equal(stay.weakMatch, stay.matchScore < 4);
    }
  });

  it("explains why a train arrival prefers Chanakya", () => {
    const brief = { ...DEFAULT_BRIEF, origin: "kolkata" as const, arriveBy: "train" as const };
    const why = originFitReason(getPackage("chanakya-bnr-puri")!, brief);
    assert.match(why, /station|temple/i);
  });
});

describe("stay quote card copy", () => {
  it("says it is checking, not that it failed, while occupancy is loading", async () => {
    const { quoteStay, stayQuoteLine, nightQuoteLabel } = await import("./inventory.ts");
    const quote = quoteStay({ packageId: "hans-coco-palms", roomId: "", checkIn: "2027-02-10", nights: 2, inventoryKnown: false });
    assert.ok(quote);
    assert.equal(quote.unknown, true);
    assert.equal(stayQuoteLine(quote, true), "Checking rooms for these dates…");
    assert.equal(stayQuoteLine(quote, false), "Couldn't check rooms for these dates.");
    for (const n of quote.nightsQuoted) {
      assert.doesNotMatch(nightQuoteLabel(n, true, true), /On request|left|Sold out/);
      assert.match(nightQuoteLabel(n, true, true), /checking$/);
      assert.doesNotMatch(nightQuoteLabel(n, true, false), /On request|left|Sold out|checking/);
    }
  });

  it("keeps the known-inventory lines unchanged", async () => {
    const { quoteStay, stayQuoteLine, nightQuoteLabel, ALLOTMENT_LABEL } = await import("./inventory.ts");
    const quote = quoteStay({ packageId: "hans-coco-palms", roomId: "", checkIn: "2027-02-10", nights: 2 });
    assert.ok(quote);
    assert.equal(quote.unknown, false);
    // `checking` is ignored once the quote is known.
    assert.equal(stayQuoteLine(quote, true), stayQuoteLine(quote, false));
    if (quote.available) {
      assert.equal(
        stayQuoteLine(quote),
        `${ALLOTMENT_LABEL}: ${quote.remaining} of ${quote.units} ${quote.occupancy}-guest rooms left for these nights.`,
      );
    }
    assert.equal(nightQuoteLabel({ date: "2027-02-10", rate: 1000, label: "", remaining: 0, released: false }, false), "On request");
    assert.equal(nightQuoteLabel({ date: "2027-02-10", rate: 1000, label: "", remaining: 0, released: true }, false), "Sold out");
    assert.match(nightQuoteLabel({ date: "2027-02-10", rate: 1000, label: "", remaining: 3, released: true }, false), /· 3 left$/);
  });
});
