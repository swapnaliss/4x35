# Requirements Document

## Introduction

This is the spec of ticket M3-12, the privacy notice and the attributions page. Addresses are personal data under GDPR and India's DPDP law (PROJECT.md §9.1), so the product needs a privacy notice that matches what the code does: the 30-day purge, audit hashes kept, backups, and the opt-in LLM sub-processor (ADR 0014, ADR 0023). ADR 0021 requires a `NOTICE` file and an in-app attributions page for chromium-i18n and GeoNames (CC-BY 4.0) and Japan Post data. Third-party IP used outside its licence is a disqualifier (PROJECT.md §1). Both pages are reachable without a session.

The spec covers a pure data-source registry in `packages/core`, the property P-ATTR-1 that ties every dataset to the registry, `NOTICE` and the attributions page, a public read-only endpoint `GET /api/v1/legal` that gives the web app the retention facts and the registry, the two public routes, the licence generator for production dependencies, and the property P-RET-COPY that keeps the privacy copy equal to the purge job's constants.

Out of scope (ticket): a DPA template, terms of service, and a cookie banner (no non-essential cookies are set).

## Glossary

- **Source_Registry**: the module `packages/core/src/attribution/sources.ts`. It is pure and does no I/O. It exports `DATA_SOURCES` and `findDataSource`.
- **Data_Source**: one entry of `DATA_SOURCES` with `id`, `name`, `publisher`, `url`, `licence` (`CC-BY-4.0`, `japan-post-terms` or `iso20022-unstated`), `licenceUrl`, `distribution` (`committed`, `fetched-at-seed` or `fetched-at-build`), `retrieved` (ISO date), `usedBy` (feature ids) and `aliases` (other ids that name the same dataset).
- **Dataset_Id**: an id that names a Data_Source: an `id` in `data/sources.json`, an argument of `fetch_source` in `scripts/data/*.sh`, or the id of a Pack_Dataset_Source.
- **Pack_Dataset_Source**: an entry in the `sources` of a bundled rule pack whose `evidence` does not point under `docs/evidence/sources.json`. An entry whose `evidence` does point there is a public guide, not a dataset.
- **Notice_File**: the file `NOTICE` at the repository root. Each entry carries the marker `[id: <id>]`.
- **Legal_Endpoint**: the route `GET /api/v1/legal` in `apps/server/src/legal/routes.ts`.
- **Legal_Payload**: the response of the Legal_Endpoint: `{ retention: { days, sandboxProtectedUntil, auditKeepsHashesOnly }, sources }`.
- **Retention_Constants**: `RETENTION_DAYS` and `SANDBOX_PROTECTED_UNTIL` exported by `packages/core/src/retention/eligible.ts`, which the purge job uses.
- **Privacy_Page**: the public route `/privacy`, `apps/web/src/routes/privacy.tsx`.
- **Attributions_Page**: the public route `/attributions`, `apps/web/src/routes/attributions.tsx`.
- **Public_Frame**: the web layout of the two pages outside the session shell: skip link, header, main region and footer links.
- **App_Footer**: the footer of the signed-in app shell.
- **Sign_In_Page**: the login screen of the web app.
- **Licence_Script**: `scripts/licences.mjs`.
- **Licences_File**: `apps/web/src/generated/licences.json`, shaped `{ generatedFrom, packages: [{ name, version, licence }] }` and sorted by name.
- **Allow_List**: the SPDX identifiers MIT, ISC, Apache-2.0, BSD-2-Clause, BSD-3-Clause, 0BSD, BlueOak-1.0.0, CC0-1.0, Unlicense, Python-2.0, MIT-0 and Zlib.
- **Web_Build**: the `build` script of `apps/web`.
- **Copy_Table**: the Copy table of `docs/design/screens/privacy-and-attributions.md`.
- **Attribution_Tests**: `packages/core/test/attribution.test.ts` and the Playwright spec `apps/web/e2e/public-pages.spec.ts` (suite "public pages").
- **Retention_Copy_Tests**: the core, server and web tests of R6.
- **Authz_Matrix**: `apps/server/src/authz/matrix.ts`.

## Requirements

### Requirement 1: Data-source registry

