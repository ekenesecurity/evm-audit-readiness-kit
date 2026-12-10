# Changelog

All notable changes to `prefreeze` are documented in this file.

## [1.0.0] - 2026-12-10

### Added
- **7-Pillar Audit Readiness Engine (P01–P07):** Local-first scoring across Scope & Commit Lock, Reproducible Build & Locks, Unit Tests & In-Scope Coverage (85%), Fuzz/Invariants/Mutation, Static Analysis (Slither + legacy Aderyn detection), Auditor Docs & NatSpec (`lintspec`), Threat Model & Risk Registers, and Deployment & Fork verification.
- **Zero Runtime Dependencies (`"dependencies": {}`):** Built strictly on Node.js 22+ built-in APIs with `shell: false` subprocess execution, zero telemetry, no `.env` access, and automatic RPC URL redaction.
- **Self-Healing Location Cache & `audit-readiness/` Scaffolding:** `prefreeze init` organizes readiness templates inside `audit-readiness/`, moves existing standalone files without overwriting content, and tracks locations in `.prefreeze-cache.json`.
- **Clean Terminal UX + Auto-Saved Report:** Summary terminal output with live streaming reserved for long-running fuzz/invariant and mutation runs, `--verbose` full streaming mode, and automatic `prefreeze-output.md` generation with collapsible `<details>` findings at the repo root.
- **OS-Aware Execution:** Detects macOS, Linux/WSL, and Windows; tailors Phase 0 install commands and invokes Hardhat directly via `node` on Windows without `.cmd` shell errors.
- **Three Delivery Targets:** Global npm CLI (`npm i -g prefreeze`), Composite GitHub Action (`action.yml`), and VS Code Extension (`vscode-extension/`).
