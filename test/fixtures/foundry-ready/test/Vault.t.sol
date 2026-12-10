// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import "../src/Vault.sol";

contract VaultTest {
    Vault internal vault;

    function setUp() public {
        vault = new Vault();
    }

    function testDeposit() public {
        vault.deposit{value: 1 ether}();
        assert(vault.balances(address(this)) == 1 ether);
    }

    function testFuzz_Deposit(uint96 amount) public {
        vault.deposit{value: amount}();
        assert(vault.balances(address(this)) == amount);
    }

    function invariant_Solvency() public view {
        assert(address(vault).balance >= vault.balances(address(this)));
    }
}
