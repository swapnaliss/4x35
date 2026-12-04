# Kiro power: installed and run in Kiro (M3-03, AC 5)

The `4x35` power (`integrations/kiro-power/`) was installed into Kiro and its `check-payment-file` skill was run
once on a synthetic payment file. The first run (2026-12-01, kiro-cli 3.8.0) used the 1.0.0 packs. After BL-01 7301083196
bumped the CBPR+ family to 1.1.0, the run was recorded again on 2026-12-03 with kiro-cli 3.8.1. The files below are
from that second run.

| File | What it is |
|---|---|
| [`transcript.txt`](transcript.txt) | The install command, `installed.json`, the CLI output of the chat turn, and every tool call and result from Kiro's session log (results cut to 400 characters) |
| [`kiro-ide-power.png`](kiro-ide-power.png) | Kiro IDE chat using the power's `structure_address` tool (see below) |
| [`kiro-cli-run.png`](kiro-cli-run.png) | The CLI part of `transcript.txt`, rendered as an image with Playwright. It is a render of the captured terminal output. This machine has no terminal emulator to screen-capture |

## What ran

1. `kiro-cli powers install integrations/kiro-power` printed `Updated power "4x35"`, because the power was already
   installed from the first run. Kiro copied the directory to `~/.kiro/powers/installed/4x35/`. The bundle was rebuilt
   first (`npm run build -w apps/mcp && npm run build -w integrations/kiro-power`), and `server/` did not change.
2. One headless chat turn ran in a scratch workspace that held a copy of `data/demo/payroll.pain.001.001.09.xml`.
   That file is synthetic and comes from the M2-24 demo set. The command was
   `kiro-cli chat --no-interactive --agent-engine v3 --trust-workspace --trust-tools='kiro_powers,@4x35*,read,glob'`.
   Kiro then did the following:
   - It loaded the `check-payment-file` skill through Kiro Powers.
   - It loaded the power's MCP tools (`plugin::4x35::tool::4x35::…`).
   - It called `list_packs`, then `preflight_pain001` with the file's absolute path and `packId` `cbpr-plus-generic`,
     as the skill says. `list_packs` returned eight packs, each at its latest version.
   - It called `explain_rule` for the one rule id it found, `charset`.
   - It answered "checked against cbpr-plus-generic@1.1.0". It reported 166 `reject`, 0 `strip` and 0 `warn` findings,
     and 132 of 494 transactions red. `unstructured-max-three-lines` no longer appears, because 1.1.0 drops it.
3. Kiro tried to run four shell commands and all four were refused. Only Kiro Powers, the power's own tools and
   read-only file tools were trusted. The power needs no shell.
4. Cost: 1.14 credits, from the session's `usage_summary`. Kiro's `/usage` pool went from 573.67 to 574.82.

The tool output for 494 transactions is 255,315 characters, which is over Kiro's 30,000-character preview. Kiro read
the summary and the first transactions, and it said so in its answer. This is logged on BL-01. The answer does not
say that any bank will accept or reject the file. It says `reject` is the pack's label for the severity.

## Measured while building the power (kiro-cli 3.8.0)

- A power's stdio server starts with the installed power directory as its working directory. So a relative `args`
  path resolves inside the power, and so does a relative `path` given to a tool. A throwaway probe power reported
  `cwd=~/.kiro/powers/installed/<name>`.
- Kiro starts a power's MCP server only when `mcp.json` has
  `"$schema": "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json"`. The same power without that key listed its
  skills, but no tools, and a wrapper script logged that the server was never spawned.
- Headless power use needs the v3 engine. With `--trust-tools` and no `--agent-engine v3`, kiro-cli picks v2, and the
  power is never offered.

## Kiro IDE (2026-12-04)

[`kiro-ide-power.png`](kiro-ide-power.png) is a screenshot of the Kiro IDE (1.5.11) with the power installed. The chat
was asked to structure the synthetic address `Birkenstr. 78 / D-51105 / Köln / Deutschland` (`data/demo/contractors.csv`,
row r0003) with the 4x35 power. Kiro activated the power through Kiro Powers and called `structure_address` with
`cbpr-plus-generic`, form `structured` and `pain.001.001.09`. It answered "checked against cbpr-plus-generic@1.1.0",
with each field's provenance: `StrtNm` and `BldgNb` from input spans, `PstCd`, `TwnNm` and `Ctry` from named transforms.
The IDE estimated 0.42 credits. The editor shows the power's `mcp.json`.
