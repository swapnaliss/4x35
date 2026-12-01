`column-mapping` extends the parent spec [`ingest`](../ingest/requirements.md) for the CSV and XLSX formats ([`ingest-csv`](../ingest-csv/requirements.md), [`ingest-xlsx`](../ingest-xlsx/requirements.md)). `ingest` stays the parent spec for upload, dedup and the parse job. `column-mapping` owns detection, the mapping API and the mapping screen.

# Requirements Document

## Introduction

Ticket M2-05 (ADR 0005, ADR 0006, ADR 0012), core journey step 3: "Map columns (auto-detected), pick a bank pack and the target form (structured or hybrid)". A real ERP export has its own headers, so the thin slice of M1-07, which reads only the columns named `name`, `address1` to `address4` and `country`, cannot structure it. This spec adds pure column detection, a `GET` and a `PUT` mapping endpoint, an upload option that holds the parse job until the person confirms the mapping, and the mapping screen at `/w/$workspaceId/batches/$batchId/mapping`, built to `docs/design/screens/upload-and-mapping.md`.

Detection only suggests. A person confirms every map, and the parse job reads only the confirmed map. Detection invents no value: it assigns roles to source columns and gives a reason key for each suggestion.

The batch unique key `(workspace, sha256, pack_id, pack_version, form)` makes a repeated upload idempotent (architecture §2). The `PUT` reports a second batch with the same key as a 409. No schema migration is needed: the map is stored in the existing `batches.column_map` jsonb column.

Out of scope: saved mapping templates per workspace (logged to `/backlog` if wanted) and the health report screen (M2-16). Payment files (pain.001, MT101) have a mapping fixed by the format and are not mapped here.

## Glossary

- **Mapping_Detector**: `detectMapping(headers, sampleRows)` in `apps/server/src/modules/ingest/mapping/detect.ts`. A pure function with no I/O.
- **Alias_Table**: the closed table in `apps/server/src/modules/ingest/mapping/aliases.ts` that maps a normalised header to a Role, for English, German, French, Spanish, Dutch, Italian and Japanese.
- **Normalised_Header**: a header text after NFKC normalisation, conversion to lower case, and removal of every character that is not a letter or a digit.
- **Sample_Rows**: the first 50 data rows of a table, each cell a string.
- **Role**: one of `name`, `addressLine1`, `addressLine2`, `addressLine3`, `addressLine4`, `street`, `buildingNumber`, `postcode`, `town`, `region`, `country`, `iban`, `account` or `ignore`.
- **Address_Line_Role**: one of `addressLine1` to `addressLine4`.
- **Column_Key**: the identifier of a source column in a stored map: the header text when it is non-blank and unique among the headers, else `#<n>` where `n` is the 1-based position of the column.
- **Suggestion**: `{column, key, header, role, confidence, reason}` where `column` is the 0-based column index, `key` is the Column_Key, `confidence` is `high`, `medium` or `low`, and `reason` is a reason key.
- **Reason_Key**: one of `mapping.reason.header`, `mapping.reason.ibanChecksum`, `mapping.reason.countryCodes`, `mapping.reason.position`, `mapping.reason.noMatch` or `mapping.reason.taken`.
- **Column_Map**: the list `[{column, role}]` that assigns a Role to source columns.
- **Map_Validator**: `validateMap(columns)` in `apps/server/src/modules/ingest/mapping/`. A pure function that returns `ok` or one Map_Reason.
- **Map_Reason**: one of `mapping.column_twice`, `mapping.role_twice`, `mapping.address_order` or `mapping.no_address`.
- **Stored_Map**: the value of `batches.column_map` after confirmation: Role to Column_Key pairs, plus `@mapping: confirmed` and `@sheet`.
- **Mapping_State**: the batch field `mapping` with the value `auto`, `pending` or `confirmed`, derived from `batches.column_map`.
- **Pack**: a rule pack with `id`, `version`, `title`, `sources`, `effective_from` and the forms allowed per message version. The list is `core-minimal@0.1.0` plus the packs in `packages/rulepacks`.
- **Form**: the target address form, `structured` or `hybrid`.
- **Mapping_Api**: the routes in `apps/server/src/modules/ingest/mapping/routes.ts`, written with zod-openapi.
- **Mapping_Get**: `GET /api/v1/workspaces/{id}/batches/{batchId}/mapping`.
- **Mapping_Put**: `PUT /api/v1/workspaces/{id}/batches/{batchId}/mapping`.
- **Upload_Service**: the upload route code owned by the `ingest` spec.
- **Parse_Worker**: the resource-limited worker thread that parses uploaded files.
- **Parse_Job**: the pg-boss parse job of the batch, keyed (batch, pack, parse, 0).
- **Batch_Uploaded_Event**: the `BatchUploaded` event written with the state change.
- **Batch_Repository**: the workspace-scoped repository for batches.
- **Authz_Matrix_Test**: `apps/server/test/integration/authz-matrix.test.ts`.
- **Problem_Response**: an RFC 9457 `application/problem+json` response.
- **Mapping_Screen**: the route `apps/web/src/routes/batches/$batchId/mapping.tsx` and the components under `apps/web/src/features/mapping/`.
- **Mapping_Table**: the table of source columns on the Mapping_Screen.
- **Copy_Sync**: `apps/web/scripts/sync-copy.mjs`, which syncs `apps/web/src/i18n/en.json` from the Copy tables of the screen specs.
- **Axe_Scan**: an `@axe-core/playwright` scan for WCAG 2.2 AA violations.
- **Kiro_Usage_Log**: `docs/kiro-usage.md`.

