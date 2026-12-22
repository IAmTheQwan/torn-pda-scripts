const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const source = fs.readFileSync('qwantum-bookie.source.js', 'utf8');
const start = source.indexOf('    function budgetDayKey');
const end = source.indexOf('    async function requestBudgetStocks', start);
const context = { Intl, Date, classifyLog: log => log.type, getBetAmount: log => log.bet, getWinnings: log => log.winnings, getSelectionKey: log => log.key || '', getOdds: log => log.odds || 1.5 };
vm.createContext(context);
vm.runInContext(source.slice(start, end), context);
assert.equal(context.budgetDayKey(Date.parse('2026-12-22T04:59:59Z')), '2026-12-21');
assert.equal(context.budgetDayKey(Date.parse('2026-12-22T05:00:00Z')), '2026-12-22');
assert.equal(context.budgetDayKey(Date.parse('2026-07-01T03:59:59Z')), '2026-06-30');
assert.equal(context.budgetDayKey(Date.parse('2026-07-01T04:00:00Z')), '2026-07-01');
assert.equal(context.budgetDayStart('2026-12-22'), Date.parse('2026-12-22T05:00:00Z') / 1000);
assert.equal(context.budgetDayStart('2026-03-08'), Date.parse('2026-03-08T05:00:00Z') / 1000);
assert.equal(context.budgetDayStart('2026-11-01'), Date.parse('2026-11-01T04:00:00Z') / 1000);
const holdings = context.budgetPortfolio({ stocks: [{ id: 1, shares: 100 }, { id: 2, shares: 10 }] }, { stocks: [{ id: 1, name: 'A', acronym: 'A', market: { price: 2 } }, { id: 2, name: 'B', acronym: 'B', market: { price: 100 } }] });
assert.equal(holdings[0].id, '2', 'Largest by market value, not share count');
assert.equal(Math.floor(holdings[0].value * 0.1), 100);
assert.throws(() => context.budgetPortfolio({ stocks: [{ id: 3, shares: 1 }] }, { stocks: [] }), /No valid price/);
const log = (id, type, bet, winnings = 0) => ({ id, type, bet, winnings, timestamp: Date.parse('2026-12-22T06:00:00Z') / 1000 });
const placed = log('1', 'placed', 100);
const totals = context.calculateBudgetDay([placed, placed, log('2', 'win', 40, 70), log('3', 'loss', 20), log('4', 'refund', 10), { ...log('5', 'placed', 900), timestamp: Date.parse('2026-12-22T04:59:59Z') / 1000 }], '2026-12-22');
assert.deepStrictEqual(JSON.parse(JSON.stringify(totals)), { spent: 100, won: 30, lost: 20, refunded: 10, bets: 1, net: 10 });
assert(source.includes('budgetData?.day === day && budgetData?.selection === budgetSelection'));
assert(source.includes("requestBudgetStocks('user/stocks')"));
assert(source.includes("requestBudgetStocks('torn/stocks')"));
assert.equal(context.calculateBudgetFunds(60000000, { net: 7000000 }, []).adjusted, 67000000);
assert.equal(context.calculateBudgetFunds(60000000, { net: 7000000 }, [{ stake: 20000000 }]).available, 47000000);
assert.equal(context.calculateBudgetFunds(60000000, { net: -10000000 }, []).available, 50000000);
assert.equal(context.calculateBudgetFunds(60000000, { net: -10000000 }, [{ stake: 55000000 }]).overBudget, 5000000);
assert.equal(context.calculateBudgetFunds(60000000, { net: 7000000, spent: 60000000 }, []).available, 67000000, 'Settled stakes can be reused without subtracting turnover twice');
const placedOpen = { ...log('open1', 'placed', 46246310), key: 'fixture1', timestamp: 100 };
const pending = context.calculateBudgetOpenBets([placedOpen, { ...log('withdraw', 'withdraw', 0), timestamp: 101 }]);
assert.equal(pending.length, 1, 'Withdrawal must not hide open exposure');
assert.equal(context.calculateBudgetFunds(59648780, { net: 3599879 }, pending).available, 17002349);
assert.equal(context.calculateBudgetOpenBets([placedOpen, { ...log('settled', 'win', 46246310, 50000000), key: 'fixture1', timestamp: 200 }]).length, 0);
assert.equal(context.calculateBudgetOpenBets([placedOpen, { ...log('other', 'win', 46246310, 50000000), key: 'fixture2', timestamp: 200 }]).length, 1, 'Unrelated win cannot free this stake');
assert.equal(context.calculateBudgetOpenBets([placedOpen, placedOpen]).length, 1);
const dueStart = source.indexOf('    function budgetActivityDue');
const dueEnd = source.indexOf('    async function refreshBudgetActivity', dueStart);
vm.runInContext(`const BUDGET_ACTIVITY_INTERVAL_MS = 300000;\n${source.slice(dueStart, dueEnd)}`, context);
assert.equal(context.budgetActivityDue(1000000, 999999, 0), false, 'A failed attempt must still throttle');
assert.equal(context.budgetActivityDue(1000000, 700000, 0), true);
assert.equal(context.budgetActivityDue(1000000, 0, 999999), false, 'Recalculation starts the same cooldown');
const refresh = source.slice(dueEnd, source.indexOf('    function renderBudget', dueEnd));
assert(!refresh.includes('requestBudgetStocks('), 'Activity refresh must not refetch stocks or reset the allowance');
assert(refresh.includes('page < 3'));
assert(refresh.includes("document.visibilityState !== 'visible'"));
assert(refresh.includes('localStorage.setItem(\'tbp_budget_activity_attempt_at\''));
assert(refresh.includes('budgetData = await persistBudgetSnapshot({ ...snapshot, logThrough: through, activityUpdatedAt: Date.now()'));
const decodeStart = source.indexOf('    function decodeTrainingApiResponse');
const decodeEnd = source.indexOf('    function validateTrainingApiResponse', decodeStart);
vm.runInContext(source.slice(decodeStart, decodeEnd), context);
const portfolioResponse = { stocks: [{ id: 1, shares: 100 }] };
for (const response of [portfolioResponse, JSON.stringify(portfolioResponse), { responseText: JSON.stringify(portfolioResponse) }, { data: portfolioResponse }, { body: JSON.stringify(portfolioResponse) }]) {
    assert.equal(context.decodeTrainingApiResponse(response).stocks[0].shares, 100, 'Accept valid stock data in desktop/PDA wrappers');
}
assert.equal(context.decodeTrainingApiResponse({ stocks: [] }).stocks.length, 0, 'Empty portfolios are valid API responses');
assert.throws(() => context.decodeTrainingApiResponse({ responseText: '<html>Unavailable</html>' }), /unreadable/);
assert.equal(context.decodeTrainingApiResponse({ perks: [] }).perks.length, 0, 'Keep existing training response support');
const budgetUI = source.slice(source.indexOf('    function renderBudget'), source.indexOf('    function startBudgetDayRollover'));
assert(!budgetUI.includes('Turnover can exceed'));
assert(!budgetUI.includes('At most 3 log requests'));
assert(budgetUI.includes('Refresh activity'));
console.log('Budget timezone, holdings, daily accounting and snapshot checks passed.');

const persistStart = source.indexOf('    async function persistBudgetSnapshot');
const persistEnd = source.indexOf('    function budgetDayKey', persistStart);
const quotaContext = {
    localStorage: { setItem() { const error = new Error('The quota has been exceeded.'); error.name = 'QuotaExceededError'; throw error; } },
    budgetDatabaseRecord: async value => { quotaContext.saved = value; },
    console: { warn() {} }
};
vm.createContext(quotaContext);
vm.runInContext(source.slice(persistStart, persistEnd), quotaContext);
(async () => {
    const saved = await quotaContext.persistBudgetSnapshot({ allowance: 60000000 });
    assert.equal(saved.allowance, 60000000);
    assert.equal(quotaContext.saved.allowance, 60000000, 'Budget must commit to database when localStorage is full');
    quotaContext.budgetDatabaseRecord = async () => { throw new Error('Database full'); };
    await assert.rejects(quotaContext.persistBudgetSnapshot({ allowance: 60000000 }), /Budget storage is full/);
    assert.equal(quotaContext.budgetErrorText({ name: 'QuotaExceededError' }), 'PDA storage is full. Clear a cache category in Settings.');
    console.log('Budget storage quota fallback checks passed.');
})().catch(error => { console.error(error); process.exitCode = 1; });
