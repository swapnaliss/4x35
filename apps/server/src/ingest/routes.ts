// Ingest routes (M1-07): upload a CSV into a new batch, and list the workspace's batches.
//   POST /api/v1/workspaces/{id}/batches   reviewer   multipart `file` (+ optional `form`)
//   GET  /api/v1/workspaces/{id}/batches   reviewer
// M1-08 hardening, in order: the per-user upload limit (10/min), a streaming body limit (413 before
// the body is fully read), the byte guard (`@4x35/core` `guardUpload`: size, format sniffed from
// content and matched to the declared kind, XML DTD/entity, ZIP directory checks), the daily row
// quota, then the upload (CSV check in the parse worker; the transaction writes the audit event).
// M2-03: a pain.001 file (sniffed by the guard) becomes a `payment_file` batch read by `readPain001`.
// M2-04: an MT101 file becomes a `payment_file` batch read by `readMt101`; a `.txt` file with no
// `kind` whose content is MT101 is read as MT101.
// M2-02: an XLSX workbook becomes a `master_list` batch read by `parseXlsx` (its default sheet). The
// other spreadsheet formats (.xls, .xlsb, .xlsm, .ods) are refused after the guard's ZIP checks with
// 415 and a problem `type` of their own; no batch is written.
import {
  type GuardCode,
  guardUpload,
  kindFromFileName,
  ROWS_LIMIT_REASON,
  sniffKind,
  TARGET_FORMS,
  type TargetForm,
  UPLOAD_KINDS,
  type UploadKind,
} from "@4x35/core";
import { type Database, forWorkspace } from "@4x35/db";
import { classifyWorkbook, type WorkbookFormat } from "@4x35/formats";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { bodyLimit } from "hono/body-limit";
import type { AppEnv } from "../app.js";
import { BatchSchema, batchJson, batchRowJson } from "../batches/schema.js";
import { API_PREFIX, ProblemSchema, problems } from "../identity/routes.js";
import { problem, problemBody } from "../middleware/problem.js";
import { QUOTA_REACHED, rowQuota, secondsToUtcMidnight } from "../security/quota.js";
import { type Clock, uploadRateLimit } from "../security/rate-limit.js";
import { callerOf } from "../workspaces/caller.js";
import { detailOf, MAX_UPLOAD_BYTES } from "./csv.js";
import { PAIN001_DETAILS } from "./pain001.js";
import { ingestUpload, UPLOAD_MAPPINGS, type UploadMapping } from "./upload.js";
import { XLSX_DETAILS } from "./xlsx.js";

/** Fixed problem `detail` per MT101 reason (M2-04): never request content. */
const MT101_DETAILS: Readonly<Record<string, string>> = {
  "mt101.decode_error":
    "The file is not valid text. An MT101 file holds SWIFT X characters only; check the export.",
  "mt101.malformed":
    "The file is not a complete MT101 message: each message needs a text block {4: ... -}.",
  [ROWS_LIMIT_REASON]:
    "The file has more than 20,000 parties with an address. Split it and upload each part.",
};

/** The fixed `detail` of a rejected upload: the format's own sentence, else the shared one. */
const FORMAT_DETAILS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  pain001: PAIN001_DETAILS,
  mt101: MT101_DETAILS,
  xlsx: XLSX_DETAILS,
};
const detailFor = (format: "csv" | "pain001" | "mt101" | "xlsx", reason: string): string =>
  FORMAT_DETAILS[format]?.[reason] ?? detailOf(reason);

const Params = z.object({ id: z.uuid() });

/** RFC 9457 problem with the failed batch's id and reason code (M2-01). */
const RejectedProblem = z.object({
  type: z.literal("about:blank"),
  title: z.string(),
  status: z.literal(422),
  detail: z.string(),
  batchId: z.uuid(),
  reason: z.string(),
});

const upload = createRoute({
  method: "post",
  path: `${API_PREFIX}/workspaces/{id}/batches`,
  operationId: "uploadBatch",
  summary:
    "Upload a CSV (≤ 10 MB, ≤ 20,000 data rows; UTF-8, UTF-16 with BOM, Windows-1252, ISO-8859-1 or Shift_JIS) or an .xlsx workbook (its first sheet with a header row; .xls, .xlsb, .xlsm and .ods answer 415 with a problem type each) as a master-list batch, or a UTF-8 pain.001.001.03/.09/.12 file or an MT101 file (fields 50a/59a, ≤ 20,000 parties) as a payment-file batch, checked against core-minimal@0.1.0",
  request: {
    params: Params,
    body: {
      required: true,
      content: {
        "multipart/form-data": {
          schema: z.object({
            file: z.any().openapi({ type: "string", format: "binary" }),
            form: z.enum(TARGET_FORMS).optional(),
            kind: z.enum(UPLOAD_KINDS).optional(),
            mapping: z.enum(UPLOAD_MAPPINGS).optional().openapi({
              description:
                "`review`: a CSV or XLSX batch waits in `uploaded` for `PUT …/mapping` (columns, pack, form). `auto` (default): parsed now with the header names name, address1..4, country",
            }),
          }),
        },
      },
    },
  },
  responses: {
    201: {
      description: "New batch; the parse job is queued",
      content: { "application/json": { schema: z.object({ batch: BatchSchema }) } },
    },
    200: {
      description: "The same file, pack and form was uploaded before: the existing batch",
      content: {
        "application/json": {
          schema: z.object({ batch: BatchSchema, duplicate: z.literal(true) }),
        },
      },
    },
    ...problems(400, 401, 403, 404, 413, 415, 429, 503),
    422: {
      description:
        "The CSV, XLSX, pain.001 or MT101 check rejected the file (an unreadable workbook `xlsx.unreadable`, no sheet with a header row `xlsx.no_header`, decode error, ambiguous format, NUL, a non-UTF-8 XML declaration, XML not well-formed, another pain.001 version, no party with a PstlAdr, an MT101 file without a complete text block `mt101.malformed`, more than 20,000 data rows or parties `rows.limit`, the daily row quota, a parse timeout or crash): the batch was written and is `failed`. Or the upload guard refused an XML or ZIP file before any batch was written (no `batchId`)",
      content: {
        "application/problem+json": { schema: z.union([RejectedProblem, ProblemSchema]) },
      },
    },
  },
});

