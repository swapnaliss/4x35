// The template of each demo country (M2-24).
import { ASIA_PACIFIC } from "./asia-pacific.js";
import { EUROPE } from "./europe.js";
import type { CountryTemplate } from "./index.js";
import { MIDEAST_LATAM } from "./mideast-latam.js";
import { NORTH_AMERICA } from "./north-america.js";

export const TEMPLATES: ReadonlyMap<string, CountryTemplate> = new Map(
  [...ASIA_PACIFIC, ...MIDEAST_LATAM, ...EUROPE, ...NORTH_AMERICA].map((t) => [t.country, t]),
);

export function templateOf(country: string): CountryTemplate {
  const t = TEMPLATES.get(country);
  if (!t) throw new Error(`no template for ${country}`);
  return t;
}
