// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "../src/Counter.sol";

contract CounterTest {
    Counter counter;
    function testHollowIncrement() public {
        counter = new Counter();
        counter.increment();
    }
}
