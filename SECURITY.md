# Security Policy & Architecture Guarantees

`prefreeze` is designed for security-conscious EVM protocol teams running inside private pre-audit repositories.

## Built-In Security Guarantees

1. **Zero Runtime Dependencies (`"dependencies": {}`)**
   - The published npm CLI relies exclusively on Node.js 22+ built-in modules (`node:fs/promises`, `node:child_process`, `node:path`, `node:os`, `node:readline/promises`, `node:util`).
2. **No `.env` or Secret Access**
   - The kit never opens, reads, parses, or logs `.env`, `.env.local`, or private key files.
   - In P02, it only verifies that `.env.example` exists and that `.env` is ignored by `.gitignore`.
3. **Zero Telemetry & Zero Outbound Requests**
   - The kit makes zero network calls of its own and collects no analytics.
   - Subprocesses run offline by default (`forge build --offline`, `forge test --offline`, `aderyn --skip-update-check`).
   - If you supply a fork RPC URL via `--fork-url` or the interactive Phase 0 prompt, it is kept strictly in memory, passed directly to `forge` / `hardhat`, and redacted (`https://<host>/[REDACTED]`) from all console summaries, `--json`, and `--markdown` exports.
4. **Safe Subprocess Invocation (`shell: false`)**
   - All child processes are launched with `child_process.spawn(bin, args, { shell: false })`.
5. **Clean Working Tree & Explicit Location Cache**
   - Temporary tool outputs (`lcov.info`, Slither/Aderyn/Lintspec JSON reports, Gambit mutation sandboxes) are written inside `os.tmpdir()` and cleaned up on exit.
   - The only persistent files written locally are `.prefreeze-cache.json` (relative doc paths only, disabled via `--no-cache`) and `prefreeze-output.md` (the redacted Markdown report, disabled via `--no-report` or `--ci`).

## Reporting a Vulnerability

If you discover a security vulnerability in `prefreeze`, please report it privately via GitHub Security Advisories or contact `security@ekenesecurity.xyz`.
