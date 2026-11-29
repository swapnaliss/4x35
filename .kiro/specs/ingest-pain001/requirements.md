`ingest-pain001` extends the parent `ingest` spec for the pain.001 format. `ingest` stays the parent spec for upload, dedup and the parse job. `ingest-pain001` owns the codec.

# Requirements Document

## Introduction

Ticket M2-03 (ADR 0010, ADR 0001), pillar P1 "ingest anything, round-trip its layout" and pillar P5 "pre-flight and export". The core journey ends with the corrected payment file (steps 6 to 8). The corrected pain.001 file must differ from the uploaded file only where addresses change. This spec adds a pain.001 codec to `packages/formats`: a position-reporting SAX reader that finds each `PstlAdr` byte range, a writer that splices new address XML into those ranges only, detection of a digital signature, and XSD validation without network access. The message versions are pain.001.001.03 and pain.001.001.09 (read and write) and pain.001.001.12 (read only).

The `ingest` spec keeps the upload route, dedup and the parse job. This spec changes only what those steps call for pain.001: format sniffing, parsing and the records created.

Out of scope: pre-flight and the choice of which edits to make (M2-21), linking (M2-20), the export endpoint (M2-22), re-signing a signed file, and writing pain.001.001.12 files.

## Glossary

- **Formats_Package**: the workspace `packages/formats`, pure (no database access), shared by the server and the MCP server (ADR 0001).
- **Pain001_Reader**: `readPain001(bytes)` in `packages/formats/src/pain001/read.ts`.
- **Pain001_Splicer**: `splice(original, edits)` in `packages/formats/src/pain001/splice.ts`.
- **Address_Renderer**: `renderPostalAddress(fields, version, {prefix, indent, eol})` in `packages/formats/src/pain001/`.
- **Address_Order_Table**: `packages/formats/src/pain001/postal-address-order.ts`, the XSD sequence order of the `PstlAdr` children for each Supported_Version.
- **Signature_Detector**: `detectSignature(bytes)` in `packages/formats/src/pain001/`.
- **MsgId_Replacer**: `replaceMsgId(bytes, newMsgId)` in `packages/formats/src/pain001/`.
- **Xsd_Validator**: `validateXsd(bytes, version)` in `packages/formats/src/pain001/`, built on `xmllint-wasm`.
- **Xsd_Cache**: the pain.001 XSD files fetched at build time (M0-04).
- **Supported_Version**: one of the message versions pain.001.001.03, pain.001.001.09 and pain.001.001.12, identified by the namespace of the root `Document` element.
- **Writable_Version**: pain.001.001.03 or pain.001.001.09.
- **Party**: an element Dbtr, Cdtr, UltmtDbtr, UltmtCdtr or InitgPty, or the `FinInstnId` of an agent, that contains a `PstlAdr`.
- **Party_Role**: the role of a Party in the message, such as debtor, creditor, ultimate debtor, ultimate creditor, initiating party or agent.
- **Postal_Address_Range**: the byte range of one `PstlAdr` element in the original bytes, from the `<` of its start tag to the `>` of its end tag.
- **Xml_Location**: the record location `{xpath, byteStart, byteEnd, pmtInfIndex, txIndex, partyRole}`.
- **Payment_Context**: the service level, the currencies, the debtor country and the creditor country of the payment that a Party belongs to.
- **Edit**: `{byteStart, byteEnd, xml}`, a replacement of one byte range by new XML.
- **Splice_Set**: a list of Edits.
- **Sax_Parser**: the position-reporting SAX package chosen by this ticket.
- **Finding**: a coded, machine-readable report of a condition in a file or a value. A Finding code starts with `ingest.pain001.`.
- **Upload_Service**: the upload route code in `apps/server/src/ingest/`, owned by the `ingest` spec.
- **Upload_Route**: `POST /api/v1/workspaces/{id}/batches`, owned by the `ingest` spec.
- **Problem_Response**: an RFC 9457 `application/problem+json` response.
- **Pain001_Fixture_Set**: the synthetic files in `fixtures/ingest/pain001/`.
- **Kiro_Usage_Log**: `docs/kiro-usage.md`.

## Requirements

### Requirement 1: Spec record and parser decision

**User Story:** As a reviewer, I want the spec, the named properties and the parser choice recorded, so that the Kiro usage and the decision are traceable.

