const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const source = fs.readFileSync('qwantum-bookie.source.js', 'utf8');
const start = source.indexOf('    function calculateStockCashSale');
const end = source.indexOf('    function installStockCashFields', start);
const context = {};
vm.createContext(context);
vm.runInContext(source.slice(start, end), context);
const calculate = context.calculateStockCashSale;
for (const price of [0.01, 1, 661.31, 10000]) {
    for (const cash of [1, 100, 10000000, 1000000000]) {
        const result = calculate(cash, price);
        assert(result.net + 0.000001 >= cash, 'Rounded shares must cover the requested cash after fee');
        assert((result.shares - 1) * price * 0.999 < cash, 'Use the smallest covering whole share amount');
    }
}
assert.equal(calculate(999, 100).shares, 10);
assert.equal(calculate(1000, 100).shares, 11);
assert.equal(calculate(0, 100), null);
assert.equal(calculate(1000, 0), null);
assert.equal(calculate(NaN, 100), null);
assert.equal(context.stockCashNumber('$10,000,000'), 10000000);
assert(Number.isNaN(context.stockCashNumber('10m')));
const scope = text => ({ textContent: text, parentElement: null });
assert.equal(context.readStockCashPrice(scope('Bought $663.64 Current$661.31')), 661.31);
assert.equal(context.readStockCashPrice(scope('Current $1,234.56')), 1234.56);
assert.equal(context.readStockCashPrice(scope('Bought$663.64Current$661.04')), 661.04);
assert.equal(context.formatStockCashEntry('5000000'), '5,000,000');
assert.equal(context.formatStockCashEntry('1234567.50'), '1,234,567.50');
assert.equal(context.formatStockCashEntry('1000.'), '1,000.');
assert.equal(context.readStockOwnedShares({ input: { getAttribute: () => null }, scope: scope('Your 2,838,959 shares are worth $1,876,665,457') }), 2838959);
assert.equal(context.readStockOwnedShares({ input: { getAttribute: () => '500' }, scope: scope('') }), 500);
assert.equal(context.stockCashWindowIsAttached({ isConnected: true }, { isConnected: true }), true);
assert.equal(context.stockCashWindowIsAttached({ isConnected: true }, { isConnected: false }), false);
assert.equal(context.stockCashWindowIsAttached({ isConnected: false }, { isConnected: true }), false);
assert(!source.includes('tbpCashAttached'), 'A stale DOM marker must not prevent remounting');
assert(source.includes('document.body.appendChild(box)'), 'Mount outside Torn stock layout');
assert(Number.isNaN(context.readStockCashPrice(scope('Bought $663.64'))));
assert(Number.isNaN(context.readStockCashPrice(scope('How many shares would you like to sell How many shares would you like to sell Current $1.00'))));
const stockCode = source.slice(start, source.indexOf('    let panelStarted', start));
assert(!stockCode.includes('.click()'), 'Never click Sell automatically');
assert(!stockCode.includes('fetch('), 'No extra Torn requests');
console.log('Stock cash calculation, parsing, and safety checks passed.');