## Requirements

### Requirement 1: Detect a role for every source column

**User Story:** As an AP clerk, I want each column of my file given a suggested role with a reason, so that I can confirm the map instead of building it.

#### Acceptance Criteria

1. WHEN the Mapping_Detector receives the headers and the Sample_Rows of a table, THE Mapping_Detector SHALL return exactly one Suggestion for each source column, in column order.
2. THE Mapping_Detector SHALL set `column` of each Suggestion to the 0-based index of the column and `header` to the header text.
3. THE Mapping_Detector SHALL set `key` of each Suggestion to the Column_Key of the column.
4. THE Mapping_Detector SHALL set `role` of each Suggestion to one Role and `reason` to one Reason_Key.
5. THE Mapping_Detector SHALL read no more than the first 50 data rows.
6. THE Mapping_Detector SHALL perform no I/O.

### Requirement 2: Detect a role from the header name

**User Story:** As an AP clerk, I want headers in my own language recognised, so that a German or Japanese export maps without manual work.

#### Acceptance Criteria

1. WHEN the Normalised_Header of a column is in the Alias_Table, THE Mapping_Detector SHALL assign the Role of that alias to the column with confidence `high` and the Reason_Key `mapping.reason.header`.
2. THE Alias_Table SHALL hold aliases in English, German, French, Spanish, Dutch, Italian and Japanese.
3. THE Alias_Table SHALL be a closed table committed in `aliases.ts`, with no alias created at run time.
4. WHEN the Normalised_Header of an address-line column carries no digit, THE Mapping_Detector SHALL assign the next Address_Line_Role not yet assigned.
5. WHEN a header of a German-language file such as `Name`, `Straße`, `PLZ`, `Ort` or `Land` is detected, THE Mapping_Detector SHALL assign `name`, `street`, `postcode`, `town` and `country` with confidence `high`.

### Requirement 3: Detect a role from the shape of the values

**User Story:** As an AP clerk, I want an IBAN or country column found by its values, so that a column with an odd header is still suggested.

#### Acceptance Criteria

1. WHEN at least 80% of the non-blank Sample_Rows values of a column pass the IBAN mod-97 check, THE Mapping_Detector SHALL assign `iban` to the column with confidence `high` and the Reason_Key `mapping.reason.ibanChecksum`.
2. WHEN a column whose header Role is `account` meets the condition of criterion 3.1, THE Mapping_Detector SHALL assign `iban` to the column instead of `account`.
3. WHEN at least 80% of the non-blank Sample_Rows values of a column are ISO 3166 alpha-2 codes known to the domain core, THE Mapping_Detector SHALL assign `country` to the column with confidence `medium` and the Reason_Key `mapping.reason.countryCodes`.
4. WHERE the header of a column is in the Alias_Table, THE Mapping_Detector SHALL apply the value-shape signals only as stated in criterion 3.2.

