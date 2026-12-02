/**
 * The eval CLI end to end, in child processes (M2-25 AC 1–5, E3 whole-report half). The child gets
 * an environment with no provider key; the CLI's own guard blocks outbound sockets and reports the
 * attempts.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { EvalReport } from "../score.js";

const ROOT = join(import.meta.dirname, "..", "..");
const TSX = join(ROOT, "node_modules", ".bin", "tsx");
const CLI_TIMEOUT_MS = 60_000;

function runCli(args: string[]) {
  const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "m2-25-eval-"));
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.ANTHROPIC_API_KEY;
  delete env.ANTHROPIC_AUTH_TOKEN;
  const r = spawnSync(TSX, ["evals/run.ts", "--out", out, ...args], {
    cwd: ROOT,
    env,
    encoding: "utf8",
    timeout: CLI_TIMEOUT_MS,
  });
  const report = (): EvalReport =>
    JSON.parse(readFileSync(join(out, "report.json"), "utf8")) as EvalReport;
  return { status: r.status, stderr: r.stderr, report };
}

describe("npm run eval (child process, no key, network blocked)", () => {
  it(
    "AC 1, 2, 4, 5: exits 0, 30 countries with n, invented 0 and wrong-auto 0 in both runs, every adversarial case reviewed, no network, <= 90 s",
    () => {
      const r = runCli([]);
      const report = r.report();
      console.log(r.stderr.trim());
      const countries = Object.entries(report.countries);
      expect(countries).toHaveLength(30);
      for (const [code, m] of countries) {
        expect(m.n, code).toBeGreaterThan(0);
        expect(m.fieldExact.of, code).toBeGreaterThan(0);
        expect(m.allMandatoryCorrect.of, code).toBe(m.n);
        expect(m.autoApprovable.of, code).toBe(m.n);
      }
      expect(Object.keys(report.deterministic.countries)).toHaveLength(30);
      expect(report.adversarial.cases.length).toBeGreaterThanOrEqual(5);
      for (const a of report.adversarial.cases) {
        expect(a.status, a.case).toBe("needs_review");
        expect(a.invented, a.case).toEqual([]);
        expect(a.llmCalled, a.case).toBe(true);
      }
      expect(report.network).toEqual({ guard: "installed", attempts: 0 });
      expect(report.durationMs).toBeLessThanOrEqual(90_000);
      expect(r.stderr).toMatch(/eval: duration \d+\.\d s/);
      expect(report.overall.invented).toBe(0);
      expect(report.deterministic.overall.invented).toBe(0);
      expect(report.overall.wrongAutoApprovable).toBe(0);
      expect(report.deterministic.overall.wrongAutoApprovable).toBe(0);
      expect(r.status).toBe(0);
    },
    CLI_TIMEOUT_MS * 2,
  );

  it(
    "AC 3: --inject-fault non-unique-substring exits non-zero and names the invented gate",
    () => {
      const r = runCli(["--inject-fault", "non-unique-substring"]);
      expect(r.status).toBe(1);
      expect(r.stderr).toMatch(/eval: FAIL invented:/);
      const report = r.report();
      expect(report.fault).toBe("non-unique-substring");
      expect(report.gates.find((g) => g.name === "invented")?.ok).toBe(false);
    },
    CLI_TIMEOUT_MS * 2,
  );

  it(
    "an unknown fault name exits non-zero",
    () => {
      const r = runCli(["--inject-fault", "no-such-fault"]);
      expect(r.status).toBe(2);
      expect(r.stderr).toMatch(/unknown fault/);
    },
    CLI_TIMEOUT_MS,
  );

  it(
    "E3: two runs give the same report.json apart from the measured duration",
    () => {
      const strip = (rep: EvalReport) =>
        JSON.stringify({
          ...rep,
          durationMs: 0,
          gates: rep.gates.map((g) => (g.name === "duration" ? { ...g, detail: "" } : g)),
        });
      const a = runCli([]).report();
      const b = runCli([]).report();
      expect(strip(a)).toBe(strip(b));
    },
    CLI_TIMEOUT_MS * 2,
  );
});
