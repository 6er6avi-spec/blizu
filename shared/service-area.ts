import { CITIES } from "./types.js";

export const COASTAL_CITIES = [
  "Бар",
  "Будва",
  "Котор",
  "Тиват",
  "Херцег-Нови",
  "Бечичи",
  "Петровац",
  "Сутоморе",
  "Ульцинь",
] as const;

export type ServiceAreaType = "selected" | "coast" | "country";

export function normalizeServiceCities(value: unknown, fallbackCity?: string) {
  const allowed = new Set<string>(CITIES.filter((city) => city !== "Вся Черногория"));
  const selected = Array.isArray(value)
    ? value.filter((city): city is string => typeof city === "string" && allowed.has(city))
    : [];
  const unique = [...new Set(selected)];
  return unique.length ? unique : fallbackCity && allowed.has(fallbackCity) ? [fallbackCity] : [];
}

export function expandServiceArea(type: ServiceAreaType, cities: string[]) {
  if (type === "country") return CITIES.filter((city) => city !== "Вся Черногория");
  if (type === "coast") return [...COASTAL_CITIES];
  return normalizeServiceCities(cities);
}

export function serviceAreaLabel(type: ServiceAreaType, cities: string[]) {
  if (type === "country") return "Вся Черногория";
  if (type === "coast") return "Всё побережье";
  return cities.join(", ");
}
