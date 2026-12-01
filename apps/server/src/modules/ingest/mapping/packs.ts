// The packs the mapping screen offers (M2-05): `core-minimal@0.1.0` (structural checks, in core) and
// every published rule pack of `packages/rulepacks` (test packs `_…` excluded), each with the forms
// it allows per message version. A pack added under `packages/rulepacks/packs/` appears here with no
// code change. Wording on screen is "checked against <pack>@<version>", never a bank's acceptance.
import { CORE_MINIMAL, MESSAGE_VERSIONS, TARGET_FORMS, type TargetForm } from "@4x35/core";
import { listPacks, loadPack, refString } from "@4x35/rulepacks";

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

/** Every offered pack: core-minimal first, then the rule packs sorted by reference (read once). */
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

/** The packs on offer now. */
export function offeredPacks(): readonly PackOption[] {
  return provider();
}

/** Test seam: replaces the pack list; returns a function that restores the previous one. */
export function configurePacks(next: () => readonly PackOption[]): () => void {
  const previous = provider;
  provider = next;
  return () => {
    provider = previous;
  };
}
