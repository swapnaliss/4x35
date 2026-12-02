/**
 * `npm run eval` (M2-25, `.kiro/specs/evals/`): the agent eval on recorded responses, no network.
 *
 *   npm run eval                                   # writes evals/out/report.{json,md}; exit 1 on a failed gate
 *   npm run eval -- --inject-fault non-unique-substring   # harness-only fault; must exit non-zero
 *   npm run eval -- --write-baseline               # writes evals/baseline.json from this run (a reviewed change)
 *   npm run eval -- --out <dir>
 *
 * Order matters: the network guard and any fault hook are installed before `./harness.js` is
 * imported, because that import loads core's pipeline and the LLM adapter.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { injectFault, isFault } from "./faults/hooks.js";
import { installNetworkGuard } from "./network.js";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

interface Args {
  fault: string | null;
  out: string;
  writeBaseline: boolean;
}

function parseArgs(argv: readonly string[]): Args {
  const args: Args = { fault: null, out: join(ROOT, "evals/out"), writeBaseline: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--inject-fault") args.fault = argv[++i] ?? "";
    else if (a === "--out") args.out = resolve(argv[++i] ?? "");
    else if (a === "--write-baseline") args.writeBaseline = true;
    else throw new Error(`unknown argument ${a}`);
  }
  return args;
}

async function main(): Promise<number> {
  const startedAt = performance.now();
  const log = (line: string) => process.stderr.write(`${line}\n`);
  const args = parseArgs(process.argv.slice(2));
  const guard = installNetworkGuard();
  let swaps: (() => number) | null = null;
  if (args.fault !== null) {
    if (!isFault(args.fault)) {
      log(`eval: unknown fault "${args.fault}"`);
      return 2;
    }
    swaps = injectFault(args.fault);
  }

  const harness = await import("./harness.js");
  const score = await import("./score.js");
  const baselinePath = join(ROOT, harness.BASELINE_PATH);
  const baseline = existsSync(baselinePath)
    ? (JSON.parse(readFileSync(baselinePath, "utf8")) as import("./score.js").Baseline)
    : null;
  const report = await harness.evaluate({
    fault: args.fault,
    networkAttempts: guard.attempts,
    startedAt,
    now: () => performance.now(),
    baseline,
  });
  if (swaps !== null && swaps() === 0) {
    log(`eval: fault "${args.fault}" was registered but never swapped a module`);
    return 2;
  }

  mkdirSync(args.out, { recursive: true });
  writeFileSync(join(args.out, "report.json"), score.reportJson(report));
  writeFileSync(join(args.out, "report.md"), score.reportMarkdown(report));
  if (args.writeBaseline) {
    writeFileSync(
      baselinePath,
      `${JSON.stringify(score.baselineOf(report, "First green run of npm run eval (M2-25). Update only in the PR that moves it."), null, 2)}\n`,
    );
    log(`eval: wrote ${harness.BASELINE_PATH}`);
  }

  const d = report.deterministic.overall;
  const l = report.overall;
  log(
    `eval: synthetic n=${report.set.n} countries=${report.set.countries}; deterministic exact ${d.fieldExact.pct}% invented ${d.invented} wrong-auto ${d.wrongAutoApprovable}; llm-assisted exact ${l.fieldExact.pct}% invented ${l.invented} wrong-auto ${l.wrongAutoApprovable}; adversarial ${report.adversarial.cases.filter((a) => a.pass).length}/${report.adversarial.cases.length}; network attempts ${report.network.attempts}`,
  );
  log(`eval: duration ${(report.durationMs / 1000).toFixed(1)} s`);
  log(`eval: wrote ${join(args.out, "report.json")} and report.md`);
  for (const g of report.gates.filter((x) => !x.ok)) log(`eval: FAIL ${g.name}: ${g.detail}`);
  return score.exitCode(report.gates);
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (err: unknown) => {
    process.stderr.write(`eval: ${err instanceof Error ? err.stack : String(err)}\n`);
    process.exitCode = 2;
  },
);
