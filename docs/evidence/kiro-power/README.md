# Kiro power: installed and run in Kiro (M3-03, AC 5)

The `4x35` power (`integrations/kiro-power/`) was installed into Kiro and its `check-payment-file` skill was run
once on a synthetic payment file. The date was 2026-12-01 and the Kiro version was kiro-cli 3.8.0.

> **Stale since 2026-12-02.** This run used the 1.0.0 packs. BL-01 7301083196 bumped the CBPR+ family to 1.1.0,
> which drops `unstructured-max-three-lines`, and `list_packs` now offers only the latest version of each pack.
> A run today would answer "checked against cbpr-plus-generic@1.1.0" and would not find that rule. The transcript
> below is a record of the 1.0.0 run until it is recorded again (logged on BL-01 for the M3 owner).

| File | What it is |
|---|---|
| [`transcript.txt`](transcript.txt) | The install command, `installed.json`, the CLI output of the chat turn, and every tool call and result from Kiro's session log (results cut to 400 characters) |
| [`kiro-cli-run.png`](kiro-cli-run.png) | The CLI part of `transcript.txt`, rendered as an image with Playwright. It is a render of the captured terminal output. This machine has no terminal emulator to screen-capture |

## What ran

1. `kiro-cli powers install integrations/kiro-power` printed `Installed power "4x35"`. Kiro copied the directory to
   `~/.kiro/powers/installed/4x35/`.
2. One headless chat turn ran in a scratch workspace that held a copy of `data/demo/payroll.pain.001.001.09.xml`.
   That file is synthetic and comes from the M2-24 demo set. The command was
   `kiro-cli chat --no-interactive --agent-engine v3 --trust-workspace --trust-tools='kiro_powers,@4x35*,read,glob'`.
   Kiro then did the following:
   - It loaded the `check-payment-file` skill through Kiro Powers.
   - It loaded the power's MCP tools (`plugin::4x35::tool::4x35::…`).
   - It called `list_packs`, then `preflight_pain001` with the file's absolute path, as the skill says.
   - It called `explain_rule` for the two rule ids it found, `charset` and `unstructured-max-three-lines`.
   - It answered with "checked against cbpr-plus-generic@1.0.0" first.
3. Kiro tried to run three shell commands and all three were refused. Only Kiro Powers, the power's own tools and
   read-only file tools were trusted. The power needs no shell.
4. Cost: 0.83 credits, from the session's `usage_summary`. Kiro's `/usage` pool went from 353.53 to 354.37.

The tool output for 495 transactions is 217,948 characters, which is over Kiro's 30,000-character preview. Kiro read
the summary and the first transactions, and it said so in its answer. This is logged on BL-01.

## Measured while building the power (kiro-cli 3.8.0)

- A power's stdio server starts with the installed power directory as its working directory. So a relative `args`
  path resolves inside the power, and so does a relative `path` given to a tool. A throwaway probe power reported
  `cwd=~/.kiro/powers/installed/<name>`.
- Kiro starts a power's MCP server only when `mcp.json` has
  `"$schema": "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json"`. The same power without that key listed its
  skills, but no tools, and a wrapper script logged that the server was never spawned.
- Headless power use needs the v3 engine. With `--trust-tools` and no `--agent-engine v3`, kiro-cli picks v2, and the
  power is never offered.

## Owner step (not done here)

Kiro IDE screenshot of the power in the Powers panel. This is an IDE-only step (P-10). The steps:

1. Open Kiro IDE.
2. Go to Powers → **Add Custom Power** → **Import power from a repository URL**, and use
   `https://github.com/swapnaliss/4x35/tree/main/integrations/kiro-power`. Before the repository is public, use
   **From local path** with `integrations/kiro-power` instead.
3. Run `check-payment-file` on `data/demo/payroll.pain.001.001.09.xml`.
4. Save the screenshot as `docs/evidence/kiro-power/kiro-ide-power.png`.