#### Acceptance Criteria

1. THE spec's `design.md` SHALL name the properties `P-XML-1`, `P-XML-2`, `P-XML-3` and `P-XML-4`.
2. THE spec's `design.md` SHALL record the comparison of the candidate SAX parsers and the choice.
3. THE Kiro_Usage_Log SHALL contain an entry for the `ingest-pain001` spec with the date, the ticket M2-03, the surface, what ran, the Kiro version and the credits used.
4. THE spec's `design.md` SHALL record, for each of `P-XML-1`, `P-XML-2`, `P-XML-3` and `P-XML-4`, the planted bug the property caught and its seed.

### Requirement 2: Choose the SAX parser and add dependencies

**User Story:** As a maintainer, I want a SAX parser whose positions map exactly to bytes, so that the splice ranges are exact.

#### Acceptance Criteria

1. THE Sax_Parser SHALL report positions that map exactly to byte offsets for UTF-8 input.
2. WHERE the Sax_Parser reports character offsets, THE Formats_Package SHALL convert them to byte offsets with an exact conversion that has its own tests.
3. THE Sax_Parser SHALL be maintained, carry an OSI-approved licence and contain no native code.
4. WHEN this ticket adds the Sax_Parser, THE package manifest SHALL pin a version that was verified on the npm registry in this ticket.
5. IF M0-04 did not add `xmllint-wasm`, THEN THE package manifest SHALL pin `xmllint-wasm` at 5.3.0.

### Requirement 3: Detect the message version

**User Story:** As an AP clerk, I want the message version recognised, so that the right address rules apply.

#### Acceptance Criteria

1. WHEN the Pain001_Reader receives the bytes of a file, THE Pain001_Reader SHALL detect the Supported_Version from the namespace of the root element.
2. IF the namespace names a version other than a Supported_Version, THEN THE Pain001_Reader SHALL reject the file with a Finding.

### Requirement 4: Reject unsupported encodings

**User Story:** As an AP clerk, I want a clear finding for a file that is not UTF-8, so that I know why it was not read.

#### Acceptance Criteria

1. IF the file declares an encoding other than UTF-8, THEN THE Pain001_Reader SHALL reject the file with a Finding.

### Requirement 5: Read parties into records

**User Story:** As an AP clerk, I want each party address in the payment file turned into a record with its location and payment context, so that packs and linking can use it.

#### Acceptance Criteria

1. WHEN the Pain001_Reader reads a file, THE Pain001_Reader SHALL produce one record for each Party that has a `PstlAdr`, for the parties Dbtr, Cdtr, UltmtDbtr, UltmtCdtr, InitgPty and the agents' `PstlAdr` where present.
2. THE Pain001_Reader SHALL set the location of each record to an Xml_Location.
3. THE Pain001_Reader SHALL set the name of each record to the name of the Party.
4. THE Pain001_Reader SHALL set the original lines of each record to the AdrLine values followed by the structured elements already present in the `PstlAdr`.
5. THE Pain001_Reader SHALL set the account of each record to the IBAN or other account identifier of the Party.
6. THE Pain001_Reader SHALL set the Payment_Context of each record to the service level, the currencies, the debtor country and the creditor country needed by packs and linking.
7. WHEN the root element uses the default namespace or a namespace prefix, THE Pain001_Reader SHALL read the same Parties.
8. THE Pain001_Reader SHALL perform no database access.

### Requirement 6: Exact Postal_Address_Range

**User Story:** As a treasury analyst, I want each reported range to cut exactly one address element, so that the splice replaces nothing else.

#### Acceptance Criteria

1. WHEN the original bytes are sliced at the byte range of an Xml_Location, THE slice SHALL start with `<` followed by the optional prefix and `PstlAdr`.
2. WHEN the original bytes are sliced at the byte range of an Xml_Location, THE slice SHALL end with `</` followed by the optional prefix, `PstlAdr` and `>`.
3. WHEN the Pain001_Reader reads each file of the Pain001_Fixture_Set that is accepted, THE Pain001_Reader SHALL return the expected parties, roles, XPaths and byte ranges for that file.

### Requirement 7: Reject DOCTYPE and external entities

**User Story:** As a security reviewer, I want any file with a DOCTYPE rejected before parsing, so that XML external entity attacks cannot reach the parser.

