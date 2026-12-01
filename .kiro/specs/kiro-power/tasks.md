# Implementation Plan: Kiro power (M3-03)

## Overview

Build `integrations/kiro-power/` and wire `.kiro/settings/mcp.json`. Tasks run in the waves of the dependency graph below. The owner step (IDE screenshot) stays open until done by hand.

## Tasks

- [ ] 1. Compare the format rules with the M0-02 recon fixtures (M3-03)
  - Read the M0-02 fixtures and confirm the required keys, front matter and path rules used in `validate.ts`; record any difference in `design.md`.
  - _Requirements: R7.3, R7.4, R7.5, R7.6_

- [ ] 2. Write the power manifests (M3-03)
  - [ ] 2.1 Create `integrations/kiro-power/plugin.json` (M3-03)
    - _Requirements: R2.1, R2.2_
  - [ ] 2.2 Create `integrations/kiro-power/mcp.json` with no `env` and no URL except `$schema` (M3-03)
    - _Requirements: R3.1, R3.2, R3.3, R3.4_
  - [ ] 2.3 Create `integrations/kiro-power/package.json` with `build`, `validate` and `test` scripts (M3-03)
    - _Requirements: R6.1, R7.1_

- [ ] 3. Write the three skills (M3-03)
  - [ ] 3.1 Write `skills/check-payment-file/SKILL.md` with the absolute-path rule and error-code handling (M3-03)
    - _Requirements: R4.1, R4.2, R4.3, R4.7, R5.1, R5.2, R5.3, R5.4, R5.5_
  - [ ] 3.2 Write `skills/structure-address/SKILL.md` with provenance display and empty-field rule (M3-03)
    - _Requirements: R4.1, R4.4, R4.5, R4.7, R5.1, R5.2, R5.3, R5.4, R5.5_
  - [ ] 3.3 Write `skills/explain-rule/SKILL.md` (M3-03)
    - _Requirements: R4.1, R4.6, R4.7, R5.1, R5.2, R5.3, R5.4, R5.5_

- [ ] 4. Write `scripts/validate.ts` with `validatePower`, `checkMcpJson` and the `--dir` CLI (M3-03)
  - _Requirements: R7.1, R7.2, R7.3, R7.4, R7.5, R7.6, R7.7, R9.1, R9.2_

- [ ] 5. Write `scripts/build.ts` (M3-03)
  - Bundle with esbuild into `server/4x35-mcp.mjs` with all third-party packages inlined; copy packs, `LICENSE`, `NOTICE`; write `THIRD-PARTY-NOTICES.txt`; fail on a non-permissive licence or a missing `apps/mcp/dist` path; leave `package-lock.json` unchanged. Commit `server/`.
  - _Requirements: R6.1, R6.2, R6.3, R6.4, R6.5, R6.6, R6.7_

- [ ] 6. Write `.kiro/settings/mcp.json` (M3-03)
  - _Requirements: R10.1, R10.2, R10.3_

- [ ] 7. Write `test/power.test.ts` (M3-03)
  - [ ] 7.1 Validator tests: passes on the power, exits 1 on a temp copy with a `plugin.json` key deleted, plus unit cases (M3-03)
    - _Requirements: R7.1, R7.7, R7.8_
  - [ ] 7.2 Clean-copy start test: `tools/list` returns the four tools from the power copy (M3-03)
    - _Requirements: R8.1, R8.2_
  - [ ] 7.3 Repo wiring test: valid JSON, tracked, no env literals, starts the server from the repo root (M3-03)
    - _Requirements: R10.1, R10.3, R10.4_
  - [ ] 7.4 Skill grep test for "will accept", "will reject" and "imminent" (M3-03)
    - _Requirements: R12.1_
  - [ ] 7.5 Write property test `P-PWR-1a` for `checkMcpJson`, `numRuns` 200 or more (M3-03)
    - **Validates: P-PWR-1**
    - _Requirements: R9.1, R9.2, R9.3, R9.5_
  - [ ] 7.6 Write contract test `P-PWR-1b`: no socket during `preflight_pain001` under the No_Network_Preload (M3-03)
    - **Validates: P-PWR-1**
    - _Requirements: R9.4, R9.5_
  - [ ] 7.7 Record the planted bugs for P-PWR-1 (checker that ignores `env`; `dns.lookup` at startup) with counterexample and seed in `docs/kiro-usage.md`, then restore the real code (M3-03)
    - **Validates: P-PWR-1**
    - _Requirements: R9.6_

- [ ] 8. Write `integrations/kiro-power/README.md` with the install command, the build prerequisite and what the power does in one sentence (M3-03)
  - _Requirements: R3.4, R6.6_

- [ ] 9. Run the evidence install (M3-03)
  - [ ] 9.1 Install with `kiro-cli powers install integrations/kiro-power` and run `check-payment-file` headless with `--agent-engine v3` on the Synthetic_Payroll_File; save the transcript in `docs/evidence/kiro-power/` (M3-03)
    - _Requirements: R11.1, R11.2, R11.4_
  - [ ] 9.2 Owner step: add the IDE Powers panel screenshot to `docs/evidence/kiro-power/` (M3-03)
    - _Requirements: R11.2_

- [ ] 10. Log the work in `docs/kiro-usage.md` and link the evidence files (M3-03)
  - One row per Kiro spec action: date, ticket, surface, what ran, Kiro version, credits.
  - _Requirements: R1.1, R1.2, R1.3, R11.3_

- [ ] 11. Run the ticket validation gate and review the diff against the ticket scope (M3-03)
  - _Requirements: R7.1, R8.1, R9.5, R10.4, R12.1_

## Task Dependency Graph

```json
{
  "waves": [
    {"id": 0, "tasks": ["1"]},
    {"id": 1, "tasks": ["2.1", "2.2", "2.3", "3.1", "3.2", "3.3", "6"]},
    {"id": 2, "tasks": ["4", "5"]},
    {"id": 3, "tasks": ["7.1", "7.2", "7.3", "7.4", "7.5", "7.6", "8"]},
    {"id": 4, "tasks": ["7.7", "9.1"]},
    {"id": 5, "tasks": ["9.2", "10"]},
    {"id": 6, "tasks": ["11"]}
  ]
}
```

## Notes

- Task 9.2 is an owner step and stays `[ ]` until the screenshot is added.
- Planted-bug counterexamples and seeds (task 7.7) are unknown until the failing runs; none are recorded in the spec.
