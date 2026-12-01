/**
 * Parsers for DE, GB, US, FR, NL, ES and IT (M2-13, spec `.kiro/specs/parsers-europe-us/`). The
 * registry imports this list, so adding a parser never edits the registry or the pipeline.
 */
import type { Parser } from "../types.js";
import { DE_PARSER } from "./de.js";
import { ES_PARSER } from "./es.js";
import { FR_PARSER } from "./fr.js";
import { GB_PARSER } from "./gb.js";
import { IT_PARSER } from "./it.js";
import { NL_PARSER } from "./nl.js";
import { US_PARSER } from "./us.js";

export { DE_PARSER, ES_PARSER, FR_PARSER, GB_PARSER, IT_PARSER, NL_PARSER, US_PARSER };

export const EUROPE_US_PARSERS: readonly Parser[] = Object.freeze([
  DE_PARSER,
  GB_PARSER,
  US_PARSER,
  FR_PARSER,
  NL_PARSER,
  ES_PARSER,
  IT_PARSER,
]);
