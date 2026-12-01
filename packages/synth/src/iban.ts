// IBAN check digits (ISO 13616, ISO 7064 MOD 97-10) for synthetic accounts (M2-24 S4).
import type { Rng } from "./rng.js";

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** The remainder mod 97 of the IBAN's numeric form (country and check digits moved to the end). */
function mod97(rearranged: string): number {
  let r = 0;
  for (const ch of rearranged) {
    const code = ch >= "A" && ch <= "Z" ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of code) r = (r * 10 + (d.charCodeAt(0) - 48)) % 97;
  }
  return r;
}

/** True when `iban` (no spaces, upper case) has the right shape and passes mod-97. */
export function isValidIban(iban: string): boolean {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{8,30}$/.test(iban)) return false;
  return mod97(iban.slice(4) + iban.slice(0, 4)) === 1;
}

/** The IBAN for `country` and `bban`, with computed check digits. */
export function ibanOf(country: string, bban: string): string {
  const check = 98 - mod97(`${bban}${country}00`);
  return `${country}${String(check).padStart(2, "0")}${bban}`;
}

/** A random BBAN of `shape` (`n` digit, `a` capital letter, `c` either). */
export function randomBban(rng: Rng, shape: string): string {
  let out = "";
  for (const s of shape) {
    if (s === "n") out += String(rng.int(10));
    else if (s === "a") out += rng.pick([...LETTERS]);
    else out += rng.chance(0.5) ? String(rng.int(10)) : rng.pick([...LETTERS]);
  }
  return out;
}
