// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @title Vault
/// @notice Minimal ETH vault for audit readiness fixture testing.
contract Vault {
    mapping(address => uint256) public balances;

    /// @notice Deposit ETH into the vault.
    function deposit() external payable {
        balances[msg.sender] += msg.value;
    }

    /// @notice Withdraw ETH from the vault.
    /// @param amount Amount in wei to withdraw.
    function withdraw(uint256 amount) external {
        require(balances[msg.sender] >= amount, "INSUFFICIENT");
        balances[msg.sender] -= amount;
        (bool ok, ) = msg.sender.call{value: amount}("");
        require(ok, "TRANSFER_FAILED");
    }
}
