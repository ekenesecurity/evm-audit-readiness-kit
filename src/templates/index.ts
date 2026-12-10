import { AUDIT_READINESS_DIR } from "../core/cache.js";
import type { TrackedDocKey } from "../core/types.js";

export interface TemplateFile {
  key: TrackedDocKey;
  relPath: string;
  moveable: boolean;
  content: string;
}

export const READINESS_TEMPLATES: TemplateFile[] = [
  {
    key: "scope",
    relPath: `${AUDIT_READINESS_DIR}/SCOPE.md`,
    moveable: true,
    content: `# Audit Scope

- **Protocol Name:** TODO: Replace with protocol name
- **Pinned Commit SHA:** TODO: Paste 40-character commit hash from \`git rev-parse HEAD\`
- **Solidity Compiler:** TODO: e.g. \`0.8.28\`
- **Target Chains:** TODO: e.g. Ethereum Mainnet, Arbitrum, Base

## In-Scope

List every production smart contract to be audited (paths relative to repository root):

- \`src/CoreVault.sol\` <!-- TODO: replace with your actual in-scope contracts -->

## Out-of-Scope

- \`lib/\` (upstream third-party dependencies)
- \`test/\` (unit, fuzz, invariant, and fork test suites)
- \`script/\` (deployment and operational scripts)
- \`mocks/\` (test mocks and fixtures)
`,
  },
  {
    key: "threatModel",
    relPath: `${AUDIT_READINESS_DIR}/STRIDE-THREAT-MODEL.md`,
    moveable: true,
    content: `# STRIDE Threat Model

> TODO: Complete every section below before audit freeze. Unfilled \`TODO:\` placeholders will fail P06.

## System Assets & Value Flows
- TODO: Describe protocol assets (ETH, ERC-20s, LP shares, fees) and trust boundaries.

## STRIDE Analysis

| Category | Threat Scenario | Entry Point / Contract | Current Mitigation | Residual Risk |
| :--- | :--- | :--- | :--- | :--- |
| **Spoofing** | TODO: Unauthorized caller impersonating relayer/keeper | \`TODO\` | \`TODO\` | Low |
| **Tampering** | TODO: Oracle price manipulation or calldata tampering | \`TODO\` | \`TODO\` | Medium |
| **Repudiation** | TODO: Unlogged privileged parameter updates | \`TODO\` | Emit events on all state transitions | Low |
| **Information Disclosure** | TODO: Front-running / MEV leakage in mempool | \`TODO\` | Slippage & deadline guards | Medium |
| **Denial of Service** | TODO: Unbounded loop or dust griefing blocking withdrawals | \`TODO\` | Pull-over-push / bounded loops | Low |
| **Elevation of Privilege** | TODO: Admin key compromise or unguarded initializer | \`TODO\` | Multisig + Timelock | Medium |

## Weird-Token & External Integration Assumptions
- **Fee-on-transfer tokens:** TODO: Supported or explicitly unsupported?
- **Rebasing tokens:** TODO: Supported or explicitly unsupported?
- **ERC-777 / callback hooks:** TODO: Reentrancy guards on all external token interactions?
- **Non-standard ERC-20 (e.g. USDT missing bool return, low decimals):** TODO: Handled via \`SafeERC20\`?
- **Oracles:** TODO: Document staleness checks, L2 sequencer uptime feed, and fallback behavior.
`,
  },
  {
    key: "rolesMatrix",
    relPath: `${AUDIT_READINESS_DIR}/ROLES-TRUST-MATRIX.md`,
    moveable: true,
    content: `# Roles & Trust Matrix

> TODO: Replace placeholders with every privileged role, multisig threshold, and timelock delay.

| Role | Holder / Type | Privileged Functions | Timelock Delay | Can Rug / Drain User Funds? | Mitigation |
| :--- | :--- | :--- | :--- | :--- | :--- |
| \`DEFAULT_ADMIN_ROLE\` | TODO: 3/5 Safe Multisig | Upgrade / role grants | TODO: 48h | No / Bounded | Timelock + Guardian veto |
| \`PAUSER_ROLE\` | TODO: Security Multisig | \`pause()\` | 0h (emergency) | No | Cannot unpause or move funds |
| \`FEE_MANAGER\` | TODO: Governance | \`setFeeBps()\` | 24h | No | Hardcoded max cap in contract |

## Trust Assumptions
- TODO: Document which actors are trusted, semi-trusted, or untrusted.
`,
  },
  {
    key: "knownIssues",
    relPath: `${AUDIT_READINESS_DIR}/KNOWN_ISSUES.md`,
    moveable: true,
    content: `# Known Issues & Accepted Risks

> TODO: Document known trade-offs, accepted centralization risks, and triaged Slither findings (include detector ID and filename). Remove this TODO banner once reviewed (even if "None").

## Accepted Design Trade-Offs
1. **TODO: Issue title** — Contract: \`src/Example.sol\` — Rationale & mitigation.

## Triaged Static Analysis Findings
- None yet. Format: \`detector-id\` in \`Contract.sol\`: justification for why this is a false positive or accepted risk.
`,
  },
  {
    key: "auditIntake",
    relPath: `${AUDIT_READINESS_DIR}/AUDIT-INTAKE.md`,
    moveable: true,
    content: `# Audit Intake Dossier

> TODO: Complete this brief before sharing your repository with auditors.

## Overview
- **Protocol Summary:** TODO: 2-3 sentence summary of what the protocol does.
- **Target Launch Window:** TODO: YYYY-MM-DD
- **Previous Audits:** TODO: Links to prior reports or "First audit".

## Build & Test Commands
- **Install & Build:** \`forge build --offline\`
- **Run Tests:** \`forge test --offline\`
- **Coverage:** \`forge coverage --report summary\`

## Deployment & Mainnet Fork Notes
- **Testnet Addresses (Sepolia / Base Sepolia):** TODO: Paste verified addresses or link to \`broadcast/\`.
- **Mainnet Fork Dry-Run Command:** \`forge script script/Deploy.s.sol --fork-url <RPC_URL>\`
- **Key Areas of Concern for Auditors:** TODO: List the 3 trickiest accounting or integration flows.
`,
  },
  {
    key: "envExample",
    relPath: ".env.example",
    moveable: false,
    content: `# Copy to .env for local development. Never commit .env!
MAINNET_RPC_URL=https://eth-mainnet.example.invalid/v2/YOUR_API_KEY
SEPOLIA_RPC_URL=https://eth-sepolia.example.invalid/v2/YOUR_API_KEY
ETHERSCAN_API_KEY=YOUR_ETHERSCAN_KEY
`,
  },
];

export function getTemplateByKey(key: TrackedDocKey): TemplateFile | undefined {
  return READINESS_TEMPLATES.find((t) => t.key === key);
}
