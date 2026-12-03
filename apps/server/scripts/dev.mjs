// `npm run dev -w apps/server` (BL-01 7301172970): builds, then runs the server against the local
// stack (`make up PORT_OFFSET=<n>`) with local defaults. Anything already set in the environment
// wins. SESSION_SECRET / CSRF_SECRET default to throwaway random keys for this process only, so
// sessions do not survive a restart. No value is printed.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { join } from "node:path";

const offset = Number(process.env.PORT_OFFSET ?? 0);
const port = String(8080 + offset);
const env = {
  NODE_ENV: "development",
  MODE: "all",
  PORT: port,
  DATABASE_URL: `postgres://postgres:postgres@127.0.0.1:${5432 + offset}/postgres`,
  APP_BASE_URL: `http://127.0.0.1:${port}`,
  SESSION_SECRET: randomBytes(32).toString("hex"),
  CSRF_SECRET: randomBytes(32).toString("hex"),
  ...process.env,
};
const child = spawn(process.execPath, [join(import.meta.dirname, "..", "dist", "main.js")], {
  env,
  stdio: "inherit",
});
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
child.on("exit", (code) => process.exit(code ?? 0));
