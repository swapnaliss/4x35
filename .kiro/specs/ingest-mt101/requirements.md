`ingest-mt101` is a child of the parent spec [`ingest`](../ingest/requirements.md). `ingest` stays the parent spec for upload, dedup and the parse job. `ingest-mt101` owns the MT101 codec.

# Requirements Document

## Introduction

Ticket M2-04, pillar P1 "ingest anything, round-trip its layout". MT101 is the "dead technology" 4x35 resurrects: corporates still send MT101 to banks that accept hybrid addresses through the F options of fields 50a and 59a, each with four lines of 35 characters. This spec adds an MT101 codec to the pure workspace `packages/formats`: read the 50a and 59a fields into Records with byte ranges, render new F-option fields from approved values, and replace only the bytes of one field. Original bytes are immutable and a value is never truncated.

The `ingest` spec keeps the upload route, dedup and the parse job pattern. This spec adds the MT101 format to them: a new job `ingest.parse-mt101`, an MT101 entry in the ingest worker thread, and a batch of kind `payment_file`.

Out of scope: MT-to-MX conversion beyond addresses, fields other than 50a and 59a, and MT101-specific bank pack rules (the packs of M2-07 to M2-09 target pain.001).

## Glossary

- **Formats_Package**: the workspace `packages/formats`, pure (no DB access, no I/O).
- **Mt101_Reader**: the code in `packages/formats/src/mt101/read.ts`.
- **Mt101_Writer**: the code in `packages/formats/src/mt101/write.ts`, with `renderField59F`, `renderField50F`, `spliceField` and `rewriteField`.
- **Mt101_Charset_Check**: the code in `packages/formats/src/mt101/charset.ts`, using the `swift-x` set of `packages/core/src/rules/charsets.ts`.
- **Swift_X_Set**: the `swift-x` character set of the Charsets table in core.
- **Mt101_Message**: one MT101 message in a file, made of blocks `{1:}`, `{2:}`, `{3:}`, `{4:...-}` and `{5:}`.
- **Block_4**: the text block `{4:` to `-}` of an Mt101_Message.
- **Sequence_A**: the fields of Block_4 before the first `:21:` field.
- **Sequence_B**: one repeating group of fields in Block_4 that starts at a `:21:` field.
- **Party_Field**: a field with tag 50 or 59, with its option letter if any.
- **Address_Option**: a Party_Field option that carries an address: 50F, 50H, 59 (no letter) and 59F.
- **Addressless_Option**: a Party_Field option that carries no address: 50C, 50G, 50L and 59A.
- **Coded_Line**: a line of an F option that starts with `1/`, `2/` or `3/` (or `4/` to `8/`).
- **Field_Range**: the byte range of a Party_Field from its leading `:` to the end of its last line, EOL excluded.
- **Mt_Location**: the Record location `{kind: "mt", message, txIndex, tag, option, byteStart, byteEnd}`.
- **Mt_Record**: a Record created by the Mt101_Reader, with the Mt_Location, party role, account, name, address lines and all field lines verbatim.
- **Finding**: a coded, machine-readable report of a condition in a file or a value. A Finding code starts with `mt101.`.
- **Upload_Service**: the upload route code in `apps/server/src/ingest/`, owned by the `ingest` spec.
- **Parse_Worker**: the ingest worker thread `apps/server/src/ingest/parse-worker.ts`.
- **Mt101_Parse_Job**: the pg-boss job `ingest.parse-mt101`.
- **Mt101_Fixtures**: the synthetic files in `fixtures/ingest/mt101/*.txt`.
- **Problem_Response**: an RFC 9457 `application/problem+json` response.
- **Kiro_Usage_Log**: `docs/kiro-usage.md`.

## Requirements

### Requirement 1: Read MT101 messages and blocks

**User Story:** As an AP clerk, I want an MT101 file read exactly as sent, so that its address fields can be structured without altering anything else.

#### Acceptance Criteria

1. WHEN bytes of an MT101 file are given, THE Mt101_Reader SHALL split the file into Mt101_Messages and split each Mt101_Message into its blocks `{1:}`, `{2:}`, `{3:}`, `{4:}` and `{5:}`.
2. WHEN a Block_4 is read, THE Mt101_Reader SHALL split it into Sequence_A and one Sequence_B for each `:21:` field.
3. THE Mt101_Reader SHALL accept CRLF and LF as the EOL and detect the EOL of each file.
4. THE Mt101_Reader SHALL perform no I/O.
5. IF the file holds no MT101 message or an Mt101_Message has no Block_4, THEN THE Mt101_Reader SHALL return the Finding `mt101.malformed` and no Mt_Record.
6. IF a line of a Party_Field is not valid UTF-8, THEN THE Mt101_Reader SHALL return the Finding `mt101.decode_error` and no Mt_Record.

