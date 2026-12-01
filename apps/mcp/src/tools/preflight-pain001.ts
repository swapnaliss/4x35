/**
 * `preflight_pain001`: check a local pain.001 file's party addresses against a bundled pack, per
 * transaction (M3-02). The file is opened read-only and never written. The prolog is read byte by
 * byte first; a `<!DOCTYPE` there is refused before anything beyond it is read (AC 5). Then the pure
 * reader `readPain001` (ADR 0001, M2-03) reads the whole file, which also refuses a DOCTYPE anywhere.
 */
import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { resolve } from "node:path";
import {
  evaluate,
  formOf,
  PARTY_ROLES,
  type PartyRole,
  type RuleAddress,
  STRUCTURED_ELEMENTS,
  type StructuredElement,
} from "@4x35/core";
import { type Pain001Party, readPain001 } from "@4x35/formats";
import type { PackStore } from "../packs.js";
import { type ByteAt, scanProlog } from "../prolog.js";
import { TOOL_ERROR_CODES, ToolError, type ToolErrorCode } from "./errors.js";
import type { PreflightInput, PreflightOutput } from "./schemas.js";
import { checkedAgainstText, declaredVersion, ruleFindingOut } from "./structure-address.js";

/** The hosted app's upload limit (`MAX_UPLOAD_BYTES`, M1-08). */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;

/** A file opened read-only. Tests pass their own to count what is read. */
export interface LocalFile {
  readonly size: number;
  readonly byteAt: ByteAt;
  readonly readAll: () => Uint8Array;
  readonly close: () => void;
}

export type OpenFile = (path: string) => LocalFile;

export const openReadOnly: OpenFile = (path) => {
  let fd: number;
  try {
    fd = openSync(path, "r");
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "ENOENT") throw new ToolError("file.not_found", "No file at that path.");
    if (code === "EISDIR") throw new ToolError("file.not_a_file", "The path is not a file.");
    throw new ToolError("file.unreadable", "The file cannot be opened for reading.");
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw new ToolError("file.not_a_file", "The path is not a file.");
    const one = Buffer.alloc(1);
    return {
      size: stat.size,
      byteAt: (position) => (readSync(fd, one, 0, 1, position) === 1 ? (one[0] ?? null) : null),
      readAll: () => {
        const out = Buffer.alloc(stat.size);
        let at = 0;
        while (at < out.length) {
          const n = readSync(fd, out, at, out.length - at, at);
          if (n === 0) break;
          at += n;
        }
        return out.subarray(0, at);
      },
      close: () => closeSync(fd),
    };
  } catch (e) {
    closeSync(fd);
    throw e;
  }
};

const isStructured = (e: string): e is StructuredElement =>
  (STRUCTURED_ELEMENTS as readonly string[]).includes(e);
const isPartyRole = (r: string): r is PartyRole => (PARTY_ROLES as readonly string[]).includes(r);

/** The party's address as the file has it: each `PstlAdr` child under its own element. */
function addressOf(p: Pain001Party): RuleAddress {
  const fields: Partial<Record<StructuredElement, string>> = {};
  const adrLine: string[] = [];
  p.lineElements.forEach((element, i) => {
    const value = p.originalLines[i] ?? "";
    if (element === "AdrLine") adrLine.push(value);
    else if (isStructured(element)) fields[element] = value;
  });
  return p.name === null ? { fields, adrLine } : { name: p.name, fields, adrLine };
}

function readerError(code: string | undefined): ToolError {
  const mapped = (code ?? "ingest.pain001.not_well_formed").replace(/^ingest\./, "");
  const known = (TOOL_ERROR_CODES as readonly string[]).includes(mapped)
    ? (mapped as ToolErrorCode)
    : "pain001.not_well_formed";
  return new ToolError(known, `The file is not a pain.001 this server can read (${known}).`);
}

export function preflightPain001Tool(
  input: PreflightInput,
  store: PackStore,
  open: OpenFile = openReadOnly,
): PreflightOutput {
  const pack = store.resolve(input.packId);
  const file = open(resolve(input.path));
  let bytes: Uint8Array;
  try {
    if (file.size > MAX_FILE_BYTES) {
      throw new ToolError("file.too_large", "The file is larger than 10 MiB.");
    }
    if (scanProlog(file.byteAt).kind === "doctype") {
      throw new ToolError(
        "pain001.doctype_forbidden",
        "XML files with a DOCTYPE are not accepted.",
      );
    }
    bytes = file.readAll();
  } finally {
    file.close();
  }

  const read = readPain001(bytes);
  if (!read.ok) throw readerError(read.findings[0]?.code);
  const doc = read.document;
  if (doc.parties.length === 0) {
    throw new ToolError("pain001.no_parties", "The file has no party with a postal address.");
  }
  declaredVersion(pack, doc.version);

  const groups = new Map<string, PreflightOutput["transactions"][number]>();
  for (const p of doc.parties) {
    const { pmtInfIndex, txIndex } = p.location;
    const key = `${pmtInfIndex}:${txIndex}`;
    let group = groups.get(key);
    if (group === undefined) {
      group = { pmtInfIndex, txIndex, parties: [], counts: { reject: 0, strip: 0, warn: 0 } };
      groups.set(key, group);
    }
    const address = addressOf(p);
    const role = p.partyRole;
    const evaluated = isPartyRole(role);
    const ctx = p.context;
    const findings = evaluated
      ? evaluate(pack, doc.version, role, address, {
          serviceLevel: ctx.serviceLevel ?? undefined,
          ...(ctx.debtorCountry === null ? {} : { debtorCountry: ctx.debtorCountry }),
          ...(ctx.creditorCountry === null ? {} : { creditorCountry: ctx.creditorCountry }),
          currency: ctx.currencies.length === 1 ? ctx.currencies[0] : undefined,
        }).map((f) => ruleFindingOut(pack, f))
      : [];
    for (const f of findings) group.counts[f.severity]++;
    group.parties.push({
      role,
      xpath: p.location.xpath,
      form: formOf(address),
      evaluated,
      findings,
    });
  }

  const transactions = [...groups.values()];
  const summary = {
    transactions: transactions.length,
    withFindings: 0,
    reject: 0,
    strip: 0,
    warn: 0,
  };
  for (const t of transactions) {
    if (t.counts.reject + t.counts.strip + t.counts.warn > 0) summary.withFindings++;
    summary.reject += t.counts.reject;
    summary.strip += t.counts.strip;
    summary.warn += t.counts.warn;
  }
  return {
    checkedAgainst: checkedAgainstText(pack),
    pack: { id: pack.id, version: pack.version },
    file: { messageVersion: doc.version, signed: doc.signed, parties: doc.parties.length },
    transactions,
    summary,
  };
}
