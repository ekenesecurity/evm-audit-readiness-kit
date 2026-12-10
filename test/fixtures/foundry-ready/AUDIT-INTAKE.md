# Audit Intake Dossier

## Overview
- **Protocol Summary:** Vault Protocol is an immutable native-ETH custody vault designed with minimal surface area and strict checks-effects-interactions accounting.
- **Target Launch Window:** 2027-01-15
- **Previous Audits:** First external security review.

## Build & Test Commands
- Build: `forge build --offline`
- Test: `forge test --offline`
- Coverage: `forge coverage --report lcov`

## Deployment & Verification
- Sepolia deployment verified in `broadcast/Deploy.s.sol/11155111/run-latest.json` at `0x1111111111111111111111111111111111111111`.
- Auditors should focus on CEI ordering in `withdraw()` and native Ether accounting edge cases under forced ETH transfers.
