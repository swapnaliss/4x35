/**
 * Parsers for JP, IN, CN, SG, HK, AE and BR (M2-12; spec `.kiro/specs/parsers-asia-mideast-brazil/`).
 * The registry imports this list, so adding a parser never edits the registry or the pipeline. Each
 * entry is a `GroupParser`: `parse` is what the pipeline calls; `analyse` also returns the parser's
 * findings (`parser.hk.placeholder_postcode`) and per-candidate flags for M2-15.
 */
import { aeParser } from "./ae.js";
import { brParser } from "./br.js";
import { cnParser } from "./cn.js";
import type { GroupParser } from "./common.js";
import { hkParser } from "./hk.js";
import { inParser } from "./in.js";
import { jpParser } from "./jp.js";
import { sgParser } from "./sg.js";

export type { CandidateFlag, GroupParser, ParseResult } from "./common.js";
export { HK_PLACEHOLDER_POSTCODE } from "./hk.js";

export const ASIA_MIDEAST_BRAZIL_PARSERS: readonly GroupParser[] = Object.freeze([
  jpParser,
  inParser,
  cnParser,
  sgParser,
  hkParser,
  aeParser,
  brParser,
]);
