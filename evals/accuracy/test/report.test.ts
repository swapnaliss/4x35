/**
 * M3-07 AC 3, 4 and 6 on the committed report: a row per country with n, separate tables for the
 * two sets, the reference named next to every hand-labelled figure, the README in sync, and no
 * wording that claims what a bank will do.
 */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { BEGIN, END, run, section, withSection } from "../readme-snippet.js";
import type { AccuracyReport } from "../report.js";
import { HAND_LABELLED_REFERENCE, LLM_ASSISTED_LABEL } from "../report.js";
import { loadHandLabelled, loadSynthetic } from "../score.js";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const report = JSON.parse(
  readFileSync(`${ROOT}evals/reports/accuracy.json`, "utf8"),
) as AccuracyReport;
const md = readFileSync(`${ROOT}evals/reports/accuracy.md`, "utf8");

const codes = (records: readonly { country: string }[]) =>
  [...new Set(records.map((r) => r.country))].sort();

describe("AC 3: one row per country, with n, per set", () => {
  it("hand-labelled: every form has a row for every gold country and n adds up", () => {
    const gold = loadHandLabelled();
    for (const f of report.handLabelled.deterministic.forms) {
      expect(f.countries.map((c) => c.country)).toEqual(codes(gold));
      expect(f.countries.reduce((a, c) => a + c.n, 0)).toBe(gold.length);
      for (const c of f.countries) {
        expect(c.n).toBe(gold.filter((g) => g.country === c.country).length);
        expect(c.smallSample).toBe(c.n < report.smallSampleBelow);
      }
    }
    expect(report.handLabelled.deterministic.forms.map((f) => f.form)).toEqual([
      "structured",
      "hybrid",
    ]);
  });

  it("synthetic: one structured table with a row for every country", () => {
    const gold = loadSynthetic();
    const forms = report.synthetic.deterministic.forms;
    expect(forms.map((f) => f.form)).toEqual(["structured"]);
    expect(forms[0]?.countries.map((c) => c.country)).toEqual(codes(gold));
    expect(forms[0]?.total.n).toBe(gold.length);
  });

  it("the sets are in separate tables, hand-labelled first, and every hand-labelled caption names its reference", () => {
    const hand = md.indexOf("### Headline: deterministic pipeline on the hand-labelled set v1");
    const llm = md.indexOf(`### LLM-assisted on the hand-labelled set v1: ${LLM_ASSISTED_LABEL}`);
    const synth = md.indexOf("### Synthetic set (reported separately)");
    expect(hand).toBeGreaterThanOrEqual(0);
    expect(llm).toBeGreaterThan(hand);
    expect(synth).toBeGreaterThan(llm);
    const captions = md
      .slice(hand, llm)
      .split("\n")
      .filter((l) => l.startsWith("**"));
    expect(captions).toHaveLength(2);
    for (const c of captions) expect(c).toContain(HAND_LABELLED_REFERENCE);
    expect(md.slice(synth)).not.toContain(HAND_LABELLED_REFERENCE);
  });

  it("the hand-labelled precision is labelled in-sample, with the synthetic precision next to it", () => {
    const hand = md.indexOf("### Headline: deterministic pipeline on the hand-labelled set v1");
    const llm = md.indexOf(`### LLM-assisted on the hand-labelled set v1: ${LLM_ASSISTED_LABEL}`);
    const note = md
      .slice(hand, llm)
      .split("\n")
      .find((l) => l.startsWith("In-sample: precision on this set."));
    const p = report.synthetic.deterministic.forms[0]?.total.autoApprovablePrecision;
    expect(p?.pct).not.toBeNull();
    expect(note).toContain(`${p?.pct?.toFixed(1)}% (${p?.count}/${p?.of})`);
    expect(note).toContain("not used for tuning");
  });

  it("deterministic and LLM-assisted results are separate blocks; the LLM block is never blended", () => {
    for (const set of [report.handLabelled, report.synthetic]) {
      expect(set.deterministic.mode).toBe("deterministic");
      expect(set.llmAssisted.mode).toBe("llm-assisted");
      expect(set.llmAssisted.status).toBe("not-measured");
      expect(set.llmAssisted.forms).toEqual([]);
    }
    expect(report.pipeline).toEqual({ dataset: "off", llm: "off" });
  });

  it("GB, NL and CA carry the partial-postcode note in the hand-labelled set (BL-01 7307012748)", () => {
    for (const f of report.handLabelled.deterministic.forms) {
      const noted = f.countries.filter((c) => c.notes.includes("partial-postcode"));
      expect(noted.map((c) => c.country)).toEqual(["CA", "GB", "NL"]);
    }
  });
});