### Requirement 4: Detect unnamed address columns by position

**User Story:** As an AP clerk, I want an address in four unnamed columns read as four address lines, so that a headerless export still works.

#### Acceptance Criteria

1. WHEN no column has received an Address_Line_Role from its header, THE Mapping_Detector SHALL assign `addressLine1` to `addressLine4`, left to right, to the text columns with a blank header that have no Role from criteria 3.1 to 3.3, with confidence `low` and the Reason_Key `mapping.reason.position`.
2. WHEN a file holds an address in four unnamed columns, THE Mapping_Detector SHALL assign `addressLine1` to `addressLine4` to those four columns in order.
3. THE Mapping_Detector SHALL assign `ignore` and the Reason_Key `mapping.reason.noMatch` to a column that no signal matches.
4. WHEN a Role is already assigned to an earlier column, THE Mapping_Detector SHALL assign `ignore` and the Reason_Key `mapping.reason.taken` to a later column that matches the same Role.

### Requirement 5: Validate a column map

**User Story:** As a reviewer, I want one validator for every column map, so that no confirmed map assigns a column twice.

#### Acceptance Criteria

1. IF a column holds more than one Role in the Column_Map, THEN THE Map_Validator SHALL return `mapping.column_twice`.
2. IF a Role other than `ignore` is held by more than one column, THEN THE Map_Validator SHALL return `mapping.role_twice`.
3. IF an Address_Line_Role is assigned without every lower-numbered Address_Line_Role being assigned, THEN THE Map_Validator SHALL return `mapping.address_order`.
4. IF the Column_Map holds no Address_Line_Role, no `street` and no `country`, THEN THE Map_Validator SHALL return `mapping.no_address`.
5. WHEN the Column_Map meets criteria 5.1 to 5.4, THE Map_Validator SHALL return `ok`.
6. THE Map_Validator SHALL accept the Address_Line_Roles `addressLine1` to `addressLine4` assigned to four different columns in order.
7. THE Map_Validator SHALL perform no I/O.

### Requirement 6: Read the mapping state of a batch

**User Story:** As an AP clerk, I want the mapping screen to load everything it needs in one call, so that I can map columns and pick a pack without waiting.

#### Acceptance Criteria

1. WHEN a reviewer or owner of the workspace calls Mapping_Get for a batch, THE Mapping_Api SHALL return `format`, `headers`, the 5 first data rows as sample rows, `suggestions`, the Stored_Map when one exists, and `packs`.
2. WHERE the batch format is `xlsx`, THE Mapping_Api SHALL return `sheets` and the selected `sheet` in the Mapping_Get response.
3. THE Mapping_Api SHALL return for each pack in `packs` the `id`, `version`, `title`, `sources`, `effective_from` and the forms allowed per message version.
4. THE Mapping_Api SHALL list `core-minimal@0.1.0` and the rule packs from `packages/rulepacks` in `packs`.
5. THE Mapping_Api SHALL run the preview parse of Mapping_Get in the Parse_Worker.
6. WHEN the Mapping_Get query names a sheet of the workbook, THE Mapping_Api SHALL return the headers, sample rows and suggestions of that sheet.
7. THE Mapping_Api SHALL describe Mapping_Get and Mapping_Put in the zod-openapi document.

### Requirement 7: Reject an invalid confirmation

**User Story:** As an AP clerk, I want a clear reason when my mapping cannot be saved, so that I know what to change.

#### Acceptance Criteria

