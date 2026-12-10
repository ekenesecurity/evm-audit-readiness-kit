# Prefreeze — EVM Audit Readiness (P01–P07)

Score any **Foundry** or **Hardhat** smart contract repository against the 7-Pillar Pre-Audit Readiness Framework directly inside VS Code.

- **100% local & private** — zero telemetry, never reads `.env` or private keys
- **Instant sidebar checklist** — expandable `P01`–`P07` tree view with pass/warn/fail/skip indicators and exact reasons
- **Live status bar badge** — see your readiness score (`Audit Ready: XX/100`) at a glance
- **One-click full & single-pillar runs** — executes `prefreeze` inside a dedicated VS Code Integrated Terminal so interactive Phase 0 prompts and live fuzz/mutation progress work natively
- **Markdown report preview** — open `prefreeze-output.md` directly in VS Code Markdown Preview
- **Template scaffolding (`init`)** — creates missing `SCOPE.md`, `STRIDE-THREAT-MODEL.md`, `ROLES-TRUST-MATRIX.md`, `KNOWN_ISSUES.md`, and `AUDIT-INTAKE.md` templates inside `audit-readiness/`

## Requirements

For full build, test, coverage, static analysis, and NatSpec checks via the Integrated Terminal, install the CLI globally (or let the extension fall back to `npx prefreeze`):

```bash
npm install -g prefreeze
```

## Extension Settings

- `prefreeze.cliCommand` (default `"auto"`): Uses global `prefreeze` when found in `PATH`, falling back to `npx prefreeze`. Override with any custom command.
- `prefreeze.minCoverage` (default `85`): Minimum in-scope line coverage percentage for P03a.

## Need Help Closing the Gaps?

`prefreeze` checks structure and tooling hygiene, not whether your tests, invariants, and threat model will hold up under an external audit. If you want hands-on help closing the gaps before code freeze, book a scoping call at [ekenesecurity.xyz](https://ekenesecurity.xyz).
