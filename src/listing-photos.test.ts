import { test } from "node:test";
import assert from "node:assert/strict";
import { validateListingPhotos } from "./listing-photos.js";

test("listing photo validation accepts supported image formats", () => {
  const files = [
    new File(["jpeg"], "camera.jpg", { type: "image/jpeg" }),
    new File(["png"], "camera.png", { type: "image/png" }),
    new File(["webp"], "camera.webp", { type: "image/webp" }),
  ];
  assert.equal(validateListingPhotos(files), null);
});

test("listing photo validation reports the specific unsupported file", () => {
  const files = [
    new File(["jpeg"], "good.jpg", { type: "image/jpeg" }),
    new File(["gif"], "unsupported.gif", { type: "image/gif" }),
  ];
  assert.ok((validateListingPhotos(files) ?? "").includes("unsupported.gif"));
});
