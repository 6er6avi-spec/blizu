import { test } from "node:test";
import assert from "node:assert/strict";
import { responseDeadline } from "./pm104-response-timeout.js";

test("PM-104 counts four hours only inside Montenegro working hours", () => {
  assert.equal(
    responseDeadline("2026-12-28T06:00:00.000Z"),
    "2026-12-28T11:00:00.000Z",
    "a 07:00 local message starts counting at 08:00",
  );
  assert.equal(
    responseDeadline("2026-12-28T20:00:00.000Z"),
    "2026-12-29T10:00:00.000Z",
    "one hour before 22:00 plus three hours next morning",
  );
  assert.equal(
    responseDeadline("2026-12-28T22:00:00.000Z"),
    "2026-12-29T11:00:00.000Z",
    "night hours are excluded",
  );
});