1. IF the body of Mapping_Put does not match the schema `{columns:[{column, role}], sheet?, pack:{id,version}, form}`, THEN THE Mapping_Api SHALL return a Problem_Response with status 400.
2. IF the Map_Validator returns a Map_Reason for the submitted columns, THEN THE Mapping_Api SHALL return a Problem_Response with status 422 and the Map_Reason in `reason`.
3. IF the pack id and version are not in the list of packs, THEN THE Mapping_Api SHALL return a Problem_Response with status 422 and `reason` `mapping.pack_unknown`.
4. IF the form is not allowed by the pack, THEN THE Mapping_Api SHALL return a Problem_Response with status 422 and `reason` `mapping.form_not_allowed`.
5. IF the `sheet` is not a sheet of the workbook, THEN THE Mapping_Api SHALL return a Problem_Response with status 422 and `reason` `mapping.sheet_unknown`.
6. WHEN the Mapping_Api returns a Problem_Response under criteria 7.1 to 7.5, THE Mapping_Api SHALL leave the batch, its Stored_Map and the job queue unchanged.

### Requirement 8: Refuse a mapping that cannot change

**User Story:** As an AP clerk, I want to be told when a batch cannot be mapped again, so that I do not start a second parse by mistake.

#### Acceptance Criteria

1. IF the batch is in any state other than `uploaded`, from `parsing` on, THEN THE Mapping_Api SHALL return a Problem_Response with status 409 for Mapping_Put.
2. IF the batch format is pain.001 or MT101, THEN THE Mapping_Api SHALL return a Problem_Response with status 409 for Mapping_Put, because the mapping is fixed by the format.
3. IF another batch of the workspace holds the same `(sha256, pack id, pack version, form)`, THEN THE Mapping_Api SHALL return a Problem_Response with status 409 that carries the `batchId` of that batch.
4. WHEN the Mapping_Api returns a Problem_Response under criteria 8.1 to 8.3, THE Mapping_Api SHALL leave the batch, its Stored_Map and the job queue unchanged.

### Requirement 9: Confirm the mapping in one transaction

**User Story:** As an AP clerk, I want Confirm to start the check, so that the file is parsed with the map I approved.

#### Acceptance Criteria

1. WHEN Mapping_Put receives a valid body for a batch in state `uploaded`, THE Mapping_Api SHALL, in one database transaction, store the Stored_Map in `batches.column_map`, set the pack id, the pack version and the form of the batch, move the batch from `uploaded` to `parsing`, write the audit event `batch.mapping_confirmed`, write the Batch_Uploaded_Event and enqueue the Parse_Job with the key (batch, pack, parse, 0).
2. THE Mapping_Api SHALL store in the Stored_Map each assigned Role as a key with its Column_Key as the value, `@mapping` with the value `confirmed`, and `@sheet` with the sheet name.
3. WHEN Mapping_Put succeeds, THE Mapping_Api SHALL enqueue exactly one Parse_Job.
4. IF the transaction of criterion 9.1 fails, THEN THE Mapping_Api SHALL leave the batch in state `uploaded` and enqueue no Parse_Job.
5. WHERE the request carries an `Idempotency-Key`, WHEN Mapping_Put repeats the same key, THE Mapping_Api SHALL return the stored response of the first call and enqueue no second Parse_Job.
6. THE Mapping_Api SHALL perform no slow work inside the request of Mapping_Put.

### Requirement 10: Parse with the confirmed map

**User Story:** As an AP clerk, I want the parse to use my confirmed map, so that every record carries the columns I chose.

#### Acceptance Criteria

1. WHEN the Parse_Job runs for a batch with `@mapping` `confirmed`, THE Parse_Job SHALL read the Stored_Map.
2. THE Parse_Job SHALL write the Address_Line_Role columns to the original lines of the record in the order `addressLine1` to `addressLine4`, then `street`, `buildingNumber`, `postcode`, `town` and `region`.
3. THE Parse_Job SHALL take the country hint of the record from the `country` column, as the Parse_Job does without a mapping.
4. THE Parse_Job SHALL keep the `iban` and `account` columns in the Stored_Map only and SHALL write them to no record.
5. WHEN the Parse_Job runs again for the same batch, THE Parse_Job SHALL leave the stored records unchanged, with the job idempotent by (batch, pack, parse, 0).