const list = createRoute({
  method: "get",
  path: `${API_PREFIX}/workspaces/{id}/batches`,
  operationId: "listBatches",
  summary: "The workspace's batches, newest first",
  request: { params: Params },
  responses: {
    200: {
      description: "Batches",
      content: { "application/json": { schema: z.object({ batches: z.array(BatchSchema) }) } },
    },
    ...problems(401, 403, 404),
  },
});

export const TOO_LARGE = "The file is larger than 10 MB.";

/**
 * Spreadsheet formats other than `.xlsx` (M2-02 AC 5): 415 with a problem `type` per format, so a
 * client can tell them apart without parsing `detail`. The guard's ZIP checks have passed first.
 */
export const REFUSED_WORKBOOKS: Readonly<
  Record<Exclude<WorkbookFormat, "xlsx">, { type: string; detail: string }>
> = {
  xls: {
    type: "urn:4x35:problem:upload.xls_not_supported",
    detail:
      "Excel 97-2003 workbooks (.xls) are not accepted. Save the file as .xlsx (Excel Workbook) and upload it again.",
  },
  xlsb: {
    type: "urn:4x35:problem:upload.xlsb_not_supported",
    detail:
      "Excel binary workbooks (.xlsb) are not accepted. Save the file as .xlsx (Excel Workbook) and upload it again.",
  },
  xlsm: {
    type: "urn:4x35:problem:upload.xlsm_not_supported",
    detail:
      "Macro-enabled workbooks (.xlsm) are not accepted. Save the file as .xlsx (Excel Workbook) and upload it again.",
  },
  ods: {
    type: "urn:4x35:problem:upload.ods_not_supported",
    detail:
      "OpenDocument spreadsheets (.ods) are not accepted. Save the file as .xlsx (Excel Workbook) and upload it again.",
  },
};

/**
 * The refused spreadsheet format of an upload, if it is one: an OLE2 file the guard could not sniff,
 * a ZIP that failed only the guard's last check (not an XLSX), or a ZIP that passed it (an .xlsm).
 */
function refusedWorkbook(
  bytes: Uint8Array,
  guard: ReturnType<typeof guardUpload>,
): Exclude<WorkbookFormat, "xlsx"> | undefined {
  const candidate = guard.ok
    ? guard.kind === "xlsx"
    : guard.code === "zip.not_xlsx" || guard.code === "upload.unknown_format";
  if (!candidate) return undefined;
  const format = classifyWorkbook(bytes);
  return format === undefined || format === "xlsx" ? undefined : format;
}

/** Multipart framing around the file: the body limit is the file limit plus this. */
export const MULTIPART_OVERHEAD = 64 * 1024;

/** Each guard refusal's status and fixed detail (never the file's content). */
export const GUARD_ANSWERS: Readonly<
  Record<GuardCode, { status: 400 | 413 | 415 | 422; detail: string }>
> = {
  "upload.empty": { status: 400, detail: "The file is empty." },
  "upload.too_large": { status: 413, detail: TOO_LARGE },
  "upload.unknown_format": {
    status: 415,
    detail: "The file is not a CSV, XLSX, pain.001 or MT101 file.",
  },
  "upload.kind_mismatch": {
    status: 415,
    detail: "The file's content does not match its type. Check the file and its name.",
  },
  "xml.doctype": { status: 422, detail: "XML files with a DOCTYPE are not accepted." },
  "xml.entity": { status: 422, detail: "XML files that declare entities are not accepted." },
  "zip.malformed": { status: 422, detail: "The workbook's ZIP container cannot be read." },
  "zip.too_many_entries": { status: 422, detail: "The workbook has too many parts." },
  "zip.too_large_uncompressed": {
    status: 422,
    detail: "The workbook expands to more than 100 MB.",
  },
  "zip.ratio": { status: 422, detail: "The workbook is compressed more than 100:1." },
  "zip.unsafe_path": { status: 422, detail: "The workbook has a part outside its folder." },
  "zip.not_xlsx": { status: 422, detail: "The ZIP file is not an XLSX workbook." },
};