**User Story:** As a maintainer, I want one registry of every third-party dataset, so that the page, `NOTICE` and the seed scripts agree on names, licences and URLs.

#### Acceptance Criteria

1. THE Source_Registry SHALL export `DATA_SOURCES` as a `readonly DataSource[]` holding the entries `chromium-i18n`, `geonames-postal`, `japanpost-roman`, `japanpost-kana` and `iso20022-xsd`.
2. THE Source_Registry SHALL give each Data_Source a non-empty `id`, `name`, `publisher`, `url`, `licence`, `licenceUrl`, `distribution`, `retrieved` and `usedBy`.
3. THE Source_Registry SHALL restrict `licence` to `CC-BY-4.0`, `japan-post-terms` and `iso20022-unstated`, and `distribution` to `committed`, `fetched-at-seed` and `fetched-at-build`.
4. THE Source_Registry SHALL give `geonames-postal` the alias `geonames-postal-codes`, which names the same dataset in a rule pack source.
5. WHEN `findDataSource` receives an `id` or an alias of a Data_Source, THE Source_Registry SHALL return that Data_Source.
6. IF `findDataSource` receives an id that is neither an `id` nor an alias, THEN THE Source_Registry SHALL return `undefined`.
7. THE Source_Registry SHALL import no framework, SDK or I/O module.
8. THE Source_Registry SHALL list no dataset that no ticket has added.

### Requirement 2: Every dataset is registered, noticed and shown (P-ATTR-1)

**User Story:** As a compliance reviewer, I want every dataset the product loads to carry its licence and source URL in the registry, in `NOTICE` and on the attributions page, so that no third-party data is used without attribution.

#### Acceptance Criteria

1. FOR ALL Dataset_Ids found in `data/sources.json`, in `fetch_source <id>` calls of `scripts/data/*.sh`, and in Pack_Dataset_Sources of the bundled rule packs, THE Attribution_Tests SHALL require that `findDataSource` resolves the id.
2. FOR ALL Data_Sources in `DATA_SOURCES`, THE Attribution_Tests SHALL require that the Notice_File holds one entry marked `[id: <id>]` with the licence name and the source URL of that Data_Source.
3. FOR ALL Data_Sources in `DATA_SOURCES`, THE Attribution_Tests SHALL require that the rendered Attributions_Page shows the name, the licence and the source URL of that Data_Source.
4. IF a Dataset_Id is not in the Source_Registry, THEN THE Attribution_Tests SHALL fail and name the id.
5. THE Attribution_Tests SHALL run the registry checks (against seeds, packs and Notice_File) in `packages/core/test/attribution.test.ts`.
6. THE Attribution_Tests SHALL run the rendered-page check in `apps/web/e2e/public-pages.spec.ts` in the suite named "public pages".

### Requirement 3: NOTICE file

**User Story:** As a downstream user, I want a `NOTICE` file that credits the datasets and states how each is distributed, so that the Apache-2.0 distribution meets the attribution terms.

#### Acceptance Criteria

1. THE Notice_File SHALL carry one entry per Data_Source, each marked `[id: <id>]`.
2. THE Notice_File SHALL state for each Data_Source its licence, its source URL, its retrieval date and whether the data is committed, fetched at seed time or fetched at build time.
3. THE Notice_File SHALL state for `iso20022-xsd` that the licence is not stated and that the schemas are fetched at build time and not committed, as recorded in `docs/evidence/xsd-licence.md`.
4. THE Notice_File SHALL state that bank names are used as text only, with no logos.

### Requirement 4: Public legal endpoint

**User Story:** As a visitor without an account, I want the pages to show the real retention facts and data sources, so that what I read matches what the server does.

#### Acceptance Criteria

