/**
 * Table v2 (owner decisions 2026-12-02, #37 and #47) composed with the batch's pack (M2-16): the
 * structuring job runs the pipeline with the pack's charset and classifies on the pack's required
 * elements. C6 (input no field consumed -> review) and C7 (structured split signals) apply whatever
 * the pack: a transliterated value keeps its input span, so it still counts as consumed.
 */
import { type ClassifyInput, classify, runPipeline, type TargetForm } from "@4x35/core";
import { describe, expect, it } from "vitest";
import { batchPack } from "../src/packs/batch-pack.js";

const T = 0.8;

async function classifyOn(
  packId: string,
  version: string,
  form: TargetForm,
  lines: string[],
  input: ClassifyInput | null = { originalLines: lines },
) {
  const pack = batchPack(packId, version);
  const r = await runPipeline(
    { id: "r", originalLines: lines },
    { pack: { id: pack.id, version: pack.version }, charset: pack.charset },
  );
  const c = classify(r.proposal, pack.classify, form, T, input ? { input } : {});
  return { pack, proposal: r.proposal, c };
}

const PACKS = [
  ["cbpr-plus-generic", "1.1.0", "hybrid"],
  ["deutsche-bank", "1.1.0", "structured"],
] as const;

describe("table v2 rules with a non-core pack", () => {
  it("the packs under test carry a charset and their own pack reference", async () => {
    for (const [id, v, form] of PACKS) {
      const { pack, c } = await classifyOn(id, v, form, ["WACHOLDERWEG 52A", "10115 BERLIN", "DE"]);
      expect(pack.charset).not.toBeNull();
      expect(c.pack).toBe(`${id}@${v}`);
    }
  });

  it.each(PACKS)(
    "%s@%s (%s): a complete record with a transliterated value is auto_approvable",
    async (id, v, form) => {
      const lines = ["Corvantisstraße 174", "04103 Leipzig", "DE"];
      const { proposal, c } = await classifyOn(id, v, form, lines);
      const street = proposal.fields.find((f) => f.element === "StrtNm");
      expect(street?.value).toBe("Corvantisstrasse");
      expect(street?.provenance.kind).toBe("transform");
      expect(c.reasons).toEqual([]);
      expect(c.state).toBe("auto_approvable");
    },
  );

  it.each(PACKS)(
    "%s@%s (%s): C6, input no field consumed sends the record to review",
    async (id, v, form) => {
      const lines = ["Brandomir Court, 5. OG", "Corvantisstraße 174", "04103 Leipzig", "DE"];
      const { c } = await classifyOn(id, v, form, lines);
      expect(c.state).toBe("needs_review");
      expect(c.reasons).toContain("classify.reason.unconsumed_input");
      // And without the record input nothing is auto-approvable, whatever the pack.
      const clean = ["Corvantisstraße 174", "04103 Leipzig", "DE"];
      const none = await classifyOn(id, v, form, clean, null);
      expect(none.c.reasons).toEqual(["classify.reason.unconsumed_input"]);
    },
  );

  it("C7 applies to the structured form under a bank pack, never to the hybrid form", async () => {
    const lines = ["162 Vintrasse Marg Connaught Place", "New Delhi 110001", "IN"];
    const structured = await classifyOn("deutsche-bank", "1.1.0", "structured", lines);
    expect(structured.c.state).toBe("needs_review");
    expect(structured.c.reasons).toEqual(["classify.reason.validators_disagree"]);
    const street = structured.c.fields.find((f) => f.element === "StrtNm");
    expect(street?.validators).toContainEqual({ id: "street.type_once", pass: false });
    const hybrid = await classifyOn("cbpr-plus-generic", "1.1.0", "hybrid", lines);
    expect(hybrid.c.state).toBe("auto_approvable");
  });
});