### Requirement 11: Hold the parse for review at upload

**User Story:** As an AP clerk, I want to upload a list and review its mapping before it is parsed, so that a wrong guess never reaches structuring.

#### Acceptance Criteria

1. WHERE the upload multipart field `mapping` is absent or `auto`, THE Upload_Service SHALL enqueue the Parse_Job at upload with the header map of M1-07, as before.
2. WHERE the upload multipart field `mapping` is `review` and the file format is CSV or XLSX, THE Upload_Service SHALL keep the batch in state `uploaded`, enqueue no Parse_Job and store `{"@mapping":"pending"}` in `batches.column_map`.
3. IF the upload multipart field `mapping` is `review` and the file format is pain.001 or MT101, THEN THE Upload_Service SHALL return a Problem_Response with status 422.
4. THE Upload_Service SHALL return `format` and `mapping` with the value `auto`, `pending` or `confirmed` in the batch resource.
5. THE Upload_Service SHALL store the batch state of criterion 11.2 with no schema migration.

### Requirement 12: Restrict the endpoints to reviewers and owners

**User Story:** As a workspace owner, I want only reviewers and owners to map a batch, so that other members and other workspaces cannot change it.

#### Acceptance Criteria

1. WHEN a request to Mapping_Get or Mapping_Put carries no session, THE Mapping_Api SHALL return a Problem_Response with status 401.
2. IF a request to Mapping_Put carries no valid CSRF token, THEN THE Mapping_Api SHALL return a Problem_Response with status 403.
3. IF the caller is not a member of the workspace in the path, THEN THE Mapping_Api SHALL return a Problem_Response with status 404.
4. IF the caller is a member of the workspace but neither a reviewer nor an owner, THEN THE Mapping_Api SHALL return a Problem_Response with status 403.
5. THE Mapping_Api SHALL read and write batches through the Batch_Repository.
6. THE Authz_Matrix_Test SHALL hold entries for Mapping_Get and Mapping_Put.

### Requirement 13: Show the source columns and let the person assign roles

**User Story:** As an AP clerk, I want to see each column with sample values and change its role, so that I can correct a wrong suggestion.

#### Acceptance Criteria

1. WHEN the Mapping_Screen has loaded the Mapping_Get response, THE Mapping_Screen SHALL show the Mapping_Table with one row per source column.
2. THE Mapping_Screen SHALL show in each Mapping_Table row the header, three sample values in the mono font with `dir="auto"`, a role select, the confidence band as text and the reason text of the Reason_Key.
3. THE Mapping_Screen SHALL preselect the role of each Suggestion in the role select.
4. THE Mapping_Screen SHALL set `data-testid` `mapping-role-<column>` on the role select of each column.
5. WHEN a row has the confidence `low`, THE Mapping_Screen SHALL show the `review` badge with the text "Check this mapping" and keep the Confirm action enabled.
6. WHEN the person picks a role already held by another column, THE Mapping_Screen SHALL move that role to the picked column, set the other column to `ignore` and announce the swap in a polite live region.
7. IF the current map has no Address_Line_Role, no `street` and no `country`, THEN THE Mapping_Screen SHALL mark the Mapping_Table `fail` and show the text "Map at least the address lines or the country to continue."
8. WHILE the current map returns a Map_Reason from the Map_Validator, THE Mapping_Screen SHALL set Confirm to `aria-disabled="true"` with the reason as its tooltip.

### Requirement 14: Pick the sheet, the pack and the form

**User Story:** As a treasury analyst, I want to choose the sheet, the pack and the target form on the same screen, so that the check runs with my choices.

#### Acceptance Criteria

