# rulepack-author: draft vs committed pack (M3-05)

One run of the `rulepack-author` custom agent (`.kiro/agents/rulepack-author.md`) in Kiro CLI 3.7.1, on
2026-12-01, headless: `kiro-cli chat --no-interactive --trust-all-tools --trust-workspace --agent rulepack-author
"<guide URL> + <capture>"`.

- **Source**: the PMPG *Hybrid Postal Address: Grace Period Guide for Banks* (December 2025), `sources.json` id
  `pmpg-hybrid-grace-period-guide`. It is the primary source of the only launch pack on `main`,
  `cbpr-plus-generic@1.0.0` (M2-07). The ticket's example, Nordea, has no committed pack yet (M2-08), so there was
  nothing to compare a Nordea draft with.
- **Input**: the guide URL and the local capture `docs/evidence/pmpg-hybrid-grace-period-guide.txt` (gitignored).
- **Output**: `draft/pmpg-hybrid-draft@0.1.0.json` (10 rules) and `draft/pmpg-hybrid-draft@0.1.0.fixtures.json`
  (26 synthetic cases). Transcript: `transcript.txt` (the CLI's tool-call log and the agent's answer).
- **Checks on the output**:
  - the draft parses with `parsePack` from `@4x35/rulepacks` (schema OK, 10 rules);
  - P-AUTH-1 passes on the draft, the fixtures and the transcript against the capture
    (`node scripts/kiro/check-copied-text.mjs <file> [docs/evidence/pmpg-hybrid-grace-period-guide.txt]`);
  - the agent ran the same check itself before answering, as its instructions require.
- **Cost**: within a pool delta of 0.63 credits (227.83 → 228.46; the pool is shared with concurrent workers and
  the balance can lag one session).

The repo's formatter (biome) re-wrapped one line of the fixtures file afterwards. That is a whitespace change
only; the content is the agent's. The draft is evidence, not a pack. It is not under `packages/rulepacks/packs/`, and no hook or loader reads it.

## Rule by rule

The committed pack draws on six sources; the draft saw only the PMPG guide. So the committed rules from the EPC
guidance (`structured-town-country`, `structured-no-adrline`), the Betaalvereniging page (`country-code-valid`) and
the CBPR+ usage guideline (`charset`) have no counterpart by design.

| Committed rule (`cbpr-plus-generic@1.0.0`) | Draft rule | Same? | Difference |
|---|---|---|---|
| `hybrid-town-country` required TwnNm + Ctry, reject | `hybrid-town-country` | yes | none |
| `hybrid-max-two-lines` max 2 AdrLine, reject | `hybrid-max-two-lines` | yes | none |
| `hybrid-line-length` 70, reject | `hybrid-line-length` | yes | none |
| `no-duplication` hybrid, reject (cites EPC §5) | `no-duplication` (cites PMPG §3) | yes | other source cited; both support it |
| `unstructured-line-length` 35, **warn** | `unstructured-line-length` 35, **reject** | check yes | severity |
| `unstructured-max-three-lines` max 3, warn, cites PMPG §3 | none | **no** | the agent found no line-count limit for a fully unstructured address in the PMPG guide; see gap 1 |
| `placeholder-value` 7 values, **warn**, all forms | `no-placeholder-values` 2 values, **reject**, structured + hybrid | partly | the draft keeps to the two example values the guide gives; the committed list adds five more under the same citation; see gap 2 |
| `country-in-town` 25 countries, **warn** | `town-not-country` FR only, **reject** | partly | the agent drafted one example and said a real list is needed |
| `town-is-postcode` vs PstCd, StrtNm, **warn** | `town-not-other-data` same params, **reject** | check yes | severity |
| `address-in-name` StrtNm, PstCd, warn | `name-no-address` StrtNm, PstCd, **TwnNm**, warn | partly | the draft also matches the town inside a name (more false positives on names like "Paris Bakery") |
| `country-code-valid` reject (Betaalvereniging) | `country-code-iso` reject (PMPG §2) | yes | other source cited |
| `charset` cbpr-plus, reject | none | no | the agent noted the guide gives no character list; the committed rule cites the CBPR+ usage guideline instead |

Pack-level fields:

| Field | Committed | Draft | Note |
|---|---|---|---|
| `effective_from` | `not_set` | `not_set` | same; the agent declined to invent a day from a month-only end of the grace period, which predates the 27 Aug 2026 deferral |
| `stated_dates` | none | none | same |
| `charset` | `cbpr-plus` | `cbpr-plus` | same (the agent flagged it as a guess) |
| `messageVersions[*].adrLineOverflow` | `true` | `false` | the agent had no basis for the element-map overflow policy (ADR 0009) and said so |
| `sourceRef` locators | `#2`, `#3` | `#section-2`, `#section-3` | style only |

## What the comparison shows

- **The severities differ by policy, not by reading.** M2-07 made the PMPG practice items (`placeholder-value`,
  `country-in-town`, `town-is-postcode`, the unstructured patterns) `warn`, because the guide reports them as
  observed misuse rather than as a rule. The agent read the same items as `reject`. Its instructions did not state
  the warn-for-practice-items policy, which is why. That was a prompt gap in the agent, not a pack gap; after
  this run the agent's instructions gained the severity policy and a rule against attributing our own `params`
  values to the guide (gap 2 below). The draft here was made with the earlier instructions.
- **The agent did not invent.** Where the guide had no value (a day for the date, a character list, a country-name
  list), it left the field `not_set`, drafted no rule, or kept a single example and said so.
- **Real gaps found in the committed pack** (logged to BL-01):
  1. `unstructured-max-three-lines` cites `pmpg-hybrid-grace-period-guide#3`, but the agent found no line-count
     limit for a fully unstructured address in that guide, and a manual read of its section 3 agrees: the
     section is about 35-character lines, not about the number of lines. The rule may be right, but its
     citation does not back it.
  2. `placeholder-value` cites `pmpg-hybrid-grace-period-guide#2` for seven values, and the guide gives two
     examples (N/A, NOTPROVIDED). The other five (NA, UNKNOWN, "-", ".", 999077) are our own additions. 999077 is
     explained by the note (GeoNames), the other four are not.
