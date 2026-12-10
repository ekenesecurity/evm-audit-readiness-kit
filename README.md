# prefreeze

**Lock in your audit readiness before code freeze.** Score any Foundry or Hardhat repository against the **7-Pillar Prefreeze Framework (P01–P07)** straight from your terminal, GitHub Actions, or VS Code.

- **Zero runtime dependencies** (`"dependencies": {}` on Node.js 22+ LTS)
* **100% local & offline-first** — zero telemetry, never reads `.env` or private keys
- **OS-aware (macOS, Linux/WSL, Windows)** — adapts Phase 0 installers (`uv`, `pipx`, `brew`, `python`/`py`), prioritizes `.exe` binaries on Windows, and invokes Hardhat directly through `node` (`shell: false`) without `.cmd` wrapper errors
* **Organized `audit-readiness/` folder + self-healing location cache** - it remembers where `SCOPE.md`, threat model, roles matrix, known issues, and intake docs live in `.prefreeze-cache.json`, and automatically updates itself if any file is moved
- **Transparent grading** — missing tools or skipped checks score `0` with exact reasons instead of hiding gaps
* **Clean terminal UX + auto-saved Markdown report** — default `prefreeze` stays readable in summary mode, streams live output only for long-running fuzz/invariant and mutation runs, and writes a rich collapsible report to `prefreeze-output.md` at the repo root (overwritten on each run, ignored by P01 clean-tree checks); pass `--verbose` to stream every tool and print full line-level findings in the terminal
- **All 3 delivery formats** — npm CLI (`npm i -g prefreeze`), Composite GitHub Action (`action.yml`), and VS Code Extension (`vscode-extension/`)

---

## Installation

### 1. Global CLI (npm)

```bash
# Install globally
npm install -g prefreeze

# Run inside any Foundry or Hardhat repo
prefreeze

# Or try once without installing globally
npx prefreeze
```

### 2. VS Code Extension