#### Acceptance Criteria

1. IF the input contains `<!DOCTYPE`, THEN THE Pain001_Reader SHALL reject the input before any other parsing (`P-XML-4`).
2. WHEN the Upload_Service receives a pain.001 file that the Pain001_Reader rejects for a DOCTYPE, THE Upload_Service SHALL return a Problem_Response.
3. THE Pain001_Reader SHALL resolve no entity and SHALL attempt no network access and no file access.
4. WHEN the Upload_Service receives the DOCTYPE fixture or the XXE fixture, THE Upload_Service SHALL return a Problem_Response.
5. FOR ALL generated inputs that contain `<!DOCTYPE`, THE Pain001_Reader SHALL reject the input before any other parsing (`P-XML-4`).

### Requirement 8: Render a postal address

**User Story:** As a treasury analyst, I want a structured address rendered in the layout of the element it replaces, so that the corrected file keeps its style.

#### Acceptance Criteria

1. WHEN the Address_Renderer receives fields, a Writable_Version and the prefix, indent and EOL, THE Address_Renderer SHALL emit the elements in the XSD sequence order for that version from the Address_Order_Table.
2. THE Address_Renderer SHALL XML-escape every value.
3. THE Address_Renderer SHALL reuse the namespace prefix and the indentation of the replaced element.
4. IF a field names an element that the Writable_Version does not have, THEN THE Address_Renderer SHALL return an error that names the element.
5. IF a value is longer than the XSD length of its element, THEN THE Address_Renderer SHALL return an error that names the element and SHALL NOT truncate the value.
6. WHEN the Address_Renderer renders a pain.001.001.03 address that contains `BldgNm`, `Flr`, `PstBx`, `Room`, `TwnLctnNm` or `DstrctNm`, THE Address_Renderer SHALL return an error that names that element.
7. WHEN the Address_Renderer renders a value that is one character longer than its XSD length, THE Address_Renderer SHALL return an error and no XML.
8. THE Address_Order_Table SHALL define the XSD sequence order for each Writable_Version.

### Requirement 9: Splice edits into the original bytes

**User Story:** As a treasury analyst, I want the payment file to change only inside the replaced address ranges, so that I can trust every other byte.

#### Acceptance Criteria

1. WHEN the Pain001_Splicer receives the original bytes and a Splice_Set, THE Pain001_Splicer SHALL return the original bytes with each Edit range replaced by the Edit XML.
2. FOR ALL Splice_Sets, THE bytes of the output outside the spliced ranges SHALL be unchanged and in the original order (`P-XML-1`).
3. FOR ALL documents, splicing each `PstlAdr` range with its own original bytes SHALL return the original file (`P-XML-2`).
4. FOR ALL documents and Splice_Sets, THE Pain001_Reader SHALL find in the output of a splice the same parties and ranges as the splice reported, with the ranges shifted only by the length deltas of the Edits (`P-XML-3`).

### Requirement 10: Signature detection and MsgId replacement

**User Story:** As an AP clerk, I want to know that a signed file loses its signature when edited, and to be offered a new MsgId.

#### Acceptance Criteria

1. WHEN the Signature_Detector receives the bytes of a file, THE Signature_Detector SHALL return true if the file contains a `Signature` element in the namespace `http://www.w3.org/2000/09/xmldsig#`.
2. THE Signature_Detector SHALL derive its result from the immutable original bytes at export time and SHALL add no column to any table.
3. WHEN the Signature_Detector receives the signed fixture, THE Signature_Detector SHALL return true.
4. WHEN the MsgId_Replacer receives bytes and a new MsgId, THE MsgId_Replacer SHALL splice the text of `GrpHdr/MsgId` only.
5. WHEN the MsgId_Replacer replaces the MsgId of the signed fixture, THE MsgId_Replacer SHALL change only the bytes of the MsgId text (`P-XML-1` applied).

### Requirement 11: XSD validation

**User Story:** As a treasury analyst, I want the corrected file checked against the message XSD without any network call, so that structural errors are found before export.

#### Acceptance Criteria

