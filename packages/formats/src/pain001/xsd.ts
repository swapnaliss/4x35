/**
 * XSD validation (M2-03, ADR 0010) with `xmllint-wasm` 5.3.0: libxml2 compiled to WebAssembly,
 * run in memory. The schema text is passed in (this package is pure and reads no file); the caller
 * loads it from the build-time cache `schemas/xsd/` that `scripts/fetch-xsd.sh` fills. The pinned
 * XSDs import nothing, `--nonet` is passed, and the file is refused before validation when it holds
 * a DOCTYPE, so no entity, file or network access is possible.
 */
import type { MessageVersion } from "@4x35/core";
import { validateXML } from "xmllint-wasm";
import { containsDoctype, PAIN001_FINDINGS, Pain001Error } from "./scan.js";

/** The cache file name of each version's XSD (`schemas/xsd/<file>`, `schemas/xsd.lock.json`). */
export const XSD_FILES: Readonly<Record<MessageVersion, string>> = Object.freeze({
  "pain.001.001.03": "pain.001.001.03.xsd",
  "pain.001.001.09": "pain.001.001.09.xsd",
  "pain.001.001.12": "pain.001.001.12.xsd",
});

export interface XsdResult {
  readonly valid: boolean;
  /** xmllint's messages (they quote element names, never values we add). */
  readonly errors: readonly string[];
}

/** Validate `bytes` against the XSD of `version`, whose text (or bytes) is `xsd`. */
export async function validateXsd(
  bytes: Uint8Array,
  version: MessageVersion,
  xsd: string | Uint8Array,
): Promise<XsdResult> {
  if (containsDoctype(bytes)) throw new Pain001Error({ code: PAIN001_FINDINGS.doctypeForbidden });
  const result = await validateXML({
    xml: [{ fileName: "payment.xml", contents: bytes }],
    schema: [{ fileName: XSD_FILES[version], contents: xsd }],
    modifyArguments: (args) => ["--nonet", ...args],
  });
  return { valid: result.valid, errors: result.errors.map((e) => e.rawMessage) };
}
