import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseLcovInScope } from "../src/core/lcov.js";

const SAMPLE_LCOV = `TN:
SF:src/Vault.sol
DA:10,5
DA:11,5
DA:12,5
DA:13,5
DA:14,5
DA:15,5
DA:16,5
DA:17,5
DA:18,5
DA:19,0
LF:10
LH:9
end_of_record
SF:lib/forge-std/Test.sol
LF:500
LH:500
end_of_record
SF:test/Vault.t.sol
LF:100
LH:100
end_of_record
SF:src/mocks/MockERC20.sol
LF:50
LH:0
end_of_record
`;

describe("In-scope LCOV parser", () => {
  it("computes coverage strictly over P01 in-scope files and ignores lib/test/mocks", () => {
    const result = parseLcovInScope(SAMPLE_LCOV, ["src/Vault.sol"]);
    assert.equal(result.matchedFiles.length, 1);
    assert.equal(result.ignoredFilesCount, 3);
    assert.equal(result.totalLinesFound, 10);
    assert.equal(result.totalLinesHit, 9);
    assert.equal(result.linePct, 90);
  });

  it("enforces low coverage when in-scope contract is poorly tested despite 100% lib coverage", () => {
    const lowLcov = `SF:src/Core.sol\nLF:100\nLH:60\nend_of_record\nSF:lib/oz/ERC20.sol\nLF:900\nLH:900\nend_of_record\n`;
    const result = parseLcovInScope(lowLcov, ["src/Core.sol"]);
    assert.equal(result.linePct, 60);
    assert.equal(result.totalLinesFound, 100);
  });
});