1. WHEN the Xsd_Validator receives bytes and a Supported_Version, THE Xsd_Validator SHALL validate the bytes against the Xsd_Cache with `xmllint-wasm`.
2. THE Xsd_Validator SHALL make no network access.
3. WHEN a pain.001.001.03 fixture or a pain.001.001.09 fixture has every `PstlAdr` replaced by a rendered structured address, THE Xsd_Validator SHALL report that fixture as valid.
4. WHEN the Xsd_Validator receives the unchanged pain.001.001.12 fixture, THE Xsd_Validator SHALL report it as valid for pain.001.001.12.

### Requirement 12: Property tests over generated documents

**User Story:** As a maintainer, I want the splice properties proven over messy generated files, so that the byte guarantee holds beyond the fixtures.

#### Acceptance Criteria

1. THE property tests for `P-XML-1`, `P-XML-2` and `P-XML-3` SHALL run at least 500 runs each.
2. THE property tests for `P-XML-1`, `P-XML-2` and `P-XML-3` SHALL generate pain.001 documents with random party counts, namespace prefixes, whitespace, EOL and non-ASCII names, and random Splice_Sets.

### Requirement 13: Upload a pain.001 file

**User Story:** As an AP clerk, I want to upload a pain.001 file, so that its party addresses enter the review flow.

#### Acceptance Criteria

1. WHEN a pain.001.001.09 fixture is uploaded through the Upload_Route, THE Upload_Service SHALL create a batch of kind `payment_file` through the existing ingest worker thread.
2. WHEN a pain.001.001.09 fixture is uploaded through the Upload_Route, THE Parse_Job SHALL create one record for each Party that has an address and store its location and Payment_Context.

### Requirement 14: Synthetic fixtures

**User Story:** As a maintainer, I want fictional fixtures that cover the layout and attack cases, so that the codec is checked on realistic files.

#### Acceptance Criteria

1. THE Pain001_Fixture_Set SHALL contain a fixture for each of pain.001.001.03, pain.001.001.09 and pain.001.001.12.
2. THE Pain001_Fixture_Set SHALL contain fixtures with the default namespace and with a prefixed namespace (`ns2:`), with CRLF and with LF, and with tabs and with spaces.
3. THE Pain001_Fixture_Set SHALL contain a fixture with multiple `PmtInf` elements, a signed fixture, a DOCTYPE fixture, an XXE fixture and a fixture with a non-UTF-8 encoding declaration.
4. THE Pain001_Fixture_Set SHALL contain only fictional parties.

### Requirement 15: Module boundaries

**User Story:** As a maintainer, I want the codec to stay pure, so that the server and the MCP server can share it.

#### Acceptance Criteria

1. THE Formats_Package SHALL contain no database access.

## Requirements Traceability

Each acceptance criterion of ticket M2-03 maps to the requirements that carry it. The scope items of the ticket are cited where an acceptance criterion does not carry them.

| Ticket AC | Ticket text (short) | Requirements |
|---|---|---|
| AC 1 | Spec exists with P-XML-1..4 and parser comparison; usage log entry | R1 |
| AC 2 | P-XML-1..3 as fast-check tests, at least 500 runs, generated documents and splice sets | R9, R12 |
| AC 3 | P-XML-4: DOCTYPE and XXE fixtures rejected with problem+json; no entity resolved, no network or file access | R7 |
| AC 4 | Expected parties, roles, XPaths and byte ranges for every fixture; slices start with `<…PstlAdr` and end with `</…PstlAdr>` | R5, R6, R14 |
| AC 5 | .03 address with BldgNm, Flr, PstBx, Room, TwnLctnNm or DstrctNm refused naming the element; one character over refused, never truncated | R8 |
| AC 6 | .03 and .09 fixtures with rendered addresses pass `validateXsd`; unchanged .12 passes for .12 | R11 |
| AC 7 | Signed fixture detected; `replaceMsgId` changes only the MsgId text | R10 |
| AC 8 | Uploading a .09 fixture creates one Record per party with address, with location and payment context | R13 |

Scope items without an acceptance criterion of their own: Scope 2 (parser choice and dependencies) is R2; Scope 3 (version detection, encodings, record fields) is R3, R4 and R5; Scope 4 (renderer, order table) is R8; Scope 5 (signature, MsgId) is R10; Scope 6 (XSD) is R11; Scope 7 (upload route) is R13; Scope 8 (fixtures) is R14; the `packages/formats` purity of the Scope 3 reader is R15.
