// The packs the mapping screen offers (M2-05): `core-minimal@0.1.0` (structural checks, in core) and
// every published rule pack of `packages/rulepacks` (test packs `_…` excluded), each with the forms
// it allows per message version. A pack added under `packages/rulepacks/packs/` appears here with no
// code change. Wording on screen is "checked against <pack>@<version>", never a bank's acceptance.
// Only one version of each pack id is offered (BL-01 7301083196): the latest, unless `OFFERED_VERSIONS`
// pins an older one (BL-01 7312310331, 7312311468). Any other version still on
// disk (a batch may reference it) resolves when it is asked for by version (`findPack`).
import { CORE_MINIMAL, MESSAGE_VERSIONS, TARGET_FORMS, type TargetForm } from "@4x35/core";
import { listPacks, loadPack, offeredOf, refString } from "@4x35/rulepacks";

export interface PackOption {
  readonly id: string;
  readonly version: string;
  /** `<id>@<version>`. */
  readonly ref: string;
  readonly title: string;
  /** ISO date, or null when the pack states none ("not set"). */
  readonly effectiveFrom: string | null;
  readonly sources: readonly { title: string; url: string; retrieved: string }[];
  readonly messageVersions: readonly { version: string; forms: readonly TargetForm[] }[];
  /** Forms allowed for at least one message version: what a master list may choose. */
  readonly forms: readonly TargetForm[];
}

const CORE_OPTION: PackOption = Object.freeze({
  id: CORE_MINIMAL.id,
  version: CORE_MINIMAL.version,
  ref: refString(CORE_MINIMAL),
  title: CORE_MINIMAL.description,
  effectiveFrom: null,
  sources: [],
  messageVersions: MESSAGE_VERSIONS.map((version) => ({ version, forms: [...TARGET_FORMS] })),
  forms: [...TARGET_FORMS],
});

let cached: readonly PackOption[] | undefined;

/**
 * Every known pack, every version on disk: core-minimal first, then the rule packs sorted by
 * reference (read once). The picker shows `offeredPacks()`, the latest version of each.
 */
export function defaultPacks(): readonly PackOption[] {
  cached ??= readPacks();
  return cached;
}

function readPacks(): readonly PackOption[] {
  const out: PackOption[] = [CORE_OPTION];
  for (const ref of listPacks()) {
    if (ref.id.startsWith("_")) continue;
    const p = loadPack(ref);
    const messageVersions = Object.entries(p.messageVersions).flatMap(([version, policy]) =>
      policy ? [{ version, forms: TARGET_FORMS.filter((f) => policy.forms.includes(f)) }] : [],
    );
    out.push({
      id: p.id,
      version: p.version,
      ref: refString(p),
      title: p.title,
      effectiveFrom: p.effective_from === "not_set" ? null : p.effective_from,
      sources: p.sources.map((s) => ({ title: s.title, url: s.url, retrieved: s.retrieved })),
      messageVersions,
      forms: TARGET_FORMS.filter((f) => messageVersions.some((m) => m.forms.includes(f))),
    });
  }
  return out;
}

let provider: () => readonly PackOption[] = defaultPacks;

/** The packs on offer now: one version per pack id (`offeredOf`: a pinned one, else the highest), in the provider's order. */
export function offeredPacks(): readonly PackOption[] {
  const all = provider();
  const latest = new Set(offeredOf(all).map(refString));
  return all.filter((p) => latest.has(p.ref));
}

/** A known pack by id and version, offered or not (an older version on disk still resolves). */
export function findPack(id: string, version: string): PackOption | undefined {
  return provider().find((p) => p.id === id && p.version === version);
}

/** Test seam: replaces the pack list; returns a function that restores the previous one. */
export function configurePacks(next: () => readonly PackOption[]): () => void {
  const previous = provider;
  provider = next;
  return () => {
    provider = previous;
  };
}
