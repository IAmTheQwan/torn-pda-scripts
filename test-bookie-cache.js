const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const source = fs.readFileSync('qwantum-bookie.source.js', 'utf8');
const start = source.indexOf('    function bookieCacheGroups');
const end = source.indexOf('    function renderSettings', start);
const data = new Map();
let bookmarkSnapshot = null;
let budgetSnapshot = 'unchanged';
const context = {
    localStorage: { getItem: key => data.get(key) ?? null, removeItem: key => data.delete(key) },
    initializeFootballBookmarkStorage: async () => {},
    initializeBudgetStorage: async () => {},
    persistBudgetSnapshot: async value => { budgetSnapshot = value; data.delete('tbp_budget_cache'); return value; },
    saveFootballBookmarks: async value => { bookmarkSnapshot = value; return true; }
};
vm.createContext(context);
vm.runInContext(source.slice(start, end), context);
(async () => {
    const protectedKeys = ['tbp_api_key', 'tbp_goals_targets', 'tbp_torn_api_request_times', 'tbp_football_score_usage', 'tbp_sportsdb_request_times', 'tbp_football_auto_score_cycle', 'tbp_manual_bet_fixture_links', 'tbp_football_fixture_records', 'tbp_bet_stats_links', 'tbp_batches'];
    const groups = context.bookieCacheGroups();
    for (const [id, group] of Object.entries(groups)) {
        data.clear();
        for (const key of protectedKeys) data.set(key, 'protected');
        for (const other of Object.values(groups)) for (const key of other.keys) data.set(key, 'cached');
        if (id !== 'bookmarks') {
            await context.clearBookieCacheGroup(id);
            for (const key of group.keys) assert(!data.has(key), `Clear targeted key: ${key}`);
            for (const [otherId, other] of Object.entries(groups)) {
                if (otherId !== id) for (const key of other.keys) assert(data.has(key), `Preserve unrelated key: ${key}`);
            }
        }
        for (const key of protectedKeys) assert.equal(data.get(key), 'protected');
    }
    await context.clearBookieCacheGroup('bookmarks');
    assert.equal(budgetSnapshot, null, 'Budget clear must also clear its database copy');
    assert.deepEqual(Object.keys(bookmarkSnapshot.games), [], 'Clear stars in both stores via confirmed persistence');
    await assert.rejects(context.clearBookieCacheGroup('all'), /Unknown cache/);
    context.saveFootballBookmarks = async () => false;
    await assert.rejects(context.clearBookieCacheGroup('bookmarks'), /Could not persist/);
    console.log('Selective cache clearing and protected-data tests passed.');
})().catch(error => { console.error(error); process.exitCode = 1; });
