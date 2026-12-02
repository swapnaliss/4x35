/**
 * `preflight_pain001`: check a local pain.001 file's party addresses against a bundled pack, per
 * transaction (M3-02). The file is opened read-only and never written. The prolog is read byte by
 * byte first; a `<!DOCTYPE` there is refused before anything beyond it is read (AC 5). Then the pure
 * reader `readPain001` (ADR 0001, M2-03) reads the whole file, which also refuses a DOCTYPE anywhere.
 * The check itself is core `runPreflight` (M2-21), the composition the hosted pre-flight uses: no
 * rule logic lives here.
 */
import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { resolve } from "node:path";
import { formOf, type PreflightFinding, runPreflight, summarise } from "@4x35/core";
import {
  partyIdByOffset,
  preflightPartiesOf,
  preflightTransactionsOf,
  readPain001,
} from "@4x35/formats";
import type { PackStore } from "../packs.js";
import { type ByteAt, scanProlog } from "../prolog.js";
import { TOOL_ERROR_CODES, ToolError, type ToolErrorCode } from "./errors.js";
import type { FindingOut, PreflightInput, PreflightOutput } from "./schemas.js";
import { checkedAgainstText, declaredVersion } from "./structure-address.js";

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

  // The shared core composition (M2-21 `runPreflight`), the one the hosted pre-flight runs. The MCP
  // server has no master list, so no party is linked: only the "before" side (the file as it is) is
  // reported, and it equals the hosted run's "before" for the same file and pack (BL-01 7308693891).
  const parties = preflightPartiesOf(doc);
  const results = runPreflight({
    pack,
    version: doc.version,
    transactions: preflightTransactionsOf(doc),
    parties,
    links: [],
  });
  const byId = new Map(parties.map((p) => [p.id, p]));
  const xpathOf = new Map(doc.parties.map((p) => [partyIdByOffset(p), p.location.xpath]));
  const findingOut = (f: PreflightFinding): FindingOut => ({
    stage: "rules",
    code: f.ruleId,
    severity: f.severity,
    element: f.element,
    messageKey: f.messageKey,
    params: { ...f.params },
    message: pack.rules.find((r) => r.id === f.ruleId)?.note ?? null,
  });

  const transactions: PreflightOutput["transactions"] = results.map((r) => {
    const counts = { reject: 0, strip: 0, warn: 0 };
    for (const f of r.before) counts[f.severity]++;
    return {
      pmtInfIndex: r.pmtInfIndex,
      txIndex: r.txIndex,
      txId: r.txId,
      endToEndId: r.endToEndId,
      status: r.beforeStatus,
      parties: r.parties.map((rp) => {
        const party = byId.get(rp.partyId);
        return {
          role: rp.role,
          xpath: xpathOf.get(rp.partyId) ?? "",
          form: party ? formOf(party.address) : "unstructured",
          evaluated: true,
          findings: r.before.filter((f) => f.partyId === rp.partyId).map(findingOut),
        };
      }),
      counts,
    };
  });
  const summary = {
    transactions: transactions.length,
    withFindings: 0,
    reject: 0,
    strip: 0,
    warn: 0,
    status: summarise(results).before,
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