/**
 * The declared kind: the `kind` field, else the file name's extension, else CSV. A `.txt` name says
 * only "text": with no `kind` field, a `.txt` file whose content is MT101 is declared MT101 (M2-04;
 * MT101 exports are commonly `.txt`). Every other mismatch is still the guard's `kind_mismatch`.
 */
export function declaredKind(
  field: unknown,
  fileName: string,
  bytes?: Uint8Array,
): UploadKind | undefined {
  if (field !== undefined) {
    return UPLOAD_KINDS.includes(field as UploadKind) ? (field as UploadKind) : undefined;
  }
  if (bytes !== undefined && /\.txt$/i.test(fileName) && sniffKind(bytes) === "mt101") {
    return "mt101";
  }
  return kindFromFileName(fileName) ?? "csv";
}

export function registerIngestRoutes(
  app: OpenAPIHono<AppEnv>,
  deps: { db: Database; rateLimitClock?: Clock },
): void {
  const { db } = deps;

  app.openapi(
    {
      ...upload,
      // Before any byte of the body is read: the per-user limit, then the streaming size limit.
      middleware: [
        uploadRateLimit(db, deps.rateLimitClock),
        bodyLimit({
          maxSize: MAX_UPLOAD_BYTES + MULTIPART_OVERHEAD,
          onError: (c) => problem(c, 413, TOO_LARGE),
        }),
      ] as const,
    },
    async (c) => {
      const { workspaceId, userId, actor } = callerOf(c);
      const contentType = c.req.header("content-type") ?? "";
      if (!contentType.startsWith("multipart/form-data")) {
        return problem(c, 415, "Send the file as multipart/form-data in the field `file`.");
      }
      const body = await c.req.parseBody();
      const file = body.file;
      if (!(file instanceof File)) return problem(c, 400, "Attach the CSV in the field `file`.");
      if (file.size > MAX_UPLOAD_BYTES) return problem(c, 413, TOO_LARGE);
      const formField = body.form;
      if (formField !== undefined && !TARGET_FORMS.includes(formField as TargetForm)) {
        return problem(c, 400, "`form` is structured or hybrid.");
      }
      const mappingField = body.mapping;
      if (mappingField !== undefined && !UPLOAD_MAPPINGS.includes(mappingField as UploadMapping)) {
        return problem(c, 400, "`mapping` is auto or review.");
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      const kind = declaredKind(body.kind, file.name, bytes);
      if (kind === undefined) return problem(c, 400, "`kind` is csv, xlsx, pain001 or mt101.");
      const guard = guardUpload(bytes, kind);
      const refused = refusedWorkbook(bytes, guard);
      if (refused !== undefined) {
        const answer = REFUSED_WORKBOOKS[refused];
        return problem(c, 415, answer.detail, {}, answer.type);
      }
      if (!guard.ok) {
        const answer = GUARD_ANSWERS[guard.code];
        return problem(c, answer.status, answer.detail);
      }
      const now = new Date();
      const quota = await rowQuota(db, workspaceId, now);
      if (quota.used >= quota.limit) {
        return problem(c, 429, QUOTA_REACHED, {
          "retry-after": String(secondsToUtcMidnight(now)),
        });
      }
      const form = (formField as TargetForm | undefined) ?? "hybrid";
      // The name is stored as sent (never shortened); one Postgres text cannot hold, or a name
      // longer than any file system allows, is refused rather than altered.
      const fileName = file.name === "" ? null : file.name;
      if (
        fileName !== null &&
        (fileName.length > 1024 || !fileName.isWellFormed() || fileName.includes("\u0000"))
      ) {
        return problem(
          c,
          400,
          "The file name cannot be stored. Rename the file and upload it again.",
        );
      }
      const r = await ingestUpload(db, {
        workspaceId,
        userId,
        actor,
        bytes,
        form,
        fileName,
        format: guard.kind,
        mapping: (mappingField as UploadMapping | undefined) ?? "auto",
      });
      if (r.rejected !== undefined) {
        const body = {
          type: "about:blank" as const,
          title: problemBody(422).title,
          status: 422 as const,
          detail: detailFor(guard.kind, r.rejected),
          batchId: r.batch.id,
          reason: r.rejected,
        };
        return c.json(body, 422, { "content-type": "application/problem+json" });
      }
      const count = r.created
        ? 0
        : (await forWorkspace({ workspaceId }, db).records.countByStatus(r.batch.id)).reduce(
            (n, s) => n + s.n,
            0,
          );
      const batch = batchRowJson(r.batch, count);
      return r.created ? c.json({ batch }, 201) : c.json({ batch, duplicate: true as const }, 200);
    },
    // A multipart body that fails the schema is the generic 400 (defaultHook).
  );

  app.openapi(list, async (c) => {
    const { workspaceId } = callerOf(c);
    const rows = await forWorkspace({ workspaceId }, db).batches.listSummaries();
    return c.json({ batches: rows.map(batchJson) }, 200);
  });
}
