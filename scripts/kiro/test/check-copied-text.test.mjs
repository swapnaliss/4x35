/**
 * AC 5 (M3-05), P-AUTH-1: a pack shares no run of 12 or more consecutive words with the guide text
 * captured in docs/evidence/. P2 (design.md): the tokenizer keeps the contract of
 * packages/rulepacks/test/no-copied-text.test.ts (NFKC, lowercase, runs of letters and digits).
 */
import assert from "node:assert/strict";
import { join } from "node:path";
import { describe, it } from "node:test";
import fc from "fast-check";
import { captureFor, checkFile, copiedRun, textsOf, WINDOW } from "../check-copied-text.mjs";
import { REPO_ROOT, words } from "../lib.mjs";
import { allPacks } from "../rulepack-saved.mjs";
import { FIXTURES, runScript } from "./helpers.mjs";

const NUM_RUNS = 200;

/** An independent tokenizer oracle: walk code points, keep letters and digits. */
function oracleWords(text) {
  const out = [];
  let cur = "";
  for (const ch of text.normalize("NFKC").toLowerCase()) {
    if (/[\p{L}\p{N}]/u.test(ch)) cur += ch;
    else if (cur !== "") {
      out.push(cur);
      cur = "";
    }
  }
  if (cur !== "") out.push(cur);
  return out;
}

/** True when `a` and `b` share a run of `n` consecutive words (brute force). */
function oracleShares(a, b, n = WINDOW) {
  for (let i = 0; i + n <= a.length; i++) {
    for (let j = 0; j + n <= b.length; j++) {
      let k = 0;
      while (k < n && a[i + k] === b[j + k]) k++;
      if (k === n) return true;
    }
  }
  return false;
}

describe("check-copied-text", () => {
  it("fails on the planted fixture and names the copied run (exit 1)", () => {
    const r = runScript("check-copied-text.mjs", ["scripts/kiro/test/fixtures/copied-pack.json"]);
    assert.equal(r.status, 1, r.out);
    assert.match(
      r.out,
      /COPIED .*rules\[1\]\.note: 12-word run from scripts\/kiro\/test\/fixtures\/synthetic-guide\.txt/,
    );
  });

  it("passes on a clean paraphrase of the same synthetic capture (exit 0)", () => {
    const r = runScript("check-copied-text.mjs", ["scripts/kiro/test/fixtures/clean-pack.json"]);
    assert.equal(r.status, 0, r.out);
  });

  it("takes the capture as an argument too, and checks a plain text file", () => {
    const capture = join(FIXTURES, "synthetic-guide.txt");
    const r = runScript("check-copied-text.mjs", [join(FIXTURES, "clean-pack.json"), capture]);
    assert.equal(r.status, 0, r.out);
    const t = runScript("check-copied-text.mjs", [capture, capture]);
    assert.equal(t.status, 1, t.out); // a capture is a copy of itself
  });

  it("exits 3 when a capture the pack needs is missing, 2 on bad input", () => {
    const r = runScript("check-copied-text.mjs", [
      join(FIXTURES, "clean-pack.json"),
      "--root",
      FIXTURES,
    ]);
    assert.equal(r.status, 3, r.out);
    assert.equal(runScript("check-copied-text.mjs", []).status, 2);
    assert.equal(runScript("check-copied-text.mjs", ["no/such/file.json"]).status, 2);
  });

  it("resolves sources.json evidence to the extracted capture, and skips schemas and own documents", () => {
    assert.deepEqual(captureFor("docs/evidence/sources.json#iso-xsd-pain-001-001-09", REPO_ROOT), {
      skip: "iso-xsd-pain-001-001-09: a schema, not guide text",
    });
    assert.match(captureFor("docs/evidence/datasets.md", REPO_ROOT).skip, /project document/);
    assert.match(captureFor("docs/evidence/sources.json#no-such-id", REPO_ROOT).missing, /not in/);
    const pmpg = captureFor("docs/evidence/sources.json#pmpg-hybrid-grace-period-guide", REPO_ROOT);
    assert.ok(
      pmpg.capture === "docs/evidence/pmpg-hybrid-grace-period-guide.txt" ||
        /not extracted/.test(pmpg.missing),
    );
  });

  it("checks every string except the bibliographic fields of sources", () => {
    const paths = textsOf({
      id: "x",
      sources: [{ id: "s", url: "u", title: "t", docVersion: "v", retrieved: "r", evidence: "e" }],
      rules: [{ note: "n", sourceRef: "s#1" }],
    }).map((t) => t.path);
    assert.deepEqual(paths, ["id", "rules[0].note", "rules[0].sourceRef"]);
  });

  const packs = allPacks(REPO_ROOT);
  const missing = packs.flatMap((p) => checkFile(p.rel).missing);
  it("every committed pack passes against its evidence captures", {
    skip: missing.length > 0 && `captures not extracted: ${missing.join("; ")}`,
  }, () => {
    assert.ok(packs.length > 0);
    for (const p of packs) {
      const r = checkFile(p.rel);
      assert.deepEqual(r.hits, [], p.rel);
    }
  });

  it("P2: words() matches the reference tokenizer contract", () => {
    const piece = fc.oneof(
      fc.constantFrom(
        "Straße",
        "ÅRHUS",
        "東京都",
        "मुंबई",
        "القاهرة",
        "Москва",
        "ﬁle",
        "Ｔｏｗｎ",
        "é",
        "No.",
        "12/3",
        "1º",
      ),
      fc.constantFrom(" ", "\t", " ", "\n", ", ", "-", "_", "|", "　"),
      fc.string({ maxLength: 6 }),
    );
    fc.assert(
      fc.property(fc.array(piece, { maxLength: 30 }), (parts) => {
        const text = parts.join("");
        assert.deepEqual(words(text), oracleWords(text));
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it("P-AUTH-1: a run of 12 or more shared words is found exactly when one exists", () => {
    const pool = [
      "town",
      "name",
      "country",
      "street",
      "line",
      "post",
      "code",
      "bank",
      "hybrid",
      "rule",
      "addr",
      "form",
    ];
    const wordsArb = (min, max) =>
      fc.array(fc.constantFrom(...pool), { minLength: min, maxLength: max });
    const decorate = (ws, seed) =>
      ws.map((w, i) => (seed[i % seed.length] ? w.toUpperCase() : w)).join(seed[0] ? ", " : " ");
    fc.assert(
      fc.property(
        wordsArb(0, 40),
        wordsArb(12, 40),
        wordsArb(0, 30),
        fc.boolean(),
        fc.array(fc.boolean(), { minLength: 1, maxLength: 5 }),
        (prefix, capture, suffix, plant, seed) => {
          const noteWords = plant
            ? [...prefix, ...capture.slice(0, WINDOW + (prefix.length % 3)), ...suffix]
            : [...prefix, ...suffix];
          const note = decorate(noteWords, seed);
          const cap = capture.join(" ");
          const found = copiedRun(note, cap);
          const expected = oracleShares(oracleWords(note), oracleWords(cap));
          assert.equal(found !== undefined, expected);
          if (plant) assert.ok(found !== undefined);
          if (found !== undefined) assert.equal(found.split(" ").length, WINDOW);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});
