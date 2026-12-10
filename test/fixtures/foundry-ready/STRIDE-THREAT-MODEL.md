# STRIDE Threat Model

## System Assets & Value Flows
The primary protocol asset is native Ether held by `src/Vault.sol` on behalf of individual depositors. Every depositor interacts directly with `Vault` with no intermediate proxy, router, or privileged custodian.

## STRIDE Analysis

| Category | Threat Scenario | Contract | Mitigation | Residual Risk |
| :--- | :--- | :--- | :--- | :--- |
| Spoofing | Attacker attempts to withdraw another user's balance | `Vault.sol` | Balance lookup strictly keyed by `msg.sender` | Low |
| Tampering | Reentrant callback attempts double-withdrawal | `Vault.sol` | Checks-effects-interactions decrements state before `.call` | Low |
| Repudiation | Disputed balance transitions | `Vault.sol` | Deterministic on-chain state transitions and transaction receipts | Low |
| Information Disclosure | Mempool visibility of pending withdrawals | `Vault.sol` | No slippage-sensitive swap mechanics exist in the vault | Low |
| Denial of Service | Reverting receiver blocks other users | `Vault.sol` | Pull-based individual withdrawals isolate failures per user | Low |
| Elevation of Privilege | Unauthorized admin drain | `Vault.sol` | Contract has zero privileged roles or upgradeability | Low |

## Weird-Token & External Integration Assumptions
- **Fee-on-transfer tokens:** Unsupported; `Vault.sol` handles native ETH exclusively.
- **Rebasing tokens:** Unsupported; no external ERC-20 custody exists.
- **ERC-777 callbacks:** Not applicable, though native ETH `.call` callbacks are guarded via CEI ordering.
- **Oracle assumptions:** No external price oracles are consumed.
