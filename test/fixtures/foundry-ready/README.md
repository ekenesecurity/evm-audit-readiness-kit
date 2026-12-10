# Vault Protocol — Auditor Guide

Vault Protocol provides non-custodial ETH custody with deterministic accounting, minimal external surface area, and explicit insolvency guards designed for independent security review. Every user deposit credits an internal balance mapping and withdrawals follow the checks-effects-interactions pattern to prevent reentrancy across arbitrary smart-wallet receivers.

## System Architecture

```mermaid
flowchart LR
    User -->|deposit ETH| Vault
    Vault -->|checks-effects-interactions| User
```

## Protocol Mechanics and Accounting Details

Depositors send native Ether directly to the `deposit()` entrypoint, increasing `balances[msg.sender]` by `msg.value`. Because the contract does not accept rebasing tokens or fee-on-transfer ERC-20 assets, internal accounting tracks exact native wei deposited. When a user invokes `withdraw(uint256 amount)`, the vault first validates that `balances[msg.sender] >= amount`, subtracts `amount` from storage prior to making the external call, and forwards the exact wei amount via a low-level call. Any failed external transfer reverts the entire transaction so user balances remain intact.

Deployment parameters require no constructor arguments, no upgrade proxies, and no privileged admin keys. The contract is immutable once deployed on Ethereum Mainnet and Sepolia. Auditors should review native ETH force-sending edge cases (`selfdestruct` or coinbase transfers), gas stipends on smart contract wallets, and arithmetic boundaries under `0.8.28` checked math.

## Build, Test, and Verification Workflow

Install dependencies using the pinned lockfile and run `forge build --offline` followed by `forge test --offline`. Line coverage is verified strictly over `src/Vault.sol`, excluding test harnesses and libraries. Fuzz tests validate arbitrary `uint96` deposit amounts and stateful invariant tests assert solvency across interleaved deposit and withdrawal sequences.

## Invariants

1. `address(vault).balance >= sum(balances[user])` must hold after every state transition.
2. No user can withdraw more wei than their recorded `balances[msg.sender]`.
3. Failed withdrawal calls must never permanently debit `balances[msg.sender]`.

## Security Review Scope Notes

Auditors should treat native Ether accounting, reentrancy resistance during low-level ETH transfers, and balance consistency under arbitrary deposit-withdrawal interleavings as the highest-priority review areas prior to mainnet deployment.