1. THE Authz_Matrix SHALL classify `GET /api/v1/legal` as `public` with `workspace: false`.
2. WHEN a request without a session calls the Legal_Endpoint, THE Legal_Endpoint SHALL return the Legal_Payload with status 200.
3. THE Legal_Endpoint SHALL return `retention.days` equal to `RETENTION_DAYS`, `retention.sandboxProtectedUntil` equal to the ISO string of `SANDBOX_PROTECTED_UNTIL`, `retention.auditKeepsHashesOnly` equal to `true`, and `sources` equal to `DATA_SOURCES`.
4. THE Legal_Endpoint SHALL be described in the OpenAPI document.
5. THE Legal_Endpoint SHALL read no workspace data.
6. WHEN the Legal_Endpoint is registered, THE server unit test SHALL assert that the response equals the Retention_Constants and `DATA_SOURCES`.

### Requirement 5: Privacy page content

**User Story:** As a visitor, I want a plain-English privacy notice, so that I know what the service does with my data before I sign in.

#### Acceptance Criteria

1. THE Privacy_Page SHALL state who runs the service and give a contact.
2. THE Privacy_Page SHALL state what is processed: uploaded lists and payment files, and account emails.
3. THE Privacy_Page SHALL state the purpose of the processing.
4. THE Privacy_Page SHALL state that uploads and derived records are purged after the retention days, that the purge covers proposals, decisions, links, pre-flight runs and exports, and that audit events keep hashes only.
5. THE Privacy_Page SHALL state that hosting is on Render in Frankfurt, and that point-in-time backups are kept for 3 days on the Hobby plan (`docs/runbook.md`, "Restore from backup").
6. THE Privacy_Page SHALL state that the Anthropic API is an opt-in sub-processor, off by default per workspace, that `inference_geo` is `global`, and that Anthropic deletes API inputs and outputs within 30 days (`docs/evidence/llm-providers.md`).
7. THE Privacy_Page SHALL state that no analytics or tracking cookies are set.
8. THE Privacy_Page SHALL state that the session cookie `__Host-4x35_session` is strictly necessary, idle for at most 12 hours and lasts at most 7 days.
9. THE Privacy_Page SHALL state that judge sandboxes are exempt from the purge until the sandbox date.
10. THE Privacy_Page SHALL state that the hosted demo holds synthetic data only.
11. THE Privacy_Page SHALL state that the notice is not legal advice.

### Requirement 6: Retention facts equal the purge job constants (P-RET-COPY)

**User Story:** As a privacy reviewer, I want the page's retention number, purge behaviour and sandbox exemption to come from the constants the purge job uses, so that the notice cannot drift from the code.

#### Acceptance Criteria

1. THE Privacy_Page SHALL show the retention days and the sandbox date from the Legal_Payload and from no literal in the page source or in i18n values.
2. THE Retention_Copy_Tests SHALL assert in `packages/core` that the interval in the `batches.purge_after` default of `drizzle/0001_schema.sql` and in the `batches_set_purge_after` trigger of `drizzle/0002_immutability.sql` equals `RETENTION_DAYS`.
3. THE Retention_Copy_Tests SHALL assert in `packages/core` that `isPurgeEligible` turns from false to true exactly when `now` passes `purge_after`, which is `RETENTION_DAYS` after upload, and that a sandbox batch is protected exactly while `now` is earlier than `SANDBOX_PROTECTED_UNTIL`.
4. THE Retention_Copy_Tests SHALL assert in `apps/server` that the Legal_Payload equals the Retention_Constants.
5. THE Retention_Copy_Tests SHALL assert in `apps/web` that the Privacy_Page shows the values fetched from the Legal_Endpoint when those values differ from the real constants.
6. IF the migration interval, the Legal_Payload or the page differs from the Retention_Constants, THEN THE Retention_Copy_Tests SHALL fail.

### Requirement 7: Attributions page content

**User Story:** As a visitor, I want to see which data and software the product builds on and under which licences, so that I can verify attribution.

#### Acceptance Criteria

1. THE Attributions_Page SHALL show every Data_Source of the Legal_Payload with its name, publisher, licence, link to the source URL, link to the licence URL and retrieval date.
2. THE Attributions_Page SHALL show the chromium-i18n address metadata and the GeoNames postal codes under CC-BY 4.0, and the Japan Post data under its terms.
3. THE Attributions_Page SHALL show the ISO 20022 schemas with the licence finding of `docs/evidence/xsd-licence.md`.
4. THE Attributions_Page SHALL state that bank names are text only with no logos, and that rules are encoded from public guides with no guide text copied.
5. THE Attributions_Page SHALL list the production dependencies and their licences from the Licences_File, with no network request for them.

