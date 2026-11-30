/**
 * The closed, versioned transform table (ADR 0008), version `transform-table@2` (M2-10). A
 * `transform` provenance names one entry by `id` and `version`, or an ordered chain of entries; the
 * Proposal constructor replays it on the cited input span. Nothing outside this table can produce a
 * value, and transliteration happens only through it (ADR 0018).
 *
 * A chain is recorded without a new provenance shape: its id lists the members as `id@version`
 * joined by `>` (`iso9-cyrillic@1>latin-ascii@1`) and its version is the table version (2).
 * `getTransform` resolves it to the composition of its members, so the constructor checks the whole
 * chain, and `transformChain` lists the members in order.
 */
import { countryAlias } from "./country-alias.js";
import { encodeIso9 } from "./iso9-cyrillic.js";
import { latinAscii } from "./latin-ascii.js";
import { POSTCODE_FORMAT_COUNTRIES, postcodeFormatter } from "./postcode-format.js";

export interface TransformDef {
  readonly id: string;
  readonly version: number;
  readonly description: string;
  /** Pure and total: same input, same output, no I/O. */
  readonly apply: (text: string) => string;
}

export interface TransformRef {
  readonly id: string;
  readonly version: number;
}

export const TRANSFORM_TABLE_VERSION = "transform-table@2";
/** The `version` of a chain id: the table version that defines its members. */
export const CHAIN_VERSION = 2;
const CHAIN_SEPARATOR = ">";

function def(id: string, version: number, description: string, apply: (t: string) => string) {
  return Object.freeze({ id, version, description, apply }) satisfies TransformDef;
}

/** Any Unicode whitespace (`\s` with the `u` flag covers tab, NBSP, ideographic space, ...). */
const WHITESPACE_RUN = /\s+/gu;

export const TRANSFORMS: readonly TransformDef[] = Object.freeze([
  def("nfc", 1, "Unicode NFC normalisation", (t) => t.normalize("NFC")),
  def(
    "whitespace.collapse",
    1,
    "Collapse every run of Unicode whitespace to one U+0020 and trim both ends",
    (t) => t.replace(WHITESPACE_RUN, " ").trim(),
  ),
  def("case.upper", 1, "Locale-independent upper case (String.prototype.toUpperCase)", (t) =>
    t.toUpperCase(),
  ),
  def(
    "country-alias",
    1,
    "ISO 3166 alpha-2/alpha-3 code, chromium-i18n name or closed alias -> ISO alpha-2",
    countryAlias,
  ),
  def(
    "iso9-cyrillic",
    1,
    "ISO 9:1995 Cyrillic -> Latin (Slavic alphabets and historic letters)",
    encodeIso9,
  ),
  def("latin-ascii", 1, "ICU-style Latin-ASCII folding", latinAscii),
  ...POSTCODE_FORMAT_COUNTRIES.flatMap((cc) => {
    const f = postcodeFormatter(cc);
    return f
      ? [
          def(
            `postcode-format.${cc.toLowerCase()}`,
            1,
            `${cc} postcode normalisation, checked against the chromium-i18n zip pattern`,
            f,
          ),
        ]
      : [];
  }),
]);

export type TransformId = string;

export const TRANSFORM_IDS: readonly TransformId[] = Object.freeze(TRANSFORMS.map((t) => t.id));

function entry(id: string, version: number): TransformDef | undefined {
  return TRANSFORMS.find((t) => t.id === id && t.version === version);
}

/** The chain id of an ordered list of entries (two or more), e.g. `iso9-cyrillic@1>latin-ascii@1`. */
export function chainId(members: readonly TransformRef[]): string {
  return members.map((m) => `${m.id}@${m.version}`).join(CHAIN_SEPARATOR);
}

/** The ordered members a transform reference stands for: itself, or the members of a chain. */
export function transformChain(ref: TransformRef): TransformRef[] | undefined {
  if (!ref.id.includes(CHAIN_SEPARATOR)) {
    return entry(ref.id, ref.version) ? [{ id: ref.id, version: ref.version }] : undefined;
  }
  if (ref.version !== CHAIN_VERSION) return undefined;
  const members: TransformRef[] = [];
  for (const part of ref.id.split(CHAIN_SEPARATOR)) {
    const m = /^([^@>]+)@(\d+)$/.exec(part);
    if (!m) return undefined;
    const member = { id: m[1] ?? "", version: Number(m[2]) };
    if (!entry(member.id, member.version)) return undefined;
    members.push(member);
  }
  return members.length >= 2 ? members : undefined;
}

/** The entry or chain with exactly this id and version, or undefined. */
export function getTransform(id: string, version: number): TransformDef | undefined {
  if (!id.includes(CHAIN_SEPARATOR)) return entry(id, version);
  const members = transformChain({ id, version });
  if (!members) return undefined;
  const fns = members.map((m) => (entry(m.id, m.version) as TransformDef).apply);
  return Object.freeze({
    id,
    version,
    description: `chain: ${members.map((m) => m.id).join(" then ")}`,
    apply: (t: string) => fns.reduce((acc, f) => f(acc), t),
  });
}

/** A reference for one entry or an ordered chain of entries (single entries keep their own id). */
export function transformRef(members: readonly TransformRef[]): TransformRef {
  if (members.length === 0) throw new TypeError("transformRef: no members");
  const only = members[0];
  if (members.length === 1 && only) return { id: only.id, version: only.version };
  return { id: chainId(members), version: CHAIN_VERSION };
}
