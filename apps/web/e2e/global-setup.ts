// Playwright global setup (M1-07). Locally (no E2E_BASE_URL) it seeds the synthetic e2e owner in the
// local Postgres: a user with a password and an owner membership in a workspace named "e2e". Against
// production (E2E_BASE_URL set) it seeds nothing: the owner created that account by invite (P-27),
// and E2E_USER_EMAIL / E2E_USER_PASSWORD come from the environment. No value is ever printed.
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import {
  createDb,
  createPool,
  forWorkspace,
  identityRepository,
  systemRepository,
  withTx,
} from "@4x35/db";
import { hash } from "@node-rs/argon2";

/** Synthetic local defaults; production always supplies its own. */
export const LOCAL_E2E_EMAIL = "e2e-owner@example.test";
export const LOCAL_E2E_PASSWORD = "synthetic e2e owner passphrase 42";
export const E2E_WORKSPACE = "e2e";

export default async function globalSetup(): Promise<void> {
  if (process.env.E2E_BASE_URL) {
    if (!process.env.E2E_USER_EMAIL || !process.env.E2E_USER_PASSWORD) {
      throw new Error("E2E_BASE_URL is set: E2E_USER_EMAIL and E2E_USER_PASSWORD are required");
    }
    return;
  }
  const email = process.env.E2E_USER_EMAIL ?? LOCAL_E2E_EMAIL;
  const password = process.env.E2E_USER_PASSWORD ?? LOCAL_E2E_PASSWORD;
  process.env.E2E_USER_EMAIL = email;
  process.env.E2E_USER_PASSWORD = password;
  const offset = Number(process.env.PORT_OFFSET ?? 0);
  const url =
    process.env.E2E_DATABASE_URL ??
    `postgres://postgres:postgres@127.0.0.1:${5432 + offset}/postgres`;
  const pool = createPool({ connectionString: url });
  try {
    const db = createDb(pool);
    // argon2id with the server's parameters (apps/server/src/identity/passwords.ts).
    const passwordHash = await hash(password.normalize("NFC"), {
      algorithm: 2,
      memoryCost: 19456,
      timeCost: 2,
      parallelism: 1,
    });
    await withTx(db, async (tx) => {
      const identity = identityRepository(tx);
      const user = await identity.ensureUser(email);
      await identity.setPasswordHash(user.id, passwordHash);
      const mine = await identity.membershipsOf(user.id);
      if (!mine.some((m) => m.workspaceName === E2E_WORKSPACE && m.role === "owner")) {
        const ws = await identity.createWorkspace(E2E_WORKSPACE);
        await forWorkspace({ workspaceId: ws.id }, tx).memberships.add(user.id, "owner");
      }
      // Local only: start each run with empty rate-limit buckets (M1-08), so back-to-back runs
      // against the same local Postgres do not add up against the per-IP hourly login limit.
      await systemRepository(tx).rateLimits.prune(new Date(Date.now() + 24 * 60 * 60 * 1000));
    });
    // Local only: a clean stack (`make reset`) has no reference datasets, so the dataset stage
    // could cite nothing (record-detail AC 2). Load the committed extracts (`make seed-datasets
    // SEED_ARGS=--from-fixtures`) when no dataset version is loaded at all; a database that holds
    // a full load (or any version) is left as it is.
    const loaded = await pool.query<{ n: number }>(
      "select count(*)::int as n from dataset_versions",
    );
    if ((loaded.rows[0]?.n ?? 0) === 0) {
      execFileSync(
        process.execPath,
        [
          join(import.meta.dirname, "..", "..", "..", "packages/db/seed/datasets/cli.ts"),
          "--from-fixtures",
        ],
        { env: { ...process.env, DATABASE_URL: url }, stdio: ["ignore", "ignore", "inherit"] },
      );
    }
  } finally {
    await pool.end();
  }
}