### Requirement 8: Production dependency licences

**User Story:** As a maintainer, I want the build to fail on a non-permissive dependency, so that no unlicensed code ships.

#### Acceptance Criteria

1. WHEN the Licence_Script runs, THE Licence_Script SHALL enumerate every non-dev, non-workspace package in `package-lock.json`.
2. WHEN the Licence_Script reads a package, THE Licence_Script SHALL take its licence from the installed `node_modules/<pkg>/package.json`, and from the lockfile field only for an optional platform binary that is not installed.
3. WHEN the Licence_Script runs, THE Licence_Script SHALL write the Licences_File sorted by name.
4. THE Licence_Script SHALL use no dependency outside Node.js.
5. WHEN a licence is an SPDX expression, THE Licence_Script SHALL accept it only if every alternative of an OR, or every term of an AND, is on the Allow_List.
6. IF a package has no licence or a licence outside the Allow_List, THEN THE Licence_Script SHALL exit with code 1 and name the package.
7. WHEN the Licence_Script runs with `--check`, THE Licence_Script SHALL exit with code 1 if the committed Licences_File differs from a fresh generation.
8. WHEN the Web_Build runs, THE Web_Build SHALL run the Licence_Script before `vite build`.
9. THE Licences_File SHALL list every production dependency with a licence.

### Requirement 9: Public access and links

**User Story:** As a judge or future user, I want to read both pages without signing in, and to find them from the app, so that the notices are visible.

#### Acceptance Criteria

1. WHEN a visitor without a session opens `/privacy` or `/attributions`, THE Public_Frame SHALL render the page without a redirect to sign-in.
2. THE Public_Frame SHALL provide a skip link, a header, a main region and footer links to both pages.
3. THE App_Footer SHALL link to the Privacy_Page and the Attributions_Page.
4. THE Sign_In_Page SHALL link to the Privacy_Page and the Attributions_Page.

### Requirement 10: States, i18n and accessibility

**User Story:** As a visitor using a keyboard or a screen reader, I want the pages to be usable and to report loading and errors, so that I am not blocked.

#### Acceptance Criteria

1. WHILE the Legal_Payload loads, THE Privacy_Page and THE Attributions_Page SHALL show a Skeleton.
2. IF the Legal_Endpoint request fails, THEN THE Privacy_Page and THE Attributions_Page SHALL show an ErrorState with a retry action that repeats the request.
3. THE Privacy_Page and THE Attributions_Page SHALL take all copy from i18n keys defined in the Copy_Table.
4. THE Privacy_Page and THE Attributions_Page SHALL be operable by keyboard alone.
5. THE Privacy_Page and THE Attributions_Page SHALL pass axe with no WCAG 2.2 AA violation.
6. THE `ui-reviewer` agent SHALL return PASS for both pages.

### Requirement 11: Wording

**User Story:** As the product owner, I want the copy to make no promise the product cannot keep, so that the pages respect the wording rules of PROJECT.md.

#### Acceptance Criteria

1. THE Privacy_Page and THE Attributions_Page SHALL contain no statement that a bank will accept or reject a file.
2. THE Privacy_Page and THE Attributions_Page SHALL present no Swift cutover date as set.
3. THE English i18n file `apps/web/src/i18n/en.json` SHALL contain no match for the pattern `will (accept|reject)`.

### Requirement 12: Property tests

**User Story:** As a maintainer, I want the two invariants proven by tests that catch a planted bug, so that a regression cannot ship an unattributed dataset or a wrong retention claim.

#### Acceptance Criteria

1. THE Attribution_Tests SHALL name the property P-ATTR-1 in the test title.
2. THE Retention_Copy_Tests SHALL name the property P-RET-COPY in the test titles.
3. THE Attribution_Tests SHALL fail on a planted bug that removes the `geonames-postal` entry from the Notice_File.
4. THE Retention_Copy_Tests SHALL fail on a planted bug that changes the migration interval to 31 days.
5. THE task that adds each property SHALL record the counterexample and seed of its planted bug.
