import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { coerceTraveler, defaultIdType, emptyTraveler, sharedGuestFromLead, validateTraveler, validateTravelers } from "./travelers.ts";

const lead = emptyTraveler(
  {
    fullName: "Priya Sharma",
    phone: "9876543210",
    email: "priya@example.com",
    dateOfBirth: "1990-01-15",
    nationality: "IN",
    idType: "aadhaar",
    idNumber: "4321",
    role: "lead",
  },
  0,
);

describe("validateTravelers", () => {
  it("accepts a lead plus companions who only give a name and age band", () => {
    const result = validateTravelers(
      [
        lead,
        emptyTraveler({ fullName: "Arjun Mehta", ageBand: "adult", role: "companion", nationality: "IN" }, 1),
        emptyTraveler({ fullName: "Mini Mehta", ageBand: "child_5_11", role: "companion", nationality: "IN" }, 2),
      ],
      "lead_only",
    );
    assert.equal(result.ok, true);
  });

  it("still validates a legacy full object as the lead", () => {
    const legacy = emptyTraveler({
      fullName: "Priya Sharma",
      phone: "9876543210",
      email: "priya@example.com",
      dateOfBirth: "1990-01-15",
      nationality: "IN",
      idType: "passport",
      idNumber: "J8123456",
    });
    assert.deepEqual(validateTraveler(legacy), {});
  });

  it("requires a passport when a companion is not Indian", () => {
    const result = validateTravelers(
      [
        lead,
        emptyTraveler({ fullName: "Sam Lee", ageBand: "adult", role: "companion", nationality: "GB" }, 1),
      ],
      "lead_only",
    );
    assert.equal(result.ok, false);
    assert.ok(result.errors[1]?.idNumber || result.errors[1]?.dateOfBirth);
  });

  it("accepts an international number and normalises a legacy Indian mobile", () => {
    const uk = validateTraveler(
      emptyTraveler({ ...lead, phone: "+447911123456", nationality: "GB", idType: "passport", idNumber: "123456789" }),
    );
    assert.equal(uk.phone, undefined);
    const us = validateTraveler(
      emptyTraveler({
        ...lead,
        phone: "+12025550123",
        nationality: "US",
        idType: "passport",
        idNumber: "123456789",
      }),
    );
    assert.equal(us.phone, undefined);
    assert.equal(coerceTraveler({ phone: "9876543210", nationality: "IN" })?.phone, "+919876543210");
    const rejected = validateTraveler(emptyTraveler({ ...lead, phone: "+915876543210" }));
    assert.match(rejected.phone ?? "", /10-digit Indian/);
  });

  it("checks the emergency phone only when it is filled", () => {
    assert.equal(validateTraveler(lead).emergencyPhone, undefined);
    const bad = validateTraveler(emptyTraveler({ ...lead, emergencyPhone: "12345" }));
    assert.ok(bad.emergencyPhone);
  });

  it("rejects UK and accepts GB", () => {
    const uk = validateTraveler(emptyTraveler({ ...lead, nationality: "UK" }));
    assert.match(uk.nationality ?? "", /list/);
    const gb = validateTraveler(
      emptyTraveler({ ...lead, nationality: "GB", idType: "passport", idNumber: "123456789", phone: "+447911123456" }),
    );
    assert.equal(gb.nationality, undefined);
  });

  it("defaults a non-Indian guest to a passport", () => {
    assert.equal(defaultIdType("US"), "passport");
    assert.equal(defaultIdType("IN"), "aadhaar");
  });
});

describe("sharedGuestFromLead", () => {
  it("copies contact and arrival details and leaves identity on the companion", () => {
    const source = emptyTraveler({
      ...lead,
      nationality: "US",
      phone: "+14155552671",
      email: "priya@example.com",
      emergencyName: "Asha Sharma",
      emergencyPhone: "+14155552672",
      arrivedFrom: "San Francisco",
      arrivalTime: "18:30",
      arrivalPurpose: "tourism",
      previousStay: "Delhi",
      nextDestination: "Bhubaneswar",
      oci: true,
      specialRequests: "Late dinner",
    });
    const companion = emptyTraveler({
      fullName: "Arjun Mehta",
      dateOfBirth: "2014-04-02",
      gender: "male",
      ageBand: "child_5_11",
      idNumber: "9988",
      idType: "aadhaar",
      specialRequests: "No nuts",
      role: "companion",
    }, 1);
    const patch = sharedGuestFromLead(source, companion);
    assert.equal(patch.nationality, "US");
    assert.equal(patch.phone, "+14155552671");
    assert.equal(patch.email, "priya@example.com");
    assert.equal(patch.emergencyName, "Asha Sharma");
    assert.equal(patch.arrivedFrom, "San Francisco");
    assert.equal(patch.arrivalPurpose, "tourism");
    assert.equal(patch.oci, true);
    assert.equal(patch.idType, undefined);
    assert.equal(patch.fullName, undefined);
    assert.equal(patch.dateOfBirth, undefined);
    assert.equal(patch.gender, undefined);
    assert.equal(patch.ageBand, undefined);
    assert.equal(patch.idNumber, undefined);
    assert.equal(patch.specialRequests, undefined);
  });

  it("sets the ID type from the copied nationality when this guest has no ID number", () => {
    const source = emptyTraveler({ nationality: "GB", role: "lead" });
    const companion = emptyTraveler({ idNumber: "", idType: "aadhaar", role: "companion" }, 1);
    assert.equal(sharedGuestFromLead(source, companion).idType, "passport");
  });
});
