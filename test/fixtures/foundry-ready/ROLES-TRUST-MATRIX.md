# Roles & Trust Matrix

| Role | Holder / Type | Privileged Functions | Timelock Delay | Can Drain Funds? | Mitigation |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Depositor | Any EOA or smart wallet | `deposit()`, `withdraw()` | None | Own balance only | Checked accounting + CEI |
| Admin / Owner | None (immutable contract) | None | N/A | No | Zero admin keys or upgrade hooks |

## Trust Assumptions
Users do not need to trust any off-chain operator, multisig, keeper, or governance contract. The contract is completely immutable once deployed and relies solely on Ethereum consensus and Solidity 0.8.28 checked arithmetic.
