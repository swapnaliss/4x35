// Judge sandbox provisioning (M3-09, ADR 0013, `.kiro/specs/judge-sandboxes/`): run by the operator
// through `npm run sandbox:provision -- --count <n>` (CLI `apps/server/scripts/sandbox.ts`).
//
// Ensures `count` judge sandboxes exist (`Judge sandbox 01` …): each a workspace with
// `is_sandbox = true` and the LLM step off, and one judge user with a generated password
// (`PASSWORD_BYTES` random bytes, base64url: 32 characters) who is the owner of that workspace only.
// It also ensures the `synthetic-check` sandbox, whose owner is a user without a password (nobody
// signs in to it). Every new sandbox is seeded at once (`resetSandbox`), so its parse jobs run as
// soon as a worker is up. Existing sandboxes are left as they are and get no new password.
//
// Passwords are returned to the caller only, which writes them to the gitignored
// `.sandbox-credentials.md`; they are never logged, printed or stored other than as argon2id hashes.
import { randomBytes } from "node:crypto";
import {
  type Database,
  forWorkspace,
  identityRepository,
  sandboxDirectory,
  withTx,
} from "@4x35/db";
import { hashPassword } from "../identity/passwords.js";
import { resetSandbox, SYNTHETIC_CHECK_NAME } from "./reset.js";
import { type PreparedSeedFile, prepareSeed } from "./seed.js";

/** 24 random bytes → 32 base64url characters (≥ 20, ticket scope 2). */
export const PASSWORD_BYTES = 24;
/** Synthetic, non-deliverable addresses (`.example` is reserved, RFC 2606). */
export const JUDGE_DOMAIN = "sandbox.4x35.example";
export const MAX_SANDBOXES = 50;

export const judgeName = (n: number) => `Judge sandbox ${String(n).padStart(2, "0")}`;
export const judgeEmail = (n: number) => `judge-${String(n).padStart(2, "0")}@${JUDGE_DOMAIN}`;
export const SYNTHETIC_CHECK_EMAIL = `synthetic-check@${JUDGE_DOMAIN}`;

export function generatePassword(): string {
  return randomBytes(PASSWORD_BYTES).toString("base64url");
}

export interface JudgeCredential {
  readonly workspaceId: string;
  readonly workspace: string;
  readonly email: string;
  readonly password: string;
}

export interface ProvisionResult {
  /** The sandboxes this run created, with their one-time credentials. */
  readonly created: readonly JudgeCredential[];
  /** Judge sandboxes that already existed (left untouched). */
  readonly existing: number;
  readonly syntheticCheck: { readonly workspaceId: string; readonly created: boolean };
}

async function ensureSandbox(
  db: Database,
  name: string,
  email: string,
  passwordHash: string | null,
  prepared: readonly PreparedSeedFile[],
): Promise<string> {
  return withTx(db, async (tx) => {
    const ws = await sandboxDirectory(tx).create(name);
    const identity = identityRepository(tx);
    const user = await identity.ensureUser(email);
    if (passwordHash !== null) await identity.setPasswordHash(user.id, passwordHash);
    await forWorkspace({ workspaceId: ws.id }, tx).memberships.add(user.id, "owner");
    const seeded = await resetSandbox(tx, ws.id, prepared);
    if (!seeded.reset) throw new Error(`sandbox: seed refused (${seeded.reason})`);
    return ws.id;
  });
}

/**
 * Ensures `count` judge sandboxes and the synthetic-check sandbox. Needs a started pg-boss (the
 * seed enqueues its parse jobs in each sandbox's transaction).
 */
export async function provisionSandboxes(
  db: Database,
  count: number,
  prepared?: readonly PreparedSeedFile[],
): Promise<ProvisionResult> {
  if (!Number.isInteger(count) || count < 0 || count > MAX_SANDBOXES) {
    throw new RangeError(`sandbox: --count must be an integer from 0 to ${MAX_SANDBOXES}`);
  }
  const seed = prepared ?? (await prepareSeed());
  const existingNames = new Set((await sandboxDirectory(db).list()).map((s) => s.name));
  const created: JudgeCredential[] = [];
  let existing = 0;
  for (let n = 1; n <= count; n++) {
    const name = judgeName(n);
    if (existingNames.has(name)) {
      existing++;
      continue;
    }
    const email = judgeEmail(n);
    const password = generatePassword();
    const workspaceId = await ensureSandbox(db, name, email, await hashPassword(password), seed);
    created.push({ workspaceId, workspace: name, email, password });
  }
  const check = (await sandboxDirectory(db).list()).find((s) => s.name === SYNTHETIC_CHECK_NAME);
  const syntheticCheck = check
    ? { workspaceId: check.id, created: false }
    : {
        workspaceId: await ensureSandbox(
          db,
          SYNTHETIC_CHECK_NAME,
          SYNTHETIC_CHECK_EMAIL,
          null,
          seed,
        ),
        created: true,
      };
  return { created, existing, syntheticCheck };
}

/** The `.sandbox-credentials.md` body for the owner (Devpost's private field). */
export function credentialsMarkdown(result: ProvisionResult, appUrl: string, at: Date): string {
  const rows = result.created.map((c) => `| ${c.workspace} | ${c.email} | \`${c.password}\` |`);
  return [
    "# Judge sandbox credentials (M3-09) — local only, gitignored, never commit",
    "",
    `Provisioned ${at.toISOString()} on ${appUrl}. Sandboxes reset nightly at 03:00 UTC to the`,
    "synthetic demo set; sessions survive a reset. Paste one row per judge into Devpost's private field.",
    "",
    "| Workspace | Email | Password |",
    "|---|---|---|",
    ...rows,
    "",
  ].join("\n");
}
