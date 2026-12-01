/**
 * `npm run validate:xsd -w packages/synth -- <files>` (M2-24 scope 6): validates pain.001 files with
 * xmllint-wasm (through `@4x35/formats`' `validateXsd`) against the build-time XSDs in `schemas/xsd/`
 * (`scripts/fetch-xsd.sh`). No network. Exit 1 when a file fails or its version has no XSD.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { validateXsd, XSD_FILES } from "@4x35/formats";

type MessageVersion = keyof typeof XSD_FILES;

/** The repository root: the nearest ancestor holding `schemas/` (from src/ under vitest, dist/src/ when built). */
function repoRoot(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  while (!existsSync(join(dir, "schemas", "xsd.lock.json"))) {
    const up = dirname(dir);
    if (up === dir)
      throw new Error("validate:xsd: repository root (schemas/xsd.lock.json) not found");
    dir = up;
  }
  return dir;
}

/** The message version a pain.001 document declares in its namespace, if one we have an XSD for. */
export function versionOf(text: string): MessageVersion | undefined {
  const m = /urn:iso:std:iso:20022:tech:xsd:(pain\.001\.001\.\d\d)/.exec(text);
  const v = m?.[1];
  return v !== undefined && v in XSD_FILES ? (v as MessageVersion) : undefined;
}

export async function validateFile(
  path: string,
): Promise<{ ok: boolean; messages: readonly string[] }> {
  const bytes = new Uint8Array(readFileSync(path));
  const version = versionOf(new TextDecoder().decode(bytes.subarray(0, 4096)));
  if (!version) return { ok: false, messages: ["no pain.001 namespace with a known XSD"] };
  const xsd = readFileSync(join(repoRoot(), "schemas/xsd", XSD_FILES[version]));
  const r = await validateXsd(bytes, version, new Uint8Array(xsd));
  return { ok: r.valid, messages: r.errors };
}

async function main(): Promise<void> {
  const files = process.argv.slice(2);
  if (files.length === 0) {
    console.error("validate:xsd: give one or more pain.001 files");
    process.exit(2);
  }
  let failed = 0;
  for (const f of files) {
    const path = resolve(process.env.INIT_CWD ?? process.cwd(), f);
    const r = await validateFile(path);
    if (r.ok) console.log(`ok    ${f}`);
    else {
      failed++;
      console.log(`FAIL  ${f}\n${r.messages.map((m) => `  ${m}`).join("\n")}`);
    }
  }
  process.exit(failed === 0 ? 0 : 1);
}

if (process.argv[1] && import.meta.url === new URL(`file://${resolve(process.argv[1])}`).href)
  void main();