### Requirement 2: Produce Records for fields 50a and 59a

**User Story:** As an AP clerk, I want the debtor and creditor addresses of every transaction extracted, so that I can review them.

#### Acceptance Criteria

1. WHEN a Party_Field has an Address_Option, THE Mt101_Reader SHALL produce one Mt_Record with the Mt_Location, where `message` is the 0-based index of the Mt101_Message, `txIndex` is 0 for Sequence_A and n for the n-th Sequence_B, `tag` is "50" or "59", and `option` is "", "A", "C", "F", "G", "H" or "L".
2. THE Mt101_Reader SHALL set the Field_Range of an Mt_Record from the leading `:` of the field to the end of its last line, EOL excluded.
3. WHEN a Party_Field has an Addressless_Option, THE Mt101_Reader SHALL produce no Mt_Record for it.
4. WHEN the Party_Field is 50F or 50H, THE Mt101_Reader SHALL set the party role of the Mt_Record to `debtor`.
5. WHEN the Party_Field is 59 or 59F, THE Mt101_Reader SHALL set the party role of the Mt_Record to `creditor`.
6. WHEN the first line of a Party_Field starts with `/`, THE Mt101_Reader SHALL set the account of the Mt_Record to that line without its leading `/`.
7. IF the first line of a Party_Field does not start with `/`, THEN THE Mt101_Reader SHALL set the account of the Mt_Record to null.
8. WHEN the Party_Field is an F option, THE Mt101_Reader SHALL keep the codes `1/`, `2/` and `3/` in the lines, take the `1/` lines as name lines, and take the `2/` and `3/` lines verbatim, codes included, as address lines.
9. WHEN an F option holds a Coded_Line with a code from `4/` to `8/`, THE Mt101_Reader SHALL keep that line in the lines of the Mt_Record and leave it out of the address lines.
10. WHEN the Party_Field is a free-format option (50H or 59), THE Mt101_Reader SHALL take the first line after the account line as the name and the remaining lines as address lines.
11. THE Mt101_Reader SHALL carry every line of the field verbatim in the `lines` of the Mt_Record.
12. WHEN the first `3/` line of an F option starts with a country code that core knows, THE Mt101_Reader SHALL set the country hint of the Mt_Record to that code.

### Requirement 3: Render the F options from approved fields

**User Story:** As a treasury analyst, I want approved address fields written back as a 50F or 59F field, so that the bank receives a hybrid address.

#### Acceptance Criteria

1. WHEN `renderField59F` or `renderField50F` receives an account, name lines and approved fields, THE Mt101_Writer SHALL build the lines in this order: the account line, the `1/` name lines, the `2/` address lines, and the `3/` line.
2. THE Mt101_Writer SHALL put the street name and the building number on one `2/` line when they fit, and otherwise each on its own `2/` line.
3. THE Mt101_Writer SHALL then add the building name, floor, room, PO box, district, town location, country subdivision and each address line, each on its own `2/` line.
4. THE Mt101_Writer SHALL build the `3/` line as `3/CC/Town`, or as `3/CC/PostCode Town` when a postcode is approved.
5. WHEN the render succeeds, THE Mt101_Writer SHALL return the rendered field text and no Finding.

### Requirement 4: Never shorten a value

**User Story:** As a treasury analyst, I want a value that does not fit refused, so that no address is silently cut.

#### Acceptance Criteria

1. IF a value is longer than 33 characters after its `n/` code, THEN THE Mt101_Writer SHALL return the Finding `mt101.value_too_long` and no rendered text.
2. IF the rendered field would hold more than 4 coded lines after the account line, THEN THE Mt101_Writer SHALL return the Finding `mt101.value_too_long` and no rendered text.
3. IF the account line, including its leading `/`, is longer than 35 characters, THEN THE Mt101_Writer SHALL return the Finding `mt101.value_too_long` and no rendered text.
4. IF a render fails, THEN `rewriteField(original, location, rendered)` SHALL return the original bytes unchanged together with the Findings.
5. WHEN a render succeeds, THE Mt101_Writer SHALL measure length in Unicode code points.

### Requirement 5: Refuse characters outside the SWIFT X set

**User Story:** As a treasury analyst, I want characters the bank cannot take reported, so that nothing is replaced behind my back.

#### Acceptance Criteria

1. IF a new value holds a character outside the Swift_X_Set, THEN THE Mt101_Charset_Check SHALL return the Finding `mt101.charset` naming the character.
2. IF the Finding `mt101.charset` is returned, THEN THE Mt101_Writer SHALL return no rendered text and leave the original field bytes unchanged.
3. THE Mt101_Charset_Check SHALL leave every character of the value as given, with no replacement.

