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

/** Стоит в объявлении вместо города, если услугу оказывают на расстоянии. */
export const ONLINE = "Онлайн";

export type ServiceAreaType = "selected" | "coast" | "country" | "online";

export function normalizeServiceCities(value: unknown, fallbackCity?: string) {
  const allowed = new Set<string>(CITIES.filter((city) => city !== "Вся Черногория"));
  const selected = Array.isArray(value)
    ? value.filter((city): city is string => typeof city === "string" && allowed.has(city))
    : [];
  const unique = [...new Set(selected)];
  return unique.length ? unique : fallbackCity && allowed.has(fallbackCity) ? [fallbackCity] : [];
}

export function expandServiceArea(type: ServiceAreaType, cities: string[]) {
  if (type === "online") return [ONLINE];
  if (type === "country") return CITIES.filter((city) => city !== "Вся Черногория");
  if (type === "coast") return [...COASTAL_CITIES];
  return normalizeServiceCities(cities);
}

/** Определяет вид зоны по сохранённому списку: сам вид в базе не хранится. */
export function serviceAreaTypeOf(cities: string[]): ServiceAreaType {
  const covers = (area: string[]) =>
    cities.length === area.length && area.every((city) => cities.includes(city));
  if (cities.includes("Вся Черногория") || covers(expandServiceArea("country", []))) return "country";
  return covers(expandServiceArea("coast", [])) ? "coast" : "selected";
}

export function serviceAreaLabel(type: ServiceAreaType, cities: string[]) {
  if (type === "online") return ONLINE;
  if (type === "country") return "Вся Черногория";
  if (type === "coast") return "Всё побережье";
  return cities.join(", ");
}
