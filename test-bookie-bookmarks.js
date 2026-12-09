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
assert(source.includes('ul.pop-game.tbp-bookmark-host { position:relative!important; }'));
assert(source.includes("gameBar.classList.add('tbp-bookmark-host')"));
console.log('Bookmark row identity and positioning checks passed.');