- **From VS Code Marketplace:** Search for **Prefreeze** (`ekenesecurity.prefreeze-vscode`) in Extensions (`Cmd+Shift+X` / `Ctrl+Shift+X`).
- **From a GitHub Release `.vsix` file:** Download `prefreeze-vscode-1.0.0.vsix` from [Releases](https://github.com/ekenesecurity/evm-audit-readiness-kit/releases) and install via terminal:

```bash
code --install-extension prefreeze-vscode-1.0.0.vsix
```

- **Build & install locally from source:**

```bash
cd vscode-extension
npm install
npm run install:local
```

### 3. GitHub Action (`action.yml`)

Add `.github/workflows/audit-readiness.yml` to any Foundry or Hardhat repository to post a sticky P01–P07 scorecard on pull requests:

```yaml
name: Audit Readiness
on: [pull_request]
permissions:
  contents: read
  pull-requests: write

jobs:
  readiness:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          submodules: recursive
      - uses: foundry-rs/foundry-toolchain@v1
      - uses: ekenesecurity/prefreeze@v1
        with:
          min-coverage: "85"
          no-fail: "true"
          post-pr-comment: "true"
```

---

## Quick Start (CLI)

```bash
# Score the current Foundry or Hardhat repository (writes prefreeze-output.md & offers missing templates after the check)
prefreeze

# Initialize audit-readiness/ up front (moves existing standalone SCOPE.md/docs into audit-readiness/,
# scaffolds missing templates, and records all paths in .prefreeze-cache.json)
prefreeze init

# Fast structure-only check (no build/test/mutation subprocesses)
prefreeze --fast

# Full logs + every Slither and lintspec diagnostic line in terminal
prefreeze --verbose

# Non-interactive CI run exporting both JSON and Markdown in a single pass
prefreeze --ci --no-install --no-cache --out-json report.json --out-md report.md

# Run with an in-memory fork RPC URL (never stored, redacted in all reports)
prefreeze --fork-url https://eth-mainnet.example.invalid/v2/YOUR_KEY
```

### `audit-readiness/` Folder & Self-Healing Cache (`.prefreeze-cache.json`)

- **`init`:** Creates missing readiness templates inside `audit-readiness/` (`SCOPE.md`, `STRIDE-THREAT-MODEL.md`, `ROLES-TRUST-MATRIX.md`, `KNOWN_ISSUES.md`, `AUDIT-INTAKE.md`) plus `.env.example` at repo root. If you already have standalone files like `SCOPE.md` or `scope.md` at the repo root or `docs/`, `init` moves them into `audit-readiness/` without overwriting content and immediately updates `.prefreeze-cache.json`.
- **Post-check offer (Phase 4):** When you run `prefreeze` interactively and any readiness docs do not exist anywhere in the repo, the kit prints your score first and then asks if you want starter templates generated in `audit-readiness/` for the missing files.
- **Self-healing cache:** Every check records discovered file locations in `.prefreeze-cache.json` (ignored by P01's clean git tree check). On subsequent runs, if a cached file is no longer at its previous path, the kit scans the repository to locate where it moved and automatically updates `.prefreeze-cache.json`. Pass `--no-cache` to disable cache writes.

### CLI Options

| Flag | Description |
| :--- | :--- |
| `--ci` | Non-interactive mode (implies `--no-install`, `--no-report`, skips interactive prompts) |
| `--no-install` | Skip Phase 0 missing-tool install prompts |
| `--no-cache` | Do not write or update `.prefreeze-cache.json` |
| `--no-report` | Do not auto-write `prefreeze-output.md` in the repo root |
| `--fast` | Run Phase 1 local structure & hygiene checks only |
| `--fork-url <url>` | Pass RPC URL directly to `forge` for P07 fork verification (redacted in all outputs) |
| `--min-coverage <n>` | Minimum in-scope line coverage percentage (default: `85`) |
| `--min-score <n>` | Minimum score required for exit code `0` |
| `--no-fail` | Always exit `0` on valid runs (advisory CI) |
| `--pillar <id>` | Run a single pillar (`P01`, `P02`, `P03a`, `P03b`, `P04`, `P05`, `P06`, `P07`) |
| `--json` / `--markdown` | Emit machine-readable JSON or GitHub-flavored Markdown to stdout |
| `--out-json <path>` / `--out-md <path>` | Write JSON and/or Markdown reports to disk in a single run |
| `--verbose` | Stream full tool logs and show all line-level findings in terminal |

---

## 7-Pillar Scoring Rubric (100 Points)

| Pillar | Weight | What Is Verified |
| :--- | ---: | :--- |
| **P01: Scope & Commit Lock** | 15 | `SCOPE.md` populated (cached or in `audit-readiness/` / root), 40-char commit SHA matches `HEAD` on clean tree, In-Scope & Out-of-Scope parsed, in-scope `.sol` paths verified on disk, `lib/`/`test/`/mocks excluded |
| **P02: Build & Dependency Locks** | 15 | Clean `forge build --offline` or `npx hardhat compile` (warnings flagged), pinned compiler + zero floating pragmas, dependency/Foundry locks, `.env.example` + `.env` in `.gitignore` |
| **P03a: Unit Tests & Coverage (85%)** | 15 | Non-fork unit tests pass (rejects 0-test or 0-in-scope-line suites), `>= 85%` line coverage strictly over P01 in-scope files, anti-hollow-test scan |
| **P03b: Fuzz, Invariants & Mutation** | 15 | Stateless fuzz (`testFuzz_*`) + stateful invariants (`invariant_*` / `StdInvariant` / Medusa) with live streaming & `foundry.toml` run-count hints; mutation run via Gambit (`gambit_conf.json`) or multi-file `slither-mutate` |
| **P04: Static Analysis** | 15 | Slither (primary) + legacy Aderyn (auto-run only if already in `PATH`; never offered for install) scoped to P01 files with triage matching (`slither.db.json`, inline comments, `KNOWN_ISSUES.md`) |
| **P05: Auditor Docs & NatSpec** | 10 | Non-default auditor `README.md`, Mermaid/image architecture diagram + numbered invariants, `lintspec` NatSpec verification over in-scope contracts |
| **P06: Threat Model & Registers** | 10 | Non-stub STRIDE Threat Model, Roles & Trust Matrix, weird-token/integration assumptions, and Known Issues register |
| **P07: Deployment & Fork Check** | 5 | Deployment scripts (`script/*.s.sol` / Hardhat deploy), testnet `broadcast/` evidence or passing mainnet-fork test/dry-run, and `AUDIT-INTAKE.md` |

---

## Releasing & Publishing

See [`PUBLISHING.md`](./PUBLISHING.md) for the complete Git, npm (`npm i -g prefreeze`), GitHub Action (`@v1`), and VS Code Marketplace / `.vsix` release playbook.

## Need Help Closing the Gaps?

`prefreeze` checks structure and tooling hygiene, not whether your tests, invariants, and threat model will hold up under an external audit. If you want hands-on help closing the gaps before code freeze, book a scoping call at [ekenesecurity.xyz](https://ekenesecurity.xyz).
