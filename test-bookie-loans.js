const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const source = fs.readFileSync('qwantum-bookie.source.js', 'utf8');
const start = source.indexOf('    function getLoanState(loan)');
const end = source.indexOf('    function renderLoanWeekReview', start);
const payments = [{ type: 'verified', amount: 350046490 }];
const periods = [
    { startDate: '2026-11-01', endDate: '2026-11-07', dueDate: '2026-11-08', calculatedPayment: 35597648, closed: true },
    { startDate: '2026-11-08', endDate: '2026-11-14', dueDate: '2026-11-15', calculatedPayment: 32588872, closed: true },
    { startDate: '2026-11-15', endDate: '2026-11-21', dueDate: '2026-11-22', calculatedPayment: 0, closed: true },
    { startDate: '2026-11-22', endDate: '2026-11-28', dueDate: '2026-11-29', calculatedPayment: 178350566, closed: true }
];
const context = { loanPayments: () => payments, getBookieLoanPeriods: () => periods };
vm.createContext(context);
vm.runInContext(source.slice(start, end), context);
const loan = { id: 'jeff', paymentMode: 'bookie-net', originalBalance: 1500000000, paidThroughDate: '2026-11-01' };
assert.equal(context.getLoanState(loan).paymentDue, 35597648);
loan.skippedPeriods = ['2026-11-01|2026-11-07', '2026-11-08|2026-11-14'];
const state = context.getLoanState(loan);
assert.equal(state.paymentDue, 178350566, 'Skipped amounts must not be carried into next due payment');
assert.equal(state.totalPaid, 350046490, 'Skipping must not create a payment');
assert.equal(state.remainingBalance, 1149953510, 'Skipping must not reduce the balance');
loan.skippedPeriods.push('2026-11-22|2026-11-28');
assert.equal(context.getLoanState(loan).duePeriod, null, 'Loss week must not become a debt');
payments.push({ type: 'weekly', amount: 10, startDate: '2026-11-22', endDate: '2026-11-28' });
assert.equal(context.getLoanState(loan).totalPaid, 350046500, 'Real payments remain credited');
assert(source.includes('zero ? \'$0 owed\''));
console.log('Bookie loan skip and balance tests passed.');
