import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { redactText, redactUrl } from "../src/core/redact.js";

describe("RPC URL & secret redaction", () => {
  it("redacts Alchemy, Infura, QuickNode API keys and query parameters", () => {
    assert.equal(
      redactUrl("https://eth-mainnet.g.alchemy.com/v2/secret_abc123456789"),
      "https://eth-mainnet.g.alchemy.com/[REDACTED]"
    );
    assert.equal(
      redactUrl("https://mainnet.infura.io/v3/9999abcdef?key=secret"),
      "https://mainnet.infura.io/[REDACTED]"
    );
  });

  it("redacts known secret URLs inside log lines while keeping public GitHub links intact", () => {
    const secret = "https://rpc.private-node.internal/token/xyz987654321";
    const line = `Fork failed at ${secret} (see https://github.com/ekenesecurity/evm-audit-readiness-kit)`;
    const out = redactText(line, secret);
    assert.equal(
      out,
      "Fork failed at https://rpc.private-node.internal/[REDACTED] (see https://github.com/ekenesecurity/evm-audit-readiness-kit)"
    );
  });
});
