import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { allowRequest, requestCoolingDown } from "./rate-limit.ts";

describe("desk key misses", () => {
  it("pauses after the counted failures and does not count a pause as another try", () => {
    const name = `desk-key-miss-test-${Date.now()}`;
    for (let i = 0; i < 10; i += 1) assert.equal(allowRequest(name, 10, 60_000), true);
    assert.equal(requestCoolingDown(name, 10), true);
    assert.equal(allowRequest(name, 10, 60_000), false);
  });
});