describe("AC 4: README Accuracy section", () => {
  it("equals accuracy.md byte for byte", () => {
    expect(section(readFileSync(`${ROOT}README.md`, "utf8"))).toBe(md);
  });

  it("withSection replaces only the text between the markers", () => {
    const readme = `# x\n\n## Accuracy\n${BEGIN}\nold\n${END}\n\n## Next\n`;
    const out = withSection(readme, "new\n");
    expect(out).toBe(`# x\n\n## Accuracy\n${BEGIN}\nnew\n${END}\n\n## Next\n`);
    expect(section(out)).toBe("new\n");
  });
  it("the CLI: --check exits 1 on a stale section and 0 once written; no target exits 2", () => {
    const dir = mkdtempSync(join(tmpdir(), "acc-readme-"));
    const reportPath = join(dir, "accuracy.md");
    const readmePath = join(dir, "README.md");
    writeFileSync(reportPath, "| a | 1 |\n");
    writeFileSync(readmePath, `## Accuracy\n${BEGIN}\nstale\n${END}\n`);
    expect(run(["--check", readmePath], reportPath)).toBe(1);
    expect(run([readmePath], reportPath)).toBe(0);
    expect(run(["--check", readmePath], reportPath)).toBe(0);
    expect(readFileSync(readmePath, "utf8")).toBe(`## Accuracy\n${BEGIN}\n| a | 1 |\n${END}\n`);
    expect(run(["--check"], reportPath)).toBe(2);
  });

  it("a README without the markers is refused, never rewritten", () => {
    expect(() => withSection("# no markers\n", "x")).toThrow(/accuracy:begin/);
    expect(section("# no markers\n")).toBeNull();
  });
});

describe("AC 6: no bank-acceptance wording", () => {
  it("the report says 'checked against <pack>@<version>' and never what a bank will do", () => {
    expect(md).toMatch(/Checked against `core-minimal@0\.1\.0`/);
    expect(md).not.toMatch(/will (accept|reject)|compliant|certified|approved by the bank/i);
    expect(JSON.stringify(report)).not.toMatch(/will (accept|reject)/i);
  });

  it("banned-phrase scan: accuracy.md, every string in accuracy.json and the page's i18n strings", () => {
    const BANNED =
      /will (be )?(accept|reject)|accepted by|rejected by|bank-approved|approved by the bank|compliant|certified|guarantee/i;
    const strings = (v: unknown): string[] =>
      typeof v === "string"
        ? [v]
        : Array.isArray(v)
          ? v.flatMap(strings)
          : v && typeof v === "object"
            ? Object.values(v).flatMap(strings)
            : [];
    const en = JSON.parse(readFileSync(`${ROOT}apps/web/src/i18n/en.json`, "utf8")) as {
      accuracy: unknown;
    };
    const page = strings(en.accuracy);
    expect(page.length).toBeGreaterThan(50);
    for (const s of [md, ...strings(report), ...page]) expect(s).not.toMatch(BANNED);
    // The scan bites: a planted sentence is caught.
    expect("The bank will accept this file.").toMatch(BANNED);
  });
});
