const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const source = fs.readFileSync('qwantum-bookie.source.js', 'utf8');
const start = source.indexOf('    function normalizeReviewHref');
const end = source.indexOf('    function getFootballGameId', start);
const correctItem = { fixture: 'LASK' };
const wrongItem = { fixture: 'Pistoiese' };
const context = {
    location: { hash: '#/football/123' },
    document: {
        querySelector: () => wrongItem,
        querySelectorAll: () => [
            { getAttribute: () => '#/football/456', closest: () => wrongItem },
            { getAttribute: () => '#/football/123', closest: () => correctItem }
        ]
    }
};
vm.createContext(context);
vm.runInContext(source.slice(start, end), context);
assert.equal(context.findFootballItemForHref('#/football/123'), correctItem, 'Exact link must win over stale active row');
assert.equal(context.findFootballItemForHref('#/football/789'), null, 'Do not restore onto unrelated expanded game');
assert.equal(context.findFootballItemForHref('#/hockey/123'), null, 'Sport is part of identity');
assert.equal(context.normalizeReviewHref('https://www.torn.com/page.php?sid=bookie#/football/123'), '#/football/123');
const titleRow = title => ({ querySelector: selector => selector.startsWith('a[') ? null : ({
    title,
    cloneNode: () => ({ textContent: title, querySelectorAll: () => [] })
}) });
const savedRow = titleRow('LASK U19 v Fenerbahce U19 - UEFA Youth League');
const otherRow = titleRow('Pistoiese v Tropical Coriano - Serie D');
assert.equal(context.bookmarkRowMatches(savedRow, '#/football/123', 'LASK U19 v Fenerbahce U19 - UEFA Youth League'), true, 'Expanded row without navigation link remains saveable');
assert.equal(context.bookmarkRowMatches(otherRow, '#/football/123', 'LASK U19 v Fenerbahce U19 - UEFA Youth League'), false);
context.document.querySelectorAll = selector => selector === 'li.c-pointer' ? [otherRow, savedRow] : [];
assert.equal(context.findFootballItemForHref('#/football/123', 'LASK U19 v Fenerbahce U19 - UEFA Youth League'), savedRow, 'Restore saved game by unique native title if Torn changes its link');
assert(source.includes('ul.pop-game.tbp-bookmark-host { position:relative!important; }'));
assert(source.includes("gameBar.classList.add('tbp-bookmark-host')"));
console.log('Bookmark row identity and positioning checks passed.');

// Exercise the actual tap handler, not just its lookup helper. Expanded mobile
// headers can have no usable navigation link; tapping Save must still persist.
let saved = { version: 1, games: {} };
const savedClasses = new Set();
const toggle = {
    dataset: { gameId: '123', sport: 'football', href: '#/football/123', matchType: 'home-green', matchTitle: 'LASK U19 v Fenerbahce U19', startTimestamp: '0' },
    closest: () => ({ classList: { toggle() {} } }),
    classList: { toggle(name, enabled) { enabled ? savedClasses.add(name) : savedClasses.delete(name); } },
    setAttribute() {},
    remove() { throw new Error('Save tap must never remove its own button'); }
};
Object.assign(context, {
    loadFootballBookmarks: () => saved,
    saveFootballBookmarks: value => { saved = value; },
    getReviewFixtureKey: (sport, id) => `${sport}:${id}`,
    getReviewSport: () => 'football',
    updateFootballBookmarkCount() {},
    setFootballBookmarkToggleState: (button, enabled) => {
        button.textContent = enabled ? 'SAVED' : 'SAVE';
    }
});
const tapStart = source.indexOf('    function toggleFootballBookmark');
const tapEnd = source.indexOf('    function restoreFootballBookmarks', tapStart);
vm.runInContext(source.slice(tapStart, tapEnd), context);
context.toggleFootballBookmark(toggle);
assert(saved.games['football:123'], 'Save must persist the reviewed fixture');
assert.equal(toggle.textContent, 'SAVED');
context.toggleFootballBookmark(toggle);
assert(!saved.games['football:123'], 'Second tap removes the bookmark, not the control');
assert.equal(toggle.textContent, 'SAVE');
console.log('Actual mobile Save/Unsave tap regression passed.');