1. WHERE the batch format is `xlsx`, THE Mapping_Screen SHALL show a sheet picker with every sheet name.
2. WHEN the person picks another sheet, THE Mapping_Screen SHALL reload the headers, sample rows and suggestions for that sheet.
3. THE Mapping_Screen SHALL show a pack select with `data-testid` `mapping-pack`, with each option text `<pack>@<version>`.
4. THE Mapping_Screen SHALL show the source name, the retrieved date and the `effective_from` value of the selected pack, and "Effective from: not set" when `effective_from` is `not_set`.
5. THE Mapping_Screen SHALL word the pack as "checked against `<pack>@<version>`" and SHALL contain no text that states a bank will accept or reject a file.
6. THE Mapping_Screen SHALL show a radio group for the target form, Structured and Hybrid, with `data-testid` `mapping-form`.
7. THE Mapping_Screen SHALL offer in the form radio group only the forms that the selected pack allows.
8. THE Mapping_Screen SHALL show a Confirm action with `data-testid` `mapping-confirm`.
9. WHEN the person activates Confirm with a valid map, THE Mapping_Screen SHALL send Mapping_Put with a new `Idempotency-Key` and, on success, move to the batch status page of the batch.
10. WHEN Mapping_Put returns status 409 with a `batchId`, THE Mapping_Screen SHALL show the text "You uploaded this file with the same pack and form" with the action "Open that batch".

### Requirement 15: Show empty, loading and error states

**User Story:** As an AP clerk, I want the screen to say what is happening when there is nothing to map, while it loads and when the server fails, so that I know what to do next.

#### Acceptance Criteria

1. IF the Mapping_Get response holds no columns, THEN THE Mapping_Screen SHALL show the designed empty state.
2. WHILE the Mapping_Get request is pending, THE Mapping_Screen SHALL show skeleton rows with the visible text "Matching columns".
3. IF the Mapping_Get request or the Mapping_Put request fails, THEN THE Mapping_Screen SHALL show the error state with the trace id and a "Try again" action, and keep the chosen roles.
4. IF the Mapping_Get response lists a batch that is not in state `uploaded`, THEN THE Mapping_Screen SHALL show the current state of the batch with a link to the batch status page.

### Requirement 16: Support keyboard use and assistive technology

**User Story:** As a keyboard user, I want to finish the mapping without a mouse, so that I can map a file quickly.

#### Acceptance Criteria

1. THE Mapping_Screen SHALL reach every control, the sheet picker, each role select, the pack select, the form radio group and Confirm, with Tab and Shift+Tab.
2. WHEN the person presses Ctrl+Enter, or Cmd+Enter on macOS, with a valid map, THE Mapping_Screen SHALL run the Confirm action.
3. WHEN the person presses Escape, THE Mapping_Screen SHALL close an open select or tooltip.
4. THE Mapping_Screen SHALL give each role select an accessible name that includes the header of its column.
5. THE Mapping_Screen SHALL show the confidence as a text band and not by colour alone.
6. THE Axe_Scan of the Mapping_Screen in the Playwright run SHALL report no WCAG 2.2 AA violation.

### Requirement 17: Keep every visible string in i18next keys

**User Story:** As a translator, I want every string of the screen in the language files, so that the screen can be translated.

#### Acceptance Criteria

1. THE Mapping_Screen SHALL take every user-visible string from an i18next key in `apps/web/src/i18n/en.json`.
2. THE Copy_Sync SHALL sync the keys of the screen from the Copy table of `docs/design/screens/upload-and-mapping.md`.
3. IF a file of the Mapping_Screen holds literal JSX text, THEN THE web test suite SHALL fail.
4. IF a key used by the Mapping_Screen is missing from `mapping.json`, THEN THE web test suite SHALL fail.
5. THE Mapping_Screen SHALL render the Reason_Keys `mapping.reason.header`, `mapping.reason.ibanChecksum`, `mapping.reason.countryCodes`, `mapping.reason.position`, `mapping.reason.noMatch` and `mapping.reason.taken` from i18next keys.

### Requirement 18: Prove detection and validation with properties

**User Story:** As a reviewer, I want the detection and validation invariants proven by property tests, so that a change cannot silently break them.

#### Acceptance Criteria

