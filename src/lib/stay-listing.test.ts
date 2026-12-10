import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  blankFacts,
  bookableMissing,
  containsPhotoUrl,
  deskMayWrite,
  gstinOk,
  isGuestVisible,
  photoBytesOk,
  photoPixelsOk,
  pinCodeOk,
  pinInBox,
  propertyGstSplit,
  readImageSize,
  removedRoomIds,
  roomDeleteBlocked,
  tariffAgrees,
  type StayFacts,
} from "./stay-listing.ts";

function jpeg(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(20);
  bytes.set([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08], 0);
  const view = new DataView(bytes.buffer);
  view.setUint16(7, height);
  view.setUint16(9, width);
  bytes.set([0x01, 0x01, 0x11, 0x00, 0xff, 0xd9], 11);
  return bytes;
}

function facts(patch: Partial<StayFacts> = {}): StayFacts {
  const base = blankFacts("new-stay-ab12", "Sea Inn");
  return {
    ...base,
    name: "Sea Inn",
    category: "Hotel",
    deskEmail: "desk@seainn.example",
    phoneE164: "+919876543210",
    addr1: "Marine Drive",
    city: "Puri",
    province: "Odisha",
    postalCode: "752001",
    latitude: 19.8,
    longitude: 85.83,
    pricePerNight: 5250,
    rooms: [
      { id: "standard", name: "Standard", occupancy: 2, deltaPerNight: 0, bed: "Queen", privateBathroom: true },
      { id: "larger", name: "Larger", occupancy: 3, deltaPerNight: 500, bed: "King", privateBathroom: true },
    ],
    photos: [
      { path: "/a.jpg", displayPath: "/a.jpg", roomId: null, tag: "Exterior", width: 1600, height: 900, sha256: "a" },
      { path: "/b.jpg", displayPath: "/b.jpg", roomId: "standard", tag: "Room", width: 1600, height: 900, sha256: "b" },
      { path: "/c.jpg", displayPath: "/c.jpg", roomId: "larger", tag: "Room", width: 1600, height: 900, sha256: "c" },
    ],
    ...patch,
  };
}

describe("stay listing gates", () => {
  it("rejects a short photo, a huge file, and a photo URL", () => {
    assert.equal(photoPixelsOk(1024, 683), true);
    assert.equal(photoPixelsOk(683, 1024), true);
    assert.equal(photoPixelsOk(800, 600), false);
    assert.equal(photoPixelsOk(1024, 600), false);
    assert.equal(photoBytesOk(10 * 1024 * 1024), true);
    assert.equal(photoBytesOk(10 * 1024 * 1024 + 1), false);
    const size = readImageSize(jpeg(1024, 683));
    assert.deepEqual(size, { width: 1024, height: 683 });
    assert.equal(readImageSize(jpeg(800, 600)) && photoPixelsOk(800, 600), false);
    assert.equal(containsPhotoUrl({ image: "https://cdn.example/room.jpg" }), true);
    assert.equal(containsPhotoUrl({ name: "Sea Inn" }), false);
  });

  it("rejects a bad GSTIN, PIN, and a pin outside the box", () => {
    assert.equal(gstinOk("21AAECM6873E1ZL"), true);
    assert.equal(gstinOk("NOT-A-GSTIN"), false);
    assert.equal(gstinOk(""), false);
    assert.equal(pinCodeOk("752001"), true);
    assert.equal(pinCodeOk("75200"), false);
    assert.equal(pinInBox(19.8, 85.83), true);
    assert.equal(pinInBox(28.6, 77.2), false);
  });

  it("accepts a 5% tariff and an 18% tariff, and skips a missing or mismatched tariff", () => {
    assert.equal(tariffAgrees(5250, 5000), true);
    assert.equal(tariffAgrees(11800, 10000), true);
    assert.equal(tariffAgrees(6000, 5000), false);
    const five = propertyGstSplit({
      amountInr: 10500,
      pricePerNight: 5250,
      tariffBeforeTax: 5000,
      gstin: "21AAECM6873E1ZL",
      addr1: "Marine Drive",
    });
    assert.equal(five?.rate, 5);
    assert.equal(five?.taxableInr, 10000);
    assert.equal(five?.cgstInr, 250);
    assert.equal(five?.sgstInr, 250);
    assert.equal(five?.sac, "996311");
    const eighteen = propertyGstSplit({
      amountInr: 11800,
      pricePerNight: 11800,
      tariffBeforeTax: 10000,
      gstin: "21AAECM6873E1ZL",
      addr1: "Marine Drive",
    });
    assert.equal(eighteen?.rate, 18);
    assert.equal(eighteen?.taxableInr, 10000);
    assert.equal(eighteen?.cgstInr, 900);
    assert.equal(eighteen?.sgstInr, 900);
    assert.equal(
      propertyGstSplit({
        amountInr: 5250,
        pricePerNight: 5250,
        tariffBeforeTax: null,
        gstin: "21AAECM6873E1ZL",
        addr1: "Marine Drive",
      }),
      null,
    );
    assert.equal(
      propertyGstSplit({
        amountInr: 5250,
        pricePerNight: 5250,
        tariffBeforeTax: 5000,
        gstin: "",
        addr1: "Marine Drive",
      }),
      null,
    );
  });

  it("lets a desk write its own stay and a draft it created, not another hotel", () => {
    assert.equal(deskMayWrite(["taj-puri-resort-spa"], "taj-puri-resort-spa", null), true);
    assert.equal(deskMayWrite(["taj-puri-resort-spa"], "sea-inn-ab12", "taj-puri-resort-spa"), true);
    assert.equal(deskMayWrite(["taj-puri-resort-spa"], "mayfair-heritage-puri", null), false);
    assert.equal(deskMayWrite(["taj-puri-resort-spa"], "sea-inn-ab12", "mayfair-heritage-puri"), false);
  });

  it("blocks deleting a room that a future stay still covers", () => {
    const removed = removedRoomIds(["standard", "larger"], ["standard"]);
    assert.deepEqual(removed, ["larger"]);
    assert.equal(roomDeleteBlocked(removed, ["larger"]), "larger");
    assert.equal(roomDeleteBlocked(removed, ["standard"]), null);
  });

  it("hides a draft and shows it once the bookable gate is met", () => {
    const draft = facts({ status: "draft" });
    assert.equal(isGuestVisible(draft.status), false);
    assert.deepEqual(bookableMissing(draft, true), []);
    const thin = facts({
      status: "draft",
      photos: [],
      phoneE164: "",
      gstin: "",
    });
    assert.ok(bookableMissing(thin, true).includes("property-photo"));
    assert.equal(isGuestVisible("published"), true);
    assert.equal(bookableMissing(facts({ gstin: "" }), true).includes("gstin"), false);
  });
});