### Requirement 6: Replace only one field's bytes

**User Story:** As a treasury analyst, I want the corrected file identical to my original except for the corrected fields, so that the bank sees nothing else changed.

#### Acceptance Criteria

1. WHEN `spliceField(original, location, newText)` is called, THE Mt101_Writer SHALL replace only the bytes in the Field_Range of the location with the bytes of `newText`.
2. THE Mt101_Writer SHALL leave every byte outside the Field_Range unchanged, including the EOL after the replaced field.
3. WHEN every field is re-emitted with its own original text, THE Mt101_Writer SHALL return bytes identical to the original.
4. WHEN a new field text is built for a file with CRLF EOL, THE Mt101_Writer SHALL join its lines with CRLF, and with LF for a file with LF EOL.

### Requirement 7: Prove the byte and line invariants with properties

**User Story:** As a reviewer, I want the byte and line invariants proven by property tests, so that the codec cannot silently alter a payment file.

#### Acceptance Criteria

1. FOR ALL generated MT101 messages and all replaced fields, THE Mt101_Writer SHALL leave the bytes outside the replaced field unchanged (`P-MT-1`).
2. FOR ALL generated MT101 messages, re-emitting every field unchanged through the Mt101_Writer SHALL return the original bytes (`P-MT-2`).
3. FOR ALL generated field values, THE Mt101_Writer SHALL emit only lines of at most 35 characters in the Swift_X_Set, or refuse the write with a Finding (`P-MT-3`).
4. THE test suite SHALL run each of `P-MT-1`, `P-MT-2` and `P-MT-3` as one fast-check test with at least 500 runs.
5. THE test suite SHALL generate messages with whitespace runs, tabs, non-breaking spaces, NFC and NFD forms, Unicode letters from the countries in scope, and value lengths of 34, 35 and 36 characters.
6. THE Kiro_Usage_Log SHALL record, for each of the three properties, one deliberately wrong implementation with its counterexample and seed.

### Requirement 8: Accept MT101 through the upload route

**User Story:** As an AP clerk, I want to upload an MT101 file like any other payment file, so that its addresses reach the review queue.

#### Acceptance Criteria

1. WHEN a valid MT101 file is uploaded, THE Upload_Service SHALL create a batch of kind `payment_file` with format `mt101`, encoding `utf-8` and the detected EOL, and enqueue the Mt101_Parse_Job in the upload transaction.
2. THE Parse_Worker SHALL hold an MT101 entry beside the CSV entry, with the same limits as the CSV entry.
3. WHEN the Mt101_Parse_Job runs, THE Mt101_Parse_Job SHALL store the Mt_Records in `records` and then fan out the country structuring jobs as the CSV parse job does.
4. WHEN a `.txt` file is uploaded with no `kind` field and its content is MT101, THE Upload_Service SHALL accept it as MT101.
5. IF the Mt101_Reader returns a Finding, THEN THE Upload_Service SHALL return a Problem_Response with status 422, write the batch as `failed(reason)` and enqueue no parse job.
6. THE Upload_Service SHALL count Mt_Records against the 20,000-row limit (`rows.limit`) and the daily row quota.
7. WHEN the Mt101_Parse_Job runs again for the same batch, THE Mt101_Parse_Job SHALL leave the stored records unchanged.

### Requirement 9: Provide synthetic fixtures

**User Story:** As a developer, I want fictional MT101 fixtures, so that tests never touch real parties.

#### Acceptance Criteria

1. THE Mt101_Fixtures SHALL hold several transactions and each option of fields 50a and 59a.
2. THE Mt101_Fixtures SHALL include a file with CRLF EOL.
3. THE Mt101_Fixtures SHALL include a 4 x 35 address with "C/O" and a PO box.
4. THE Mt101_Fixtures SHALL name only fictional parties.
5. WHEN the Mt101_Reader reads each fixture, THE Mt101_Reader SHALL return the expected Mt_Records (tag, option, account, name, lines and byte range) and none for 50C, 50G, 50L and 59A.

### Requirement 10: Traceability and module boundary

**User Story:** As a reviewer, I want the spec and its log in the repo, so that the ticket's work can be audited.

#### Acceptance Criteria

1. THE Kiro spec SHALL exist at `.kiro/specs/ingest-mt101/` with the properties `P-MT-1`, `P-MT-2` and `P-MT-3` named.
2. THE Kiro_Usage_Log SHALL hold an entry for the spec.
3. THE Formats_Package SHALL import no DB, framework or Node I/O module in `packages/formats/src/mt101/`.
4. WHEN a byte range is addressed, THE Mt101_Reader SHALL scan the structure byte-wise so that offsets are offsets into the original bytes.