1. FOR ALL generated headers and Sample_Rows, THE Mapping_Detector SHALL return the same Suggestions on repeated calls, and the Suggestions SHALL not change when rows after the first 50 are added (`P-MAP-1`).
2. FOR ALL generated column maps, THE Map_Validator SHALL accept a map only when each column holds at most one Role, each Role other than `ignore` is held by at most one column and the Address_Line_Roles are numbered in order (`P-MAP-2`).
3. FOR ALL generated headers and Sample_Rows, the Suggestions of the Mapping_Detector SHALL pass the Map_Validator, except for `mapping.no_address` (`P-MAP-2`).
4. THE test suite SHALL run each of `P-MAP-1` and `P-MAP-2` as one fast-check test with at least 300 runs.
5. THE test suite SHALL generate headers in the seven languages of the Alias_Table, blank and duplicate headers, and values with whitespace runs, tabs, non-breaking spaces, NFC and NFD forms, and CJK, Devanagari, Arabic, Cyrillic and accented Latin text.
6. THE design SHALL record, for each of the two properties, one planted bug that makes the property fail, with its counterexample and seed.

### Requirement 19: Detect the roles of the CSV and XLSX fixtures

**User Story:** As a reviewer, I want detection checked against every fixture, so that the suggestions match real exports.

#### Acceptance Criteria

1. WHEN detection runs on every CSV fixture of M2-01 and every XLSX fixture of M2-02, THE Mapping_Detector SHALL return the expected Role for each column of each fixture.
2. WHEN detection runs on the German-header fixture, THE Mapping_Detector SHALL return the expected Roles of requirement 2, criterion 2.5.
3. WHEN detection runs on the fixture whose address is in four unnamed columns, THE Mapping_Detector SHALL return `addressLine1` to `addressLine4` for those columns.

### Requirement 20: Prove the API on the local Postgres

**User Story:** As a reviewer, I want the endpoints proven against a real database, so that the transaction and the idempotency are known to hold.

#### Acceptance Criteria

1. WHEN an integration test sends a valid Mapping_Put, THE integration test SHALL check that the batch is in state `parsing` and that exactly one Parse_Job is enqueued in the same transaction.
2. WHEN an integration test replays the same `Idempotency-Key`, THE integration test SHALL check that the response equals the first response and that no second Parse_Job exists.
3. WHEN an integration test sends a Mapping_Put for a duplicate `(sha256, pack, version, form)`, THE integration test SHALL check status 409 with the id of the existing batch.
4. WHEN an integration test sends a Mapping_Put with a form that the pack does not allow, THE integration test SHALL check status 422 with `reason` `mapping.form_not_allowed` and the content type `application/problem+json`.
5. THE Authz_Matrix_Test SHALL check, for both endpoints, status 404 for a user of another workspace, 401 without a session and 403 without a CSRF token.

### Requirement 21: Prove the screen end to end

**User Story:** As a judge, I want the mapping step shown working from the keyboard, so that the demo scene is reproducible.

#### Acceptance Criteria

1. WHEN the Playwright run on the local stack uploads a CSV with `mapping=review`, accepts the suggestions, picks a pack and a form, and confirms, THE Playwright run SHALL reach the batch status page using only the keyboard.
2. THE Playwright run SHALL verify the empty state (no columns), the loading state and the error state (API failure) of the Mapping_Screen and save a screenshot of each in `.review/`.
3. THE Playwright run SHALL include the Axe_Scan of requirement 16, criterion 16.6.

### Requirement 22: Traceability and review

**User Story:** As a reviewer, I want the spec, its log and the design review in the repo, so that the ticket's work can be audited.

#### Acceptance Criteria

1. THE Kiro spec SHALL exist at `.kiro/specs/column-mapping/` with the properties `P-MAP-1` and `P-MAP-2` named.
2. THE Kiro_Usage_Log SHALL hold an entry for the `column-mapping` spec with the date, the ticket M2-05, the surface, what ran, the Kiro version and the credits used.
3. THE Mapping_Screen SHALL pass the `ui-reviewer` agent against `docs/design/` before it merges.
4. THE Mapping_Detector and the Map_Validator SHALL import no framework, SDK or database module.
