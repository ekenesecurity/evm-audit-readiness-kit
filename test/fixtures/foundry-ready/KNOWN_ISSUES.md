# Known Issues & Accepted Risks

## Accepted Design Trade-Offs
1. **Forced ETH via `selfdestruct` or block rewards** — Contract: `src/Vault.sol` — Direct ETH forced into the contract without calling `deposit()` cannot be withdrawn by users and sits as surplus above tracked user balances; solvency invariant uses `>=` accordingly.

## Triaged Static Analysis Findings
- `low-level-calls` in `Vault.sol`: intentional use of `.call{value: amount}("")` after balance decrement to support smart-contract wallets.
