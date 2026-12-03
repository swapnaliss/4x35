/**
 * `npm run synth -w packages/synth -- --seed <n> --rows <n> --out <dir>` (M2-24 scope 6).
 * A relative `--out` resolves against INIT_CWD (where npm was started), not the package directory.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { generate, MAX_ROWS } from "./generate.js";
import { writeDemoSet } from "./writers.js";

export interface CliArgs {
  readonly seed: number;
  readonly rows: number;
  readonly out: string;
}

export function parseArgs(argv: readonly string[], env: NodeJS.ProcessEnv): CliArgs | string {
  const value = (flag: string): string | undefined => {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const seed = value("--seed");
  const rows = value("--rows");
  const out = value("--out");
  if (seed === undefined || !/^\d{1,10}$/.test(seed) || Number(seed) > 0xffffffff) {
    return "synth: --seed <0..4294967295> is required";
  }
  if (rows === undefined || !/^\d{1,5}$/.test(rows) || Number(rows) < 1 || Number(rows) > MAX_ROWS)
    return `synth: --rows <1..${MAX_ROWS}> is required`;
  if (out === undefined || out === "") return "synth: --out <dir> is required";
  return {
    seed: Number(seed),
    rows: Number(rows),
    out: resolve(env.INIT_CWD ?? process.cwd(), out),
  };
}

function main(): void {
  const args = parseArgs(process.argv.slice(2), process.env);
  if (typeof args === "string") {
    console.error(args);
    process.exit(2);
  }
  const files = writeDemoSet(generate(args.seed, args.rows));
  mkdirSync(args.out, { recursive: true });
  for (const [name, bytes] of files) writeFileSync(join(args.out, name), bytes);
  console.log(`synth: seed ${args.seed}, ${args.rows} rows, ${files.size} files -> ${args.out}`);
}

if (process.argv[1] && import.meta.url === new URL(`file://${resolve(process.argv[1])}`).href)
  main();
