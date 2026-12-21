import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { COASTAL_CITIES, expandServiceArea, normalizeServiceCities, serviceAreaLabel } from "./service-area.js";

describe("service areas", () => {
  it("expands the coast preset to the configured coastal cities", () => {
    assert.deepEqual(expandServiceArea("coast", []), [...COASTAL_CITIES]);
  });

  it("expands the country preset to every city except the all-country search option", () => {
    const cities = expandServiceArea("country", []);
    assert.equal(cities.length, 12);
    assert.ok(cities.includes("Подгорица"));
    assert.ok(!cities.includes("Вся Черногория"));
  });

  it("deduplicates and validates manually selected cities", () => {
    assert.deepEqual(normalizeServiceCities(["Бар", "Бар", "Подгорица", "unknown"]), ["Бар", "Подгорица"]);
  });

  it("uses the legacy city when no service cities were saved", () => {
    assert.deepEqual(normalizeServiceCities([], "Будва"), ["Будва"]);
  });

  it("formats the preset labels", () => {
    assert.equal(serviceAreaLabel("coast", []), "Всё побережье");
    assert.equal(serviceAreaLabel("country", []), "Вся Черногория");
    assert.equal(serviceAreaLabel("selected", ["Бар", "Будва"]), "Бар, Будва");
  });
});
