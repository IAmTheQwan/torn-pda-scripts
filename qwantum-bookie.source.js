// ==UserScript==
// @name         Torn PDA Bookie Panel
// @version      1.24.38
// @description  Torn PDA Bookie, Chain Report, and Training assistants
// @author       TheQwan
// @match        https://www.torn.com/*
// @grant        GM_xmlhttpRequest
// @connect      api.torn.com
// @connect      v3.football.api-sports.io
// @connect      www.thesportsdb.com
// @run-at       document-idle
// @updateURL    https://raw.githubusercontent.com/IAmTheQwan/torn-pda-scripts/Bookie/qwantum-bookie.meta.js
// @downloadURL  https://github.com/IAmTheQwan/torn-pda-scripts/raw/refs/heads/Bookie/qwantum-bookie.user.js
// ==/UserScript==

(function () {
    'use strict';

    function defaultScanStartDate() {
        const d = new Date();
        d.setDate(d.getDate() - 60);
        return localDateKey(d);
    }

    function defaultBatchStartDate() {
        const d = new Date();
        d.setDate(d.getDate() - 30);
        return localDateKey(d);
    }

    let apiKey = localStorage.getItem('tbp_api_key') || '';
    let scanMode = localStorage.getItem('tbp_scan_mode') || 'both';
    let scanStartDate = localStorage.getItem('tbp_scan_start_date') || defaultScanStartDate();
    let maxPages = Number(localStorage.getItem('tbp_max_pages') || 5);
    let activeTab = localStorage.getItem('tbp_active_tab') || 'open';
    let openTabEnabled = JSON.parse(localStorage.getItem('tbp_open_tab_enabled') || 'false');
    let goalsFeatureEnabled = JSON.parse(localStorage.getItem('tbp_goals_feature_enabled') ?? 'true');
    let budgetFeatureEnabled = JSON.parse(localStorage.getItem('tbp_budget_enabled') || 'false');
    let budgetSelection = localStorage.getItem('tbp_budget_stock') || 'auto';
    let budgetData = (() => { try { return JSON.parse(localStorage.getItem('tbp_budget_cache') || 'null'); } catch { return null; } })();
    let budgetLoading = false;
    let budgetError = '';
    let budgetStorageReady = false;
    let budgetStoragePromise = null;
    let budgetLastActivityAttempt = 0;
    let budgetAutoRefresh = JSON.parse(localStorage.getItem('tbp_budget_auto_refresh') ?? 'true');
    const BUDGET_ACTIVITY_INTERVAL_MS = 5 * 60 * 1000;
    let goalsApiKey = localStorage.getItem('tbp_goals_api_key') || '';
    let goalsTargets = (() => {
        try {
            const targets = { xanax: 72, refills: 27, battleStats: 110000000, activityHours: 20, warHitPercent: 0.5, ...JSON.parse(localStorage.getItem('tbp_goals_targets') || '{}') };
            const migrationKey = 'tbp_goals_war_hit_percent_0_5_migrated';
            if (!localStorage.getItem(migrationKey)) {
                if (Number(targets.warHitPercent) === 5) targets.warHitPercent = 0.5;
                try {
                    localStorage.setItem('tbp_goals_targets', JSON.stringify(targets));
                    localStorage.setItem(migrationKey, '1');
                } catch {}
            }
            return targets;
        } catch {
            return { xanax: 72, refills: 27, battleStats: 110000000, activityHours: 20, warHitPercent: 0.5 };
        }
    })();
    let isMinimized = JSON.parse(localStorage.getItem('tbp_minimized') || 'false');
    let showDebug = JSON.parse(localStorage.getItem('tbp_show_debug') || 'false');
    let footballScanEnabled = JSON.parse(localStorage.getItem('tbp_football_scan_enabled') || 'false');
    let footballOddsHistoryEnabled = JSON.parse(localStorage.getItem('tbp_football_odds_history_enabled') || 'false');
    let guidedFootballReviewEnabled = JSON.parse(localStorage.getItem('tbp_guided_football_review_enabled') || 'false');
    let footballScoreEnabled = JSON.parse(localStorage.getItem('tbp_football_score_enabled') || 'false');
    let footballScoreApiKey = localStorage.getItem('tbp_football_score_api_key') || '';
    let footballScoreProvider = localStorage.getItem('tbp_football_score_provider') || 'sportsdb';
    let footballAutoScoreEnabled = JSON.parse(localStorage.getItem('tbp_football_auto_score_enabled') || 'false');
    let footballScoreDayStartHour = Math.max(0, Math.min(23, Number(localStorage.getItem('tbp_football_score_day_start_hour') || 8)));
    let batchFeatureEnabled = JSON.parse(localStorage.getItem('tbp_batch_feature_enabled') || 'false');
    let loanFeatureEnabled = JSON.parse(localStorage.getItem('tbp_loan_feature_enabled') || 'false');
    let selectedLoanId = localStorage.getItem('tbp_selected_loan_id') || '';
    let footballStatsExpanded = JSON.parse(localStorage.getItem('tbp_football_stats_expanded') ?? 'true');
    let hockeyStatsExpanded = JSON.parse(localStorage.getItem('tbp_hockey_stats_expanded') ?? 'false');
    let chainAssistantEnabled = JSON.parse(localStorage.getItem('tbp_chain_assistant_enabled') || 'false');
    let trainingAssistantEnabled = JSON.parse(localStorage.getItem('tbp_training_assistant_enabled') || 'false');

    let batches = JSON.parse(localStorage.getItem('tbp_batches') || '[]');
    let selectedBatchId = localStorage.getItem('tbp_selected_batch_id') || '';

    let rawLogs = [];
    let openBets = [];
    let dailyTotals = [];
    let todaySummary = { bets: 0, wins: 0, losses: 0, refunds: 0, won: 0, lost: 0, net: 0 };
    let overallBookieNet = 0;
    let lastLoadStatus = 'Not loaded yet.';
    let indexedManualBetLinks = {};
    let indexedLoanLedger = { version: 5, loans: [], payments: [] };
    let pendingLoanDraft = null;
    let loanLedgerNeedsMigration = false;
    let loanView = 'summary';
    let goalsMonthView = 'current';
    let goalsLoading = false;
    let goalsError = '';
    let goalsLastRequestCount = 0;
    let goalsCache = (() => {
        try {
            const parsed = JSON.parse(localStorage.getItem('tbp_goals_cache') || 'null');
            ['current', 'previous'].forEach(period => {
                if (parsed?.[period]?.dailyCalendar?.source !== 'logs-v1') {
                    delete parsed?.[period]?.dailyCalendar;
                    delete parsed?.[period]?.calendarStart;
                    delete parsed?.[period]?.calendarEnd;
                }
            });
            localStorage.removeItem('tbp_goals_daily_boundaries');
            return parsed;
        }
        catch { return null; }
    })();
    let goalsWarReportCache = (() => {
        try {
            const parsed = JSON.parse(localStorage.getItem('tbp_goals_war_report_cache') || 'null');
            if (parsed?.version === 2 && parsed.entries && typeof parsed.entries === 'object') return parsed;
            localStorage.removeItem('tbp_goals_war_report_cache');
            return { version: 2, entries: {} };
        } catch {
            localStorage.removeItem('tbp_goals_war_report_cache');
            return { version: 2, entries: {} };
        }
    })();

    const CACHE_DB_NAME = 'tbp_bookie_history';
    const SCRIPT_VERSION = '1.24.38';
    const CACHE_DB_VERSION = 1;
    const CACHE_STORE_NAME = 'logs';
    const MAX_API_PAGES_PER_SCAN = 50;
    const API_PAGE_DELAY_MS = 1100;
    const TORN_API_RATE_LEDGER_KEY = 'tbp_torn_api_request_times';
    const TORN_API_RATE_WINDOW_MS = 60 * 1000;
    // Torn applies its per-user quota across every key the player owns. Keep
    // this script below that ceiling so the server-side auction importer,
    // Torn PDA, and other personal tools still have usable headroom.
    const TORN_API_SAFE_REQUEST_LIMIT = 60;
    const FOOTBALL_HOME_YELLOW_MIN = 1.2;
    const FOOTBALL_HOME_YELLOW_MAX = 1.29;
    const FOOTBALL_HOME_LIME_MIN = 1.3;
    const FOOTBALL_HOME_LIME_MAX = 1.39;
    const FOOTBALL_HOME_GREEN_MIN = 1.4;
    const FOOTBALL_HOME_GREEN_MAX = 1.59;
    const FOOTBALL_HOME_OLIVE_MIN = 1.6;
    const FOOTBALL_HOME_OLIVE_MAX = 1.75;
    const FOOTBALL_HOME_MINUS_ONE_ML_MAX = 1.35;
    const FOOTBALL_AWAY_ODDS_MIN = 1.2;
    const FOOTBALL_AWAY_ODDS_MAX = 1.7;
    const HOCKEY_ML_YELLOW_MIN = 1.3;
    const HOCKEY_ML_YELLOW_MAX = 1.39;
    const HOCKEY_ML_GREEN_MIN = 1.4;
    const HOCKEY_ML_GREEN_MAX = 1.59;
    const HOCKEY_3WAY_MOSS_MIN = 1.6;
    const HOCKEY_3WAY_MOSS_MAX = 1.7;
    const FOOTBALL_EQUIVALENT_ODDS_GAP = 0.01;
    const FOOTBALL_LOGIC_ODDS_GAP = 0.02;
    const FOOTBALL_IDENTITY_PROBABILITY_GAP = 0.04;
    const FOOTBALL_NEAR_ARBITRAGE_SUM = 1.01;
    const FOOTBALL_ODDS_HISTORY_KEY = 'tbp_football_odds_history';
    const FOOTBALL_FIXTURE_RECORDS_KEY = 'tbp_football_fixture_records';
    const FOOTBALL_BOOKMARKS_KEY = 'tbp_football_bookmarks';
    const MANUAL_BET_LINKS_KEY = 'tbp_manual_bet_fixture_links';
    const PENDING_MANUAL_CAPTURE_KEY = 'tbp_pending_manual_bet_capture';
    const MY_BETS_SNAPSHOT_KEY = 'tbp_my_bets_open_snapshot';
    const MAX_ODDS_HISTORY_GAMES = 100;
    const MAX_ODDS_OBSERVATIONS_PER_SELECTION = 20;
    const MAX_GUIDED_FOOTBALL_GAMES = 20;
    const GUIDED_FOOTBALL_LOAD_TIMEOUT_MS = 12000;
    const MAX_FOOTBALL_FIXTURE_RECORDS = 200;
    const MAX_FOOTBALL_BOOKMARKS = 100;
    const FOOTBALL_FIXTURE_RETENTION_MS = 14 * 24 * 60 * 60 * 1000;
    const FOOTBALL_BET_LINK_WINDOW_MS = 10 * 60 * 1000;
    const FOOTBALL_PENDING_BET_VISIBLE_MS = 30 * 60 * 1000;
    const MANUAL_CAPTURE_TTL_MS = 30 * 60 * 1000;
    const MY_BETS_SNAPSHOT_TTL_MS = 6 * 60 * 60 * 1000;
    const MAX_CLUSTER_GAP_SECONDS = 8 * 60 * 60;
    const FOOTBALL_SCORE_USAGE_KEY = 'tbp_football_score_usage';
    const FOOTBALL_SCORE_CACHE_KEY = 'tbp_football_score_date_cache';
    const FOOTBALL_SCORE_MATCHES_KEY = 'tbp_football_score_matches';
    const FOOTBALL_SCORE_DAILY_LIMIT = 100;
    const FOOTBALL_SCORE_CACHE_MS = 10 * 60 * 1000;
    const FOOTBALL_AUTO_SCORE_INTERVAL_MS = 10 * 60 * 1000;
    const FOOTBALL_ACTIVE_FIXTURE_WINDOW_MS = 4 * 60 * 60 * 1000;
    const API_FOOTBALL_MIN_REQUEST_GAP_MS = 6200;
    const FOOTBALL_AUTO_SCORE_CYCLE_KEY = 'tbp_football_auto_score_cycle';
    const FOOTBALL_AUTO_SCORE_AUDIT_KEY = 'tbp_football_auto_score_audit';
    const SPORTSDB_REQUEST_TIMES_KEY = 'tbp_sportsdb_request_times';
    const SPORTSDB_MIN_REQUEST_GAP_MS = 2100;
    const SPORTSDB_MINUTE_LIMIT = 30;
    const BET_STATS_LINKS_KEY = 'tbp_bet_stats_links';
    const LOAN_ORIGINAL_BALANCE = 1500000000;
    const LOAN_RECIPIENT_ID = '3995562';
    const LOAN_FIRST_PERIOD_START = '2026-09-02';
    const LOAN_FIRST_PERIOD_END = '2026-09-05';
    const LEGACY_LOAN_ID = 'bookie-loan-2026';
    const JEFF_VERIFIED_PAYMENTS = [
        { id: 'jeff-verified-2026-11-01-98000000', amount: 98000000, paymentDate: '2026-11-01', label: 'Verified · 11/1/2026' },
        { id: 'jeff-verified-2026-10-22-24500000', amount: 24500000, paymentDate: '2026-10-22', label: 'Verified · 10/22/2026' },
        { id: 'jeff-verified-2026-10-12-22000000', amount: 22000000, paymentDate: '2026-10-12', label: 'Verified · 10/12/2026' },
        { id: 'jeff-verified-legacy-51185000', amount: 51185000, label: 'Verified · about 1 month ago' },
        { id: 'jeff-verified-legacy-85100000', amount: 85100000, label: 'Verified · about 1 month ago' },
        { id: 'jeff-verified-legacy-15432400', amount: 15432400, label: 'Verified · about 1 month ago' },
        { id: 'jeff-verified-legacy-53829090', amount: 53829090, label: 'Verified · about 1 month ago' }
    ];

    let footballAutoScoreTimer = null;
    let footballAutoScoreRunning = false;
    let footballAutoScoreNextAt = 0;
    let footballDisplayClockTimer = null;

    const styles = `
        #tbp-container { position:fixed; top:20px; right:20px; width:390px; background:#1a1a1a; color:#eee; border:1px solid #444; z-index:999999!important; font-family:'Segoe UI',sans-serif; border-radius:8px; box-shadow:0 12px 40px rgba(0,0,0,.8); overflow:hidden; }
        #tbp-container.minimized { width:38px; height:38px; cursor:pointer; display:flex; align-items:center; justify-content:center; background:#007bff; border:1px solid #0056b3; border-radius:4px; font-weight:bold; font-size:20px; }
        #tca-container { position:fixed; top:64px; right:20px; width:360px; max-width:calc(100vw - 40px); background:#1a1a1a; color:#eee; border:1px solid #444; z-index:999998!important; font-family:'Segoe UI',sans-serif; border-radius:8px; box-shadow:0 12px 40px rgba(0,0,0,.8); overflow:hidden; }
        #tca-container.tca-minimized { width:38px; height:38px; cursor:pointer; display:flex; align-items:center; justify-content:center; border-radius:4px; font-weight:bold; font-size:20px; touch-action:manipulation; }
        #tca-container.tca-gray { background:#666; border-color:#888; }
        #tca-container.tca-red { background:#a83232; border-color:#df6262; }
        #tca-container.tca-green { background:#238c45; border-color:#48c96c; }
        #tta-container { position:fixed; top:108px; right:20px; width:360px; max-width:calc(100vw - 40px); background:#1a1a1a; color:#eee; border:1px solid #477d83; z-index:999997!important; font-family:'Segoe UI',sans-serif; border-radius:8px; box-shadow:0 12px 40px rgba(0,0,0,.8); overflow:hidden; }
        #tta-container.tta-minimized { width:38px; height:38px; cursor:pointer; display:flex; align-items:center; justify-content:center; background:#287c87; border-color:#55b6c2; border-radius:4px; font-weight:bold; font-size:20px; touch-action:manipulation; }
        .tta-header { background:#22454a; padding:10px; display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid #477d83; }
        .tta-tabs { display:flex; background:#1c3033; border-bottom:1px solid #477d83; }
        .tta-tab { flex:1; padding:10px 3px; text-align:center; cursor:pointer; font-size:10px; text-transform:uppercase; color:#93afb3; }
        .tta-tab.active { background:#315b61; border-bottom:2px solid #65d4df; color:#fff; font-weight:bold; }
        .tta-content { padding:12px; max-height:430px; overflow-y:auto; scrollbar-width:thin; }
        .tta-stat-card { border-left:5px solid #55b6c2; }
        .tca-header { background:#252525; padding:10px; display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid #333; }
        .tca-tabs { display:flex; background:#222; border-bottom:1px solid #333; }
        .tca-tab { flex:1; padding:10px 3px; text-align:center; cursor:pointer; font-size:10px; text-transform:uppercase; color:#888; }
        .tca-tab.active { background:#333; border-bottom:2px solid #4da3ff; color:#fff; font-weight:bold; }
        .tca-content { padding:12px; max-height:420px; overflow-y:auto; scrollbar-width:thin; }
        .tca-self-row { position:relative!important; outline:4px solid #00e5ff!important; outline-offset:-4px!important; box-shadow:inset 7px 0 0 #00b8d4, 0 0 14px rgba(0,229,255,.9)!important; background-color:rgba(0,184,212,.28)!important; }
        .tca-self-row > *, .tca-self-cell { background-color:rgba(0,184,212,.32)!important; box-shadow:inset 0 2px 0 #00e5ff, inset 0 -2px 0 #00e5ff!important; }
        .tca-self-link { outline:3px solid #fff176!important; outline-offset:2px!important; filter:drop-shadow(0 0 5px rgba(255,241,118,.95)); background-color:rgba(255,241,118,.2)!important; }
        .tbp-header { background:#252525; padding:10px; display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid #333; }
        .tbp-header-title { display:flex; align-items:center; gap:8px; }
        .tbp-scan-btn { padding:4px 7px; font-size:10px; background:#705b00; color:#fff; border:1px solid #a98a00; }
        .tbp-guide-btn { padding:4px 7px; font-size:10px; background:#275a7a; color:#fff; border:1px solid #3b82a8; }
        .tbp-guide-loading { display:none; align-items:center; gap:4px; color:#8ecbff; font-size:9px; font-weight:700; white-space:nowrap; }
        .tbp-guide-loading.visible { display:inline-flex; }
        .tbp-guide-loading::before { content:''; width:6px; height:6px; border-radius:50%; background:#6ef7ff; box-shadow:0 0 6px rgba(110,247,255,.9); animation:tbp-guide-pulse .8s ease-in-out infinite alternate; }
        @keyframes tbp-guide-pulse { from { opacity:.35; transform:scale(.75); } to { opacity:1; transform:scale(1.15); } }
        .tbp-tabs { display:flex; overflow-x:auto; background:#222; border-bottom:1px solid #333; }
        .tbp-tab { flex:1 0 48px; padding:10px 3px; text-align:center; cursor:pointer; font-size:9px; text-transform:uppercase; color:#888; }
        .tbp-tab.active { background:#333; border-bottom:2px solid #007bff; color:#fff; font-weight:bold; }
        .tbp-content { padding:12px; max-height:460px; overflow-y:auto; scrollbar-width:thin; }
        .tbp-card { background:#242424; border:1px solid #333; border-radius:6px; padding:10px; margin-bottom:8px; }
        .tbp-row { display:flex; justify-content:space-between; gap:8px; font-size:12px; margin-top:4px; }
        .tbp-daily-row { display:grid; grid-template-columns:80px 1fr 55px 55px; gap:6px; align-items:center; background:#242424; border:1px solid #333; border-radius:5px; padding:7px 8px; margin-bottom:5px; font-size:11px; }
        .tbp-daily-head { background:#181818; color:#aaa; font-weight:bold; text-transform:uppercase; font-size:10px; }
        .tbp-muted { color:#aaa; font-size:11px; }
        .tbp-win { color:#28a745; font-weight:bold; }
        .tbp-loss { color:#d9534f; font-weight:bold; }
        .tbp-blue { color:#4da3ff; font-weight:bold; }
        .tbp-input, .tbp-select { width:100%; padding:8px; margin-bottom:10px; background:#333; border:1px solid #444; color:white; border-radius:4px; box-sizing:border-box; font-size:12px; }
        .tbp-btn { cursor:pointer; border:none; border-radius:4px; padding:7px 10px; font-size:12px; outline:none; }
        .tbp-btn-primary { background:#007bff; color:white; }
        .tbp-btn-success { background:#28a745; color:white; }
        .tbp-btn-danger { background:#d9534f; color:white; }
        .tbp-summary-grid { display:grid; grid-template-columns:1fr 1fr; gap:8px; margin-bottom:10px; }
        .tbp-summary-box { background:#222; border:1px solid #333; border-radius:6px; padding:8px; text-align:center; }
        .tbp-summary-label { color:#aaa; font-size:10px; text-transform:uppercase; }
        .tbp-summary-value { font-size:16px; font-weight:bold; margin-top:3px; }
        .tbp-debug { font-size:10px; color:#bbb; white-space:pre-wrap; word-break:break-word; background:#111; border:1px solid #333; padding:6px; border-radius:4px; margin-top:6px; }
        .tbp-btn-row { display:flex; gap:6px; margin-top:8px; }
        .tbp-btn-row .tbp-btn { flex:1; }
        li.tbp-football-match > a > ul.pop-game {
            position:relative;
            outline-offset:-2px;
        }
        li.tbp-football-home-green > a > ul.pop-game {
            background:linear-gradient(90deg, rgba(40,167,69,.48), rgba(40,167,69,.2))!important;
            outline:2px solid #39d353;
            box-shadow:inset 7px 0 0 #28a745, 0 0 9px rgba(57,211,83,.75)!important;
        }
        li.tbp-football-home-yellow > a > ul.pop-game {
            background:linear-gradient(90deg, rgba(255,215,0,.56), rgba(255,215,0,.22))!important;
            outline:2px solid #ffd700;
            box-shadow:inset 7px 0 0 #d4ad00, 0 0 9px rgba(255,215,0,.72)!important;
        }
        li.tbp-football-home-lime > a > ul.pop-game {
            background:linear-gradient(90deg, rgba(155,205,55,.56), rgba(155,205,55,.22))!important;
            outline:2px solid #aeea48;
            box-shadow:inset 7px 0 0 #7fb52c, 0 0 9px rgba(174,234,72,.72)!important;
        }
        li.tbp-football-home-olive > a > ul.pop-game {
            background:linear-gradient(90deg, rgba(138,143,34,.58), rgba(196,116,24,.22))!important;
            outline:2px solid #a99a2c;
            box-shadow:inset 7px 0 0 #8a8f22, 0 0 9px rgba(169,154,44,.72)!important;
        }
        li.tbp-football-home-minus-one > a > ul.pop-game {
            background:linear-gradient(90deg, rgba(96,125,139,.58), rgba(69,90,100,.22))!important;
            outline:2px solid #78909c;
            box-shadow:inset 7px 0 0 #546e7a, 0 0 9px rgba(120,144,156,.72)!important;
        }
        li.tbp-football-away-orange > a > ul.pop-game {
            background:linear-gradient(90deg, rgba(255,140,0,.58), rgba(255,140,0,.22))!important;
            outline:2px solid #ff9800;
            box-shadow:inset 7px 0 0 #e87800, 0 0 9px rgba(255,152,0,.72)!important;
        }
        li.tbp-football-hockey-yellow > a > ul.pop-game {
            background:linear-gradient(90deg, rgba(255,215,0,.56), rgba(255,215,0,.22))!important;
            outline:2px solid #ffd700;
            box-shadow:inset 7px 0 0 #d4ad00, 0 0 9px rgba(255,215,0,.72)!important;
        }
        li.tbp-football-hockey-green > a > ul.pop-game {
            background:linear-gradient(90deg, rgba(40,167,69,.48), rgba(40,167,69,.2))!important;
            outline:2px solid #39d353;
            box-shadow:inset 7px 0 0 #28a745, 0 0 9px rgba(57,211,83,.75)!important;
        }
        li.tbp-football-hockey-moss > a > ul.pop-game {
            background:linear-gradient(90deg, rgba(103,112,48,.62), rgba(91,73,38,.28))!important;
            outline:2px solid #7f8840;
            box-shadow:inset 7px 0 0 #5f672c, 0 0 9px rgba(127,136,64,.72)!important;
        }
        li.tbp-football-hockey-ot-orange > a > ul.pop-game {
            background:linear-gradient(90deg, rgba(255,183,77,.58), rgba(255,183,77,.22))!important;
            outline:2px solid #ffb74d;
            box-shadow:inset 7px 0 0 #f29b38, 0 0 9px rgba(255,183,77,.72)!important;
        }
        li.tbp-football-hockey-ot-olive > a > ul.pop-game {
            background:linear-gradient(90deg, rgba(128,145,55,.58), rgba(128,145,55,.22))!important;
            outline:2px solid #9aaa52;
            box-shadow:inset 7px 0 0 #74852e, 0 0 9px rgba(154,170,82,.72)!important;
        }
        li.tbp-football-match > a > ul.pop-game .matchName,
        li.tbp-football-match > a > ul.pop-game .team-names { font-weight:700!important; }
        li.tbp-football-bookmarked > a > ul.pop-game { outline:3px solid #ffd54f!important; outline-offset:-3px!important; }
        ul.pop-game.tbp-bookmark-host { position:relative!important; }
        .tbp-football-badge { display:inline-block; margin-left:7px; padding:2px 5px; border-radius:3px; background:#28a745; color:#fff; font-size:10px; font-weight:bold; vertical-align:middle; }
        .tbp-football-badge-home-yellow { background:#d4ad00; color:#171300; }
        .tbp-football-badge-home-lime { background:#7fb52c; color:#101500; }
        .tbp-football-badge-home-olive { background:#8a8f22; color:#fff; }
        .tbp-football-badge-home-minus-one { background:#546e7a; color:#fff; }
        .tbp-football-badge-away-orange { background:#e87800; color:#fff; }
        .tbp-football-badge-hockey-yellow { background:#d4ad00; color:#171300; }
        .tbp-football-badge-hockey-green { background:#28a745; color:#fff; }
        .tbp-football-badge-hockey-moss { background:#5f672c; color:#fff; }
        .tbp-football-badge-hockey-ot-orange { background:#f29b38; color:#261500; }
        .tbp-football-badge-hockey-ot-olive { background:#74852e; color:#fff; }
        .tbp-football-bookmark-toggle { position:absolute; top:50%; right:62px; z-index:8; transform:translateY(-50%); display:flex; align-items:center; justify-content:center; min-width:46px; min-height:28px; padding:3px 6px; border:1px solid #c49a00; border-radius:5px; background:#332b0d; color:#ffd54f; font-size:10px; font-weight:900; line-height:1.1; cursor:pointer; touch-action:manipulation; box-sizing:border-box; }
        .tbp-football-bookmark-toggle.saved { background:#ffd54f; color:#241d00; border-color:#ffe082; box-shadow:0 0 7px rgba(255,213,79,.85); }
        .tbp-football-bookmark-count { padding:2px 5px; border:1px solid #8c7200; border-radius:3px; background:#332b0d; color:#ffd54f; font-size:9px; font-weight:900; white-space:nowrap; }
        .tbp-football-market-math-line { display:block; width:fit-content; max-width:100%; margin-top:3px; padding:2px 5px; border-radius:3px; color:#fff; font-size:9px; font-weight:800; line-height:1.35; white-space:normal; }
        .tbp-football-market-math-guaranteed { background:#087e8b; box-shadow:0 0 6px rgba(110,247,255,.7); }
        .tbp-football-market-math-anomaly { background:#70439b; }
        .tbp-football-market-math-danger { background:#a52b2b; }
        .tbp-odds-delta { display:inline-block!important; position:static!important; float:none!important; width:auto!important; height:auto!important; min-width:0!important; min-height:0!important; margin:0 0 0 6px!important; padding:2px 5px!important; border-radius:3px; color:#fff!important; font-size:10px!important; font-weight:bold; line-height:1.3!important; white-space:nowrap!important; text-indent:0!important; vertical-align:middle; pointer-events:none; }
        .tbp-odds-delta-up { background:#28a745; }
        .tbp-odds-delta-down { background:#d9534f; }
        .tbp-odds-delta::after { content:attr(data-delta-text); }
        .tbp-odds-change-strip { display:none; padding:6px 10px; background:#172633; border-bottom:1px solid #3b82a8; color:#d9effb; font-size:10px; line-height:1.35; }
        .tbp-odds-change-strip.visible { display:block; }
        .tbp-capture-btn { padding:3px 8px; min-width:auto; font-size:10px; }
    `;

    const styleSheet = document.createElement('style');
    styleSheet.innerText = styles;
    if (document.head) document.head.appendChild(styleSheet);

    const container = document.createElement('div');
    container.id = 'tbp-container';
    if (document.body) document.body.appendChild(container);

    function ensurePanelMounted() {
        if (!styleSheet.isConnected && document.head) document.head.appendChild(styleSheet);
        if (!container.isConnected && document.body) document.body.appendChild(container);
    }

    let panelMountObserver = null;

    function startPanelMountObserver() {
        if (panelMountObserver || !document.documentElement) return;
        panelMountObserver = new MutationObserver(() => {
            if (!styleSheet.isConnected || !container.isConnected) ensurePanelMounted();
            if (chainAssistantEnabled && !chainContainer.isConnected) ensureChainContainerMounted();
            if (trainingAssistantEnabled && !trainingContainer.isConnected) ensureTrainingContainerMounted();
        });
        panelMountObserver.observe(document.documentElement, { childList: true, subtree: true });
    }

    function saveData() {
        localStorage.setItem('tbp_api_key', apiKey);
        localStorage.setItem('tbp_scan_mode', scanMode);
        localStorage.setItem('tbp_scan_start_date', scanStartDate);
        localStorage.setItem('tbp_max_pages', maxPages);
        localStorage.setItem('tbp_active_tab', activeTab);
        localStorage.setItem('tbp_open_tab_enabled', JSON.stringify(openTabEnabled));
        localStorage.setItem('tbp_goals_feature_enabled', JSON.stringify(goalsFeatureEnabled));
        localStorage.setItem('tbp_budget_enabled', JSON.stringify(budgetFeatureEnabled));
        localStorage.setItem('tbp_budget_auto_refresh', JSON.stringify(budgetAutoRefresh));
        localStorage.setItem('tbp_goals_api_key', goalsApiKey);
        localStorage.setItem('tbp_goals_targets', JSON.stringify(goalsTargets));
        localStorage.setItem('tbp_minimized', JSON.stringify(isMinimized));
        localStorage.setItem('tbp_show_debug', JSON.stringify(showDebug));
        localStorage.setItem('tbp_football_scan_enabled', JSON.stringify(footballScanEnabled));
        localStorage.setItem('tbp_football_odds_history_enabled', JSON.stringify(footballOddsHistoryEnabled));
        localStorage.setItem('tbp_guided_football_review_enabled', JSON.stringify(guidedFootballReviewEnabled));
        localStorage.setItem('tbp_football_score_enabled', JSON.stringify(footballScoreEnabled));
        localStorage.setItem('tbp_football_score_api_key', footballScoreApiKey);
        localStorage.setItem('tbp_football_score_provider', footballScoreProvider);
        localStorage.setItem('tbp_football_auto_score_enabled', JSON.stringify(footballAutoScoreEnabled));
        localStorage.setItem('tbp_football_score_day_start_hour', String(footballScoreDayStartHour));
        localStorage.setItem('tbp_batch_feature_enabled', JSON.stringify(batchFeatureEnabled));
        localStorage.setItem('tbp_loan_feature_enabled', JSON.stringify(loanFeatureEnabled));
        localStorage.setItem('tbp_selected_loan_id', selectedLoanId);
        localStorage.setItem('tbp_football_stats_expanded', JSON.stringify(footballStatsExpanded));
        localStorage.setItem('tbp_hockey_stats_expanded', JSON.stringify(hockeyStatsExpanded));
        localStorage.setItem('tbp_chain_assistant_enabled', JSON.stringify(chainAssistantEnabled));
        localStorage.setItem('tbp_training_assistant_enabled', JSON.stringify(trainingAssistantEnabled));
        localStorage.setItem('tbp_batches', JSON.stringify(batches));
        localStorage.setItem('tbp_selected_batch_id', selectedBatchId);
    }

    function money(n) {
        return '$' + Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 0 });
    }

    function num(n) {
        return Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
    }

    function openCacheDb() {
        return new Promise((resolve, reject) => {
            const request = indexedDB.open(CACHE_DB_NAME, CACHE_DB_VERSION);

            request.onupgradeneeded = () => {
                const db = request.result;
                const store = db.createObjectStore(CACHE_STORE_NAME, { keyPath: 'cacheId' });
                store.createIndex('owner', 'owner', { unique: false });
            };

            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    }

    async function getCacheOwner() {
        if (!apiKey) return '';

        const bytes = new TextEncoder().encode(apiKey);
        const digest = await crypto.subtle.digest('SHA-256', bytes);
        return Array.from(new Uint8Array(digest))
            .slice(0, 12)
            .map(value => value.toString(16).padStart(2, '0'))
            .join('');
    }

    async function loadCachedLogs() {
        const owner = await getCacheOwner();
        if (!owner) return [];

        const db = await openCacheDb();
        try {
            return await new Promise((resolve, reject) => {
                const request = db
                    .transaction(CACHE_STORE_NAME, 'readonly')
                    .objectStore(CACHE_STORE_NAME)
                    .index('owner')
                    .getAll(owner);

                request.onsuccess = () => resolve(request.result
                    .filter(item => !item.recordType)
                    .map(({ cacheId, owner: ignored, ...log }) => log));
                request.onerror = () => reject(request.error);
            });
        } finally {
            db.close();
        }
    }

    async function storeCachedLogs(logs) {
        if (!logs.length) return;

        const owner = await getCacheOwner();
        if (!owner) return;

        const db = await openCacheDb();
        try {
            await new Promise((resolve, reject) => {
                const transaction = db.transaction(CACHE_STORE_NAME, 'readwrite');
                const store = transaction.objectStore(CACHE_STORE_NAME);

                logs.forEach(log => store.put({ ...log, owner, cacheId: `${owner}:${log.id}` }));
                transaction.oncomplete = () => resolve();
                transaction.onerror = () => reject(transaction.error);
                transaction.onabort = () => reject(transaction.error);
            });
        } finally {
            db.close();
        }
    }

    function delay(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    async function acquireTornApiRequestSlot() {
        while (true) {
            const now = Date.now();
            let recent = [];
            try {
                const parsed = JSON.parse(localStorage.getItem(TORN_API_RATE_LEDGER_KEY) || '[]');
                recent = (Array.isArray(parsed) ? parsed : [])
                    .map(Number)
                    .filter(timestamp => Number.isFinite(timestamp) && now - timestamp < TORN_API_RATE_WINDOW_MS)
                    .sort((a, b) => a - b);
            } catch {}

            if (recent.length < TORN_API_SAFE_REQUEST_LIMIT) {
                recent.push(now);
                try { localStorage.setItem(TORN_API_RATE_LEDGER_KEY, JSON.stringify(recent)); } catch {}
                return;
            }

            await delay(Math.max(250, recent[0] + TORN_API_RATE_WINDOW_MS - now + 100));
        }
    }

    function utcDateKey(value = Date.now()) {
        return new Date(value).toISOString().slice(0, 10);
    }

    function loadFootballScoreUsage() {
        const today = utcDateKey();
        try {
            const stored = JSON.parse(localStorage.getItem(FOOTBALL_SCORE_USAGE_KEY) || '{}');
            if (stored.date === today) {
                const limit = Math.max(1, Number(stored.limit || FOOTBALL_SCORE_DAILY_LIMIT));
                const used = Math.max(0, Number(stored.used || 0));
                return { ...stored, date: today, limit, used, remaining: Math.max(0, Number.isFinite(Number(stored.remaining)) ? Number(stored.remaining) : limit - used) };
            }
        } catch {
            // Start a clean counter if local storage was incomplete.
        }
        return { date: today, limit: FOOTBALL_SCORE_DAILY_LIMIT, used: 0, remaining: FOOTBALL_SCORE_DAILY_LIMIT, lastRequestAt: 0 };
    }

    function saveFootballScoreUsage(usage) {
        localStorage.setItem(FOOTBALL_SCORE_USAGE_KEY, JSON.stringify(usage));
        return usage;
    }

    function parseResponseHeaders(rawHeaders) {
        const headers = {};
        String(rawHeaders || '').split(/\r?\n/).forEach(line => {
            const separator = line.indexOf(':');
            if (separator < 1) return;
            headers[line.slice(0, separator).trim().toLowerCase()] = line.slice(separator + 1).trim();
        });
        return headers;
    }

    function countFootballScoreRequest(rawHeaders = '') {
        const usage = loadFootballScoreUsage();
        const headers = parseResponseHeaders(rawHeaders);
        const headerLimit = Number(headers['x-ratelimit-requests-limit']);
        const headerRemaining = Number(headers['x-ratelimit-requests-remaining']);
        if (Number.isFinite(headerLimit) && headerLimit > 0) usage.limit = headerLimit;
        if (Number.isFinite(headerRemaining) && headerRemaining >= 0) {
            usage.remaining = headerRemaining;
            usage.used = Math.max(0, usage.limit - headerRemaining);
            usage.source = 'provider';
        } else {
            usage.used += 1;
            usage.remaining = Math.max(0, usage.limit - usage.used);
            usage.source = 'local';
        }
        usage.lastRequestAt = Date.now();
        return saveFootballScoreUsage(usage);
    }

    function loadFootballScoreCache() {
        try {
            const parsed = JSON.parse(localStorage.getItem(FOOTBALL_SCORE_CACHE_KEY) || '{}');
            return parsed && typeof parsed === 'object' ? parsed : {};
        } catch {
            return {};
        }
    }

    async function loadIndexedManualBetLinks() {
        const owner = await getCacheOwner();
        if (!owner) return {};
        const db = await openCacheDb();
        try {
            return await new Promise((resolve, reject) => {
                const request = db
                    .transaction(CACHE_STORE_NAME, 'readonly')
                    .objectStore(CACHE_STORE_NAME)
                    .get(`${owner}:manual-bet-links`);
                request.onsuccess = () => resolve(request.result?.links || {});
                request.onerror = () => reject(request.error);
            });
        } finally {
            db.close();
        }
    }

    async function storeIndexedManualBetLinks(links) {
        const owner = await getCacheOwner();
        if (!owner) return;
        const db = await openCacheDb();
        try {
            await new Promise((resolve, reject) => {
                const transaction = db.transaction(CACHE_STORE_NAME, 'readwrite');
                transaction.objectStore(CACHE_STORE_NAME).put({
                    cacheId: `${owner}:manual-bet-links`,
                    owner,
                    recordType: 'manual-bet-links',
                    links,
                    updatedAt: Date.now()
                });
                transaction.oncomplete = () => resolve();
                transaction.onerror = () => reject(transaction.error);
                transaction.onabort = () => reject(transaction.error);
            });
        } finally {
            db.close();
        }
    }

    async function loadIndexedLoanLedger() {
        const owner = await getCacheOwner();
        if (!owner) return normalizeLoanLedger(null);
        const db = await openCacheDb();
        try {
            return await new Promise((resolve, reject) => {
                const request = db
                    .transaction(CACHE_STORE_NAME, 'readonly')
                    .objectStore(CACHE_STORE_NAME)
                    .get(`${owner}:loan-ledger`);
                request.onsuccess = () => {
                    const ledger = request.result?.ledger;
                    resolve(normalizeLoanLedger(ledger));
                };
                request.onerror = () => reject(request.error);
            });
        } finally {
            db.close();
        }
    }

    async function storeIndexedLoanLedger(ledger) {
        const owner = await getCacheOwner();
        if (!owner) throw new Error('A Torn API key is required to save the loan ledger.');
        const db = await openCacheDb();
        try {
            await new Promise((resolve, reject) => {
                const transaction = db.transaction(CACHE_STORE_NAME, 'readwrite');
                transaction.objectStore(CACHE_STORE_NAME).put({
                    cacheId: `${owner}:loan-ledger`,
                    owner,
                    recordType: 'loan-ledger',
                    ledger,
                    updatedAt: Date.now()
                });
                transaction.oncomplete = () => resolve();
                transaction.onerror = () => reject(transaction.error);
                transaction.onabort = () => reject(transaction.error);
            });
        } finally {
            db.close();
        }
    }

    function saveFootballScoreCache(cache) {
        const limited = Object.entries(cache)
            .sort((a, b) => Number(b[1]?.cachedAt || 0) - Number(a[1]?.cachedAt || 0))
            .slice(0, 30);
        localStorage.setItem(FOOTBALL_SCORE_CACHE_KEY, JSON.stringify(Object.fromEntries(limited)));
    }

    function loadFootballScoreMatches() {
        try {
            const parsed = JSON.parse(localStorage.getItem(FOOTBALL_SCORE_MATCHES_KEY) || '{}');
            return parsed && typeof parsed === 'object' ? parsed : {};
        } catch {
            return {};
        }
    }

    function saveFootballScoreMatches(matches) {
        const limited = Object.entries(matches)
            .sort((a, b) => Math.max(Number(b[1]?.checkedAt || 0), Number(b[1]?.restoredAt || 0)) - Math.max(Number(a[1]?.checkedAt || 0), Number(a[1]?.restoredAt || 0)))
            .slice(0, 300);
        localStorage.setItem(FOOTBALL_SCORE_MATCHES_KEY, JSON.stringify(Object.fromEntries(limited)));
    }

    function findFootballScoreForBet(bet, matches = loadFootballScoreMatches()) {
        const betId = String(bet?.id || '');
        if (betId && matches[betId]) return matches[betId];
        const fixture = bet?.fixture || {};
        const gameId = String(fixture.gameId || '');
        const homeTeam = fixture.homeTeam || '';
        const awayTeam = fixture.awayTeam || '';
        const kickoff = Number(fixture.startTimestamp || 0);
        const candidates = Object.values(matches).filter(score => {
            if (!score || typeof score !== 'object') return false;
            if (gameId && String(score.tornGameId || '') === gameId) return true;
            if (!homeTeam || !awayTeam || !score.homeTeam || !score.awayTeam) return false;
            const teamsMatch = scoreTeamSimilarity(homeTeam, score.homeTeam) >= 0.82
                && scoreTeamSimilarity(awayTeam, score.awayTeam) >= 0.82;
            const scoreKickoff = Number(score.kickoff || 0);
            return teamsMatch && (!kickoff || !scoreKickoff || Math.abs(kickoff - scoreKickoff) <= 6 * 60 * 60 * 1000);
        }).sort((a, b) => {
            const aGame = gameId && String(a.tornGameId || '') === gameId ? 1 : 0;
            const bGame = gameId && String(b.tornGameId || '') === gameId ? 1 : 0;
            return bGame - aGame || Number(b.checkedAt || 0) - Number(a.checkedAt || 0);
        });
        return candidates[0] || null;
    }

    function restoreFootballScoresForOpenBets(matches = loadFootballScoreMatches()) {
        let changed = false;
        openBets.forEach(bet => {
            const betId = String(bet.id);
            if (matches[betId]) return;
            const score = findFootballScoreForBet(bet, matches);
            if (!score) return;
            matches[betId] = {
                ...score,
                tornGameId: score.tornGameId || bet.fixture?.gameId || '',
                restoredAt: Date.now()
            };
            changed = true;
        });
        if (changed) saveFootballScoreMatches(matches);
        return matches;
    }

    function normalizeScoreTeamName(value) {
        return String(value || '')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .replace(/\b(fc|cf|sc|afc|club|fk|bk|ac|cd)\b/g, ' ')
            .replace(/[^a-z0-9]+/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
    }

    function scoreTeamSimilarity(left, right) {
        const a = normalizeScoreTeamName(left);
        const b = normalizeScoreTeamName(right);
        if (!a || !b) return 0;
        if (a === b) return 1;
        if (a.includes(b) || b.includes(a)) return Math.min(a.length, b.length) / Math.max(a.length, b.length);
        const aTokens = new Set(a.split(' '));
        const bTokens = new Set(b.split(' '));
        const intersection = [...aTokens].filter(token => bTokens.has(token)).length;
        return intersection / Math.max(aTokens.size, bTokens.size);
    }

    function loadSportsDbRequestTimes(now = Date.now()) {
        try {
            const parsed = JSON.parse(localStorage.getItem(SPORTSDB_REQUEST_TIMES_KEY) || '[]');
            return (Array.isArray(parsed) ? parsed : [])
                .map(Number)
                .filter(timestamp => now - timestamp < 60 * 1000)
                .sort((a, b) => a - b);
        } catch {
            return [];
        }
    }

    function getSportsDbUsage() {
        const requests = loadSportsDbRequestTimes();
        localStorage.setItem(SPORTSDB_REQUEST_TIMES_KEY, JSON.stringify(requests));
        return {
            used: requests.length,
            remaining: Math.max(0, SPORTSDB_MINUTE_LIMIT - requests.length),
            limit: SPORTSDB_MINUTE_LIMIT,
            oldestAt: requests[0] || 0
        };
    }

    function countSportsDbRequest() {
        const requests = loadSportsDbRequestTimes();
        requests.push(Date.now());
        localStorage.setItem(SPORTSDB_REQUEST_TIMES_KEY, JSON.stringify(requests));
        return getSportsDbUsage();
    }

    async function waitForSportsDbSlot() {
        const usage = getSportsDbUsage();
        if (usage.remaining <= 0 && usage.oldestAt) {
            await delay(Math.max(100, 60 * 1000 - (Date.now() - usage.oldestAt) + 150));
        }
    }

    function sportsDbFixtureCacheKey(fixture, dateKey) {
        return `sportsdb:${dateKey}:${normalizeScoreTeamName(fixture.homeTeam)}:${normalizeScoreTeamName(fixture.awayTeam)}`;
    }

    function requestSportsDbFixture(fixture, dateKey) {
        return new Promise(resolve => {
            const eventName = `${fixture.homeTeam}_vs_${fixture.awayTeam}`.replace(/\s+/g, '_');
            const url = `https://www.thesportsdb.com/api/v1/json/123/searchevents.php?e=${encodeURIComponent(eventName)}&d=${encodeURIComponent(dateKey)}`;
            GM_xmlhttpRequest({
                method: 'GET',
                url,
                onload: res => {
                    countSportsDbRequest();
                    try {
                        const data = JSON.parse(res.responseText);
                        resolve({ error: null, events: Array.isArray(data.event) ? data.event : Array.isArray(data.events) ? data.events : [] });
                    } catch {
                        resolve({ error: 'Could not read TheSportsDB response.', events: [] });
                    }
                },
                onerror: () => {
                    countSportsDbRequest();
                    resolve({ error: 'Could not reach TheSportsDB.', events: [] });
                }
            });
        });
    }

    function sportsDbEventTimestamp(event) {
        const raw = String(event.strTimestamp || '').trim();
        const usTimestamp = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i);
        if (usTimestamp) {
            let hour = Number(usTimestamp[4]);
            const meridiem = String(usTimestamp[7] || '').toUpperCase();
            if (meridiem === 'PM' && hour < 12) hour += 12;
            if (meridiem === 'AM' && hour === 12) hour = 0;
            return Date.UTC(Number(usTimestamp[3]), Number(usTimestamp[1]) - 1, Number(usTimestamp[2]), hour, Number(usTimestamp[5]), Number(usTimestamp[6] || 0));
        }
        const combined = Date.parse(`${event.dateEvent || ''}T${event.strTime || '00:00:00'}Z`);
        return Number.isFinite(combined) ? combined : 0;
    }

    function findSportsDbEvent(fixture, events) {
        return events.map(event => {
            const homeSimilarity = scoreTeamSimilarity(fixture.homeTeam, event.strHomeTeam);
            const awaySimilarity = scoreTeamSimilarity(fixture.awayTeam, event.strAwayTeam);
            return { event, homeSimilarity, awaySimilarity, confidence: (homeSimilarity + awaySimilarity) / 2 };
        }).filter(candidate => candidate.homeSimilarity >= 0.72 && candidate.awaySimilarity >= 0.72 && candidate.confidence >= 0.82)
            .sort((a, b) => b.confidence - a.confidence)[0] || null;
    }

    function isFinalFootballStatus(status) {
        return ['FT', 'AET', 'AP', 'PEN', 'AW', 'FINISHED', 'MATCH FINISHED'].includes(String(status || '').toUpperCase());
    }

    async function getSportsDbEventForFixture(fixture, dateKey) {
        const cache = loadFootballScoreCache();
        const cacheKey = sportsDbFixtureCacheKey(fixture, dateKey);
        const cached = cache[cacheKey];
        const cachedFinal = isFinalFootballStatus(cached?.match?.event?.strStatus);
        if (cached && (cachedFinal || Date.now() - Number(cached.cachedAt || 0) < FOOTBALL_SCORE_CACHE_MS)) {
            return { ...cached.match, cached: true };
        }
        await waitForSportsDbSlot();
        const result = await requestSportsDbFixture(fixture, dateKey);
        if (result.error) return { error: result.error, event: null, cached: false };
        const match = findSportsDbEvent(fixture, result.events);
        const stored = { error: null, event: match?.event || null, confidence: Number(match?.confidence || 0), cached: false };
        cache[cacheKey] = { cachedAt: Date.now(), match: stored };
        saveFootballScoreCache(cache);
        return stored;
    }

    async function checkOpenBetScoresSportsDb(namedBets) {
        const reviewedByGameId = new Map(loadFootballFixtureRecords()
            .filter(fixture => (fixture.sport || 'football') === 'football')
            .map(fixture => [String(fixture.gameId), fixture]));
        const today = utcDateKey();
        const scoreMatches = loadFootballScoreMatches();
        let matched = 0;
        let unmatched = 0;
        let requests = 0;
        let cacheHits = 0;
        let firstError = '';

        for (let index = 0; index < namedBets.length; index++) {
            const bet = namedBets[index];
            const fixture = { ...(reviewedByGameId.get(String(bet.fixture.gameId)) || {}), ...bet.fixture };
            const dateKey = fixture.startTimestamp ? utcDateKey(fixture.startTimestamp) : today;
            const result = await getSportsDbEventForFixture(fixture, dateKey);
            if (result.error) {
                firstError ||= result.error;
                continue;
            }
            if (result.cached) cacheHits++;
            else requests++;
            if (!result.event) {
                scoreMatches[String(bet.id)] = {
                    provider: 'sportsdb',
                    tornGameId: fixture.gameId || '',
                    homeTeam: fixture.homeTeam,
                    awayTeam: fixture.awayTeam,
                    homeGoals: null,
                    awayGoals: null,
                    statusShort: 'No API match',
                    statusLong: 'No API match',
                    kickoff: Number(fixture.startTimestamp || 0),
                    unmatched: true,
                    checkedAt: Date.now()
                };
                unmatched++;
                continue;
            }
            const event = result.event;
            scoreMatches[String(bet.id)] = {
                provider: 'sportsdb',
                tornGameId: fixture.gameId || '',
                providerFixtureId: event.idEvent,
                homeTeam: event.strHomeTeam || fixture.homeTeam,
                awayTeam: event.strAwayTeam || fixture.awayTeam,
                homeGoals: event.intHomeScore === '' || event.intHomeScore === null || event.intHomeScore === undefined ? null : Number(event.intHomeScore),
                awayGoals: event.intAwayScore === '' || event.intAwayScore === null || event.intAwayScore === undefined ? null : Number(event.intAwayScore),
                statusShort: event.strStatus || '',
                statusLong: event.strStatus || '',
                elapsed: event.strProgress || '',
                kickoff: sportsDbEventTimestamp(event),
                confidence: result.confidence,
                checkedAt: Date.now()
            };
            matched++;
            if (index < namedBets.length - 1 && !result.cached) await delay(SPORTSDB_MIN_REQUEST_GAP_MS);
        }
        saveFootballScoreMatches(scoreMatches);
        const usage = getSportsDbUsage();
        lastLoadStatus = `TheSportsDB: ${matched} matched, ${unmatched} unmatched of ${namedBets.length}; ${requests} request${requests === 1 ? '' : 's'}, ${cacheHits} cached. ${usage.remaining}/${usage.limit} calls remain this minute.`;
        if (firstError) alert(firstError);
    }

    function requestFootballFixtures(dateKey) {
        return new Promise(resolve => {
            GM_xmlhttpRequest({
                method: 'GET',
                url: `https://v3.football.api-sports.io/fixtures?date=${encodeURIComponent(dateKey)}&timezone=UTC`,
                headers: { 'x-apisports-key': footballScoreApiKey },
                onload: res => {
                    const usage = countFootballScoreRequest(res.responseHeaders);
                    try {
                        const data = JSON.parse(res.responseText);
                        const providerError = data.errors && (Array.isArray(data.errors) ? data.errors.length : Object.keys(data.errors).length);
                        if (res.status < 200 || res.status >= 300 || providerError) {
                            resolve({ error: `Score API error (${res.status || 'response'}). Check the key and account quota.`, fixtures: [], usage });
                            return;
                        }
                        resolve({ error: null, fixtures: Array.isArray(data.response) ? data.response : [], usage });
                    } catch {
                        resolve({ error: 'Could not read the score API response.', fixtures: [], usage });
                    }
                },
                onerror: () => {
                    const usage = countFootballScoreRequest();
                    resolve({ error: 'Could not reach the score API.', fixtures: [], usage });
                }
            });
        });
    }

    function requestFootballFixtureById(fixtureId) {
        return new Promise(resolve => {
            GM_xmlhttpRequest({
                method: 'GET',
                url: `https://v3.football.api-sports.io/fixtures?id=${encodeURIComponent(fixtureId)}`,
                headers: { 'x-apisports-key': footballScoreApiKey },
                onload: res => {
                    const usage = countFootballScoreRequest(res.responseHeaders);
                    try {
                        const data = JSON.parse(res.responseText);
                        const providerError = data.errors && (Array.isArray(data.errors) ? data.errors.length : Object.keys(data.errors).length);
                        if (res.status < 200 || res.status >= 300 || providerError) {
                            resolve({ error: `Score API error (${res.status || 'response'}). Check the key and account quota.`, fixture: null, usage });
                            return;
                        }
                        resolve({ error: null, fixture: Array.isArray(data.response) ? data.response[0] || null : null, usage });
                    } catch {
                        resolve({ error: 'Could not read the score API response.', fixture: null, usage });
                    }
                },
                onerror: () => {
                    const usage = countFootballScoreRequest();
                    resolve({ error: 'Could not reach the score API.', fixture: null, usage });
                }
            });
        });
    }

    function apiFootballScoreRecord(provider, fallback = {}, confidence = 0) {
        return {
            provider: 'api-football',
            tornGameId: fallback.tornGameId || fallback.gameId || '',
            providerFixtureId: provider.fixture?.id || fallback.providerFixtureId,
            homeTeam: provider.teams?.home?.name || fallback.homeTeam || '',
            awayTeam: provider.teams?.away?.name || fallback.awayTeam || '',
            homeGoals: provider.goals?.home,
            awayGoals: provider.goals?.away,
            statusShort: provider.fixture?.status?.short || '',
            statusLong: provider.fixture?.status?.long || '',
            elapsed: provider.fixture?.status?.elapsed,
            kickoff: Number(provider.fixture?.timestamp || 0) * 1000 || Number(fallback.kickoff || 0),
            confidence: Number(confidence || fallback.confidence || 0),
            checkedAt: Date.now()
        };
    }

    async function getFootballFixturesForDate(dateKey) {
        const cache = loadFootballScoreCache();
        const cached = cache[dateKey];
        if (cached && Date.now() - Number(cached.cachedAt || 0) < FOOTBALL_SCORE_CACHE_MS) {
            return { fixtures: cached.fixtures || [], cached: true, error: null };
        }
        if (loadFootballScoreUsage().remaining <= 0) {
            return { fixtures: [], cached: false, error: 'The daily score request allowance is exhausted.' };
        }
        const result = await requestFootballFixtures(dateKey);
        if (!result.error) {
            cache[dateKey] = { cachedAt: Date.now(), fixtures: result.fixtures };
            saveFootballScoreCache(cache);
        }
        return { ...result, cached: false };
    }

    function findProviderFixture(fixture, providerFixtures) {
        const kickoff = Number(fixture.startTimestamp || 0);
        const candidates = providerFixtures.map(provider => {
            const homeSimilarity = scoreTeamSimilarity(fixture.homeTeam, provider.teams?.home?.name);
            const awaySimilarity = scoreTeamSimilarity(fixture.awayTeam, provider.teams?.away?.name);
            const providerKickoff = Number(provider.fixture?.timestamp || 0) * 1000;
            const timeGap = kickoff && providerKickoff ? Math.abs(kickoff - providerKickoff) : 0;
            return { provider, homeSimilarity, awaySimilarity, timeGap, confidence: (homeSimilarity + awaySimilarity) / 2 };
        }).filter(candidate =>
            candidate.homeSimilarity >= 0.72
            && candidate.awaySimilarity >= 0.72
            && candidate.confidence >= 0.82
            && (!kickoff || candidate.timeGap <= 6 * 60 * 60 * 1000)
        ).sort((a, b) => b.confidence - a.confidence || a.timeGap - b.timeGap);
        if (!candidates.length) return null;
        if (candidates.length > 1 && candidates[0].confidence - candidates[1].confidence < 0.08) return null;
        return candidates[0];
    }

    async function checkOpenBetScoresApiFootball(namedBets) {
        if (!footballScoreApiKey) {
            alert('Add an API-Football key in Settings first.');
            return;
        }
        const reviewedByGameId = new Map(loadFootballFixtureRecords()
            .filter(fixture => (fixture.sport || 'football') === 'football')
            .map(fixture => [String(fixture.gameId), fixture]));
        const fixtures = namedBets.map(bet => ({
            bet,
            fixture: { ...(reviewedByGameId.get(String(bet.fixture.gameId)) || {}), ...bet.fixture }
        }));
        const today = utcDateKey();
        const dates = [...new Set(fixtures.map(entry => entry.fixture.startTimestamp ? utcDateKey(entry.fixture.startTimestamp) : today))];
        const fixturesByDate = {};
        let requests = 0;
        let cacheHits = 0;
        for (const dateKey of dates) {
            const result = await getFootballFixturesForDate(dateKey);
            if (result.error) {
                alert(result.error);
                break;
            }
            fixturesByDate[dateKey] = result.fixtures;
            if (result.cached) cacheHits++;
            else requests++;
        }
        const scoreMatches = loadFootballScoreMatches();
        let matched = 0;
        let unmatched = 0;
        fixtures.forEach(({ bet, fixture }) => {
            const dateKey = fixture.startTimestamp ? utcDateKey(fixture.startTimestamp) : today;
            const candidate = findProviderFixture(fixture, fixturesByDate[dateKey] || []);
            if (!candidate) {
                scoreMatches[String(bet.id)] = {
                    provider: 'api-football',
                    tornGameId: fixture.gameId || '',
                    homeTeam: fixture.homeTeam,
                    awayTeam: fixture.awayTeam,
                    homeGoals: null,
                    awayGoals: null,
                    statusShort: 'No API match',
                    statusLong: 'No API match',
                    kickoff: Number(fixture.startTimestamp || 0),
                    unmatched: true,
                    checkedAt: Date.now()
                };
                unmatched++;
                return;
            }
            const provider = candidate.provider;
            scoreMatches[String(bet.id)] = apiFootballScoreRecord(provider, fixture, candidate.confidence);
            matched++;
        });
        saveFootballScoreMatches(scoreMatches);
        lastLoadStatus = `API-Football: ${matched} matched, ${unmatched} unmatched of ${namedBets.length}; ${requests} request${requests === 1 ? '' : 's'}, ${cacheHits} cached date${cacheHits === 1 ? '' : 's'}.`;
        scheduleFootballAutoScores(FOOTBALL_AUTO_SCORE_INTERVAL_MS);
    }

    function isAutoScoreTerminalStatus(status) {
        return ['FT', 'AET', 'AP', 'PEN', 'AW', 'ABD', 'CANC', 'PST', 'WO'].includes(String(status || '').toUpperCase());
    }

    function isFootballFixtureInActiveWindow(score, now = Date.now()) {
        if (!score || score.unmatched || isAutoScoreTerminalStatus(score.statusShort)) return false;
        const kickoff = Number(score.kickoff || 0);
        if (!kickoff || now < kickoff || now - kickoff > FOOTBALL_ACTIVE_FIXTURE_WINDOW_MS) return false;
        return true;
    }

    function getActiveApiFootballFixtures(now = Date.now()) {
        const scoreMatches = restoreFootballScoresForOpenBets(loadFootballScoreMatches());
        const byFixtureId = new Map();
        openBets.forEach(bet => {
            if ((bet.fixture?.sport || 'football') !== 'football') return;
            const betId = String(bet.id);
            const score = scoreMatches[betId];
            if (score?.provider !== 'api-football' || !score.providerFixtureId || !isFootballFixtureInActiveWindow(score, now)) return;
            const fixtureId = String(score.providerFixtureId);
            if (!byFixtureId.has(fixtureId)) byFixtureId.set(fixtureId, { fixtureId, betIds: [], score });
            byFixtureId.get(fixtureId).betIds.push(betId);
        });
        return Array.from(byFixtureId.values());
    }

    function nextLocalScoreDayStart(now = new Date()) {
        const start = new Date(now);
        start.setHours(footballScoreDayStartHour, 0, 0, 0);
        if (start.getTime() <= now.getTime()) start.setDate(start.getDate() + 1);
        return start.getTime();
    }

    function autoScoresAreConfigured() {
        return footballAutoScoreEnabled
            && footballScoreEnabled
            && footballScoreProvider === 'api-football'
            && Boolean(footballScoreApiKey);
    }

    function loadFootballAutoScoreAudit() {
        try {
            const parsed = JSON.parse(localStorage.getItem(FOOTBALL_AUTO_SCORE_AUDIT_KEY) || '[]');
            return Array.isArray(parsed) ? parsed : [];
        } catch {
            return [];
        }
    }

    function recordFootballAutoScoreAudit(entry) {
        const audit = loadFootballAutoScoreAudit();
        audit.push(entry);
        localStorage.setItem(FOOTBALL_AUTO_SCORE_AUDIT_KEY, JSON.stringify(audit.slice(-20)));
    }

    function scheduleFootballAutoScores(delayMs = 1000) {
        if (footballAutoScoreTimer) clearTimeout(footballAutoScoreTimer);
        footballAutoScoreTimer = null;
        footballAutoScoreNextAt = 0;
        if (!autoScoresAreConfigured()) return;

        const now = new Date();
        const todayStart = new Date(now);
        todayStart.setHours(footballScoreDayStartHour, 0, 0, 0);
        const waitMs = now < todayStart
            ? todayStart.getTime() - now.getTime()
            : Math.max(250, Number(delayMs || 0));
        footballAutoScoreNextAt = Date.now() + waitMs;
        footballAutoScoreTimer = setTimeout(runFootballAutoScoreCheck, waitMs);
    }

    async function runFootballAutoScoreCheck() {
        footballAutoScoreTimer = null;
        footballAutoScoreNextAt = 0;
        if (!autoScoresAreConfigured() || footballAutoScoreRunning) return;

        const now = new Date();
        if (now.getHours() < footballScoreDayStartHour) {
            const nextStart = nextLocalScoreDayStart(now);
            scheduleFootballAutoScores(nextStart - now.getTime());
            return;
        }

        const cycleStartedAt = now.getTime();
        const previousCycleAt = Number(localStorage.getItem(FOOTBALL_AUTO_SCORE_CYCLE_KEY) || 0);
        const remainingCycleWait = FOOTBALL_AUTO_SCORE_INTERVAL_MS - (cycleStartedAt - previousCycleAt);
        if (previousCycleAt && remainingCycleWait > 0) {
            scheduleFootballAutoScores(remainingCycleWait);
            return;
        }
        localStorage.setItem(FOOTBALL_AUTO_SCORE_CYCLE_KEY, String(cycleStartedAt));

        const activeFixtures = getActiveApiFootballFixtures(now.getTime());
        if (!activeFixtures.length) {
            recordFootballAutoScoreAudit({ cycleStartedAt, activeFixtures: 0, requests: 0, requestTimes: [] });
            scheduleFootballAutoScores(FOOTBALL_AUTO_SCORE_INTERVAL_MS);
            return;
        }

        footballAutoScoreRunning = true;
        const scoreMatches = loadFootballScoreMatches();
        let checked = 0;
        let firstError = '';
        const requestTimes = [];
        try {
            for (let index = 0; index < activeFixtures.length; index++) {
                if (loadFootballScoreUsage().remaining <= 0) {
                    firstError ||= 'The daily API-Football request allowance is exhausted.';
                    break;
                }
                const entry = activeFixtures[index];
                requestTimes.push(Date.now());
                const result = await requestFootballFixtureById(entry.fixtureId);
                if (result.error || !result.fixture) {
                    firstError ||= result.error || `API-Football returned no fixture for ${entry.fixtureId}.`;
                } else {
                    entry.betIds.forEach(betId => {
                        scoreMatches[betId] = apiFootballScoreRecord(result.fixture, scoreMatches[betId]);
                    });
                    checked++;
                }
                if (index < activeFixtures.length - 1) await delay(API_FOOTBALL_MIN_REQUEST_GAP_MS);
            }
            saveFootballScoreMatches(scoreMatches);
            const usage = loadFootballScoreUsage();
            recordFootballAutoScoreAudit({
                cycleStartedAt,
                activeFixtures: activeFixtures.length,
                requests: requestTimes.length,
                requestTimes
            });
            lastLoadStatus = firstError
                ? `Auto scores checked ${checked}/${activeFixtures.length} active game${activeFixtures.length === 1 ? '' : 's'}. ${firstError}`
                : `Auto scores checked ${checked} active game${checked === 1 ? '' : 's'}. ${usage.remaining}/${usage.limit} API-Football calls remain today.`;
        } finally {
            footballAutoScoreRunning = false;
            scheduleFootballAutoScores(FOOTBALL_AUTO_SCORE_INTERVAL_MS);
            if (!isMinimized && (activeTab === 'open' || activeTab === 'settings')) render();
        }
    }

    function footballAutoScoreStatusText() {
        if (!footballAutoScoreEnabled) return 'Automatic active-game checks are off.';
        if (footballScoreProvider !== 'api-football') return 'Automatic checks require API-Football as the selected provider.';
        if (!footballScoreApiKey) return 'Add an API-Football key to start automatic checks.';
        const activeCount = getActiveApiFootballFixtures().length;
        const nextText = footballAutoScoreNextAt ? new Date(footballAutoScoreNextAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : 'pending';
        const lastAudit = loadFootballAutoScoreAudit().slice(-1)[0];
        const lastText = lastAudit?.cycleStartedAt
            ? new Date(lastAudit.cycleStartedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })
            : 'none yet';
        return `${activeCount} active mapped game${activeCount === 1 ? '' : 's'} now. Last cycle: ${lastText}; next: ${nextText}.`;
    }

    function footballAutoScoreAuditText() {
        const lastAudit = loadFootballAutoScoreAudit().slice(-1)[0];
        if (!lastAudit) return 'No automatic cycle has run yet.';
        const requestTimes = Array.isArray(lastAudit.requestTimes) ? lastAudit.requestTimes : [];
        const times = requestTimes.map(timestamp => new Date(timestamp).toLocaleTimeString([], {
            hour: 'numeric', minute: '2-digit', second: '2-digit'
        }));
        return `${lastAudit.activeFixtures || 0} active fixture${lastAudit.activeFixtures === 1 ? '' : 's'}; ${lastAudit.requests || 0} request${lastAudit.requests === 1 ? '' : 's'}${times.length ? ` at ${times.join(', ')}` : ''}.`;
    }

    async function checkOpenBetScores() {
        if (!footballScoreEnabled) {
            alert('Enable Football scores in Settings first.');
            return;
        }
        const namedBets = openBets.filter(bet =>
            (bet.fixture?.sport || 'football') === 'football'
            && bet.fixture?.homeTeam
            && bet.fixture?.awayTeam
        );
        if (!namedBets.length) {
            alert('No named open Football bets are available to match.');
            return;
        }
        if (footballScoreProvider === 'sportsdb') {
            await checkOpenBetScoresSportsDb(namedBets);
            return;
        }
        await checkOpenBetScoresApiFootball(namedBets);
    }

    function formatFootballScore(score) {
        if (!score) return '';
        if (score.unmatched) return 'No API match';
        const status = score.statusShort || score.statusLong || 'Scheduled';
        const hasScore = score.homeGoals !== null && score.homeGoals !== undefined
            && score.awayGoals !== null && score.awayGoals !== undefined;
        return `${hasScore ? `${score.homeGoals}-${score.awayGoals} ` : ''}${status}`;
    }

    function footballDisplayClock(score, now = Date.now()) {
        const kickoff = Number(score?.kickoff || 0);
        if (!kickoff || now < kickoff) return { visible: false, text: '' };
        const status = String(score.statusShort || score.statusLong || '').toUpperCase();
        if (['CANC', 'PST', 'ABD', 'WO', 'AW'].includes(status)) return { visible: false, text: '' };
        if (['FT', 'AET', 'AP', 'PEN', 'FINISHED', 'MATCH FINISHED'].includes(status)) return { visible: true, text: status === 'MATCH FINISHED' ? 'FT' : status };
        if (status === 'HT' || /HALF\s*TIME/.test(status)) return { visible: true, text: 'HT' };

        const hasApiElapsed = score.elapsed !== null && score.elapsed !== undefined && score.elapsed !== '' && Number.isFinite(Number(score.elapsed));
        const apiElapsed = Number(score.elapsed);
        const checkedAt = Number(score.checkedAt || now);
        let minute = hasApiElapsed && apiElapsed >= 0
            ? apiElapsed + Math.max(0, Math.floor((now - checkedAt) / 60000))
            : Math.max(0, Math.floor((now - kickoff) / 60000));
        const phaseCap = ['1H', 'FIRST HALF'].includes(status) ? 45
            : ['2H', 'SECOND HALF'].includes(status) ? 90
                : ['ET', 'BT', 'P'].includes(status) ? 120 : 90;
        const beyondCap = minute > phaseCap;
        minute = Math.min(minute, phaseCap);
        return { visible: true, text: `${minute}${beyondCap ? '+' : ''}'` };
    }

    function footballClockSourceForBet(bet, score) {
        const fixtureKickoff = Number(bet?.fixture?.startTimestamp || 0);
        if (score) return { ...score, kickoff: Number(score.kickoff || fixtureKickoff) };
        return fixtureKickoff ? { kickoff: fixtureKickoff, checkedAt: fixtureKickoff, statusShort: '' } : null;
    }

    function refreshFootballDisplayClocks() {
        if (isMinimized || activeTab !== 'open') return;
        const matches = restoreFootballScoresForOpenBets(loadFootballScoreMatches());
        const betsById = new Map(openBets.map(bet => [String(bet.id), bet]));
        document.querySelectorAll('[data-tbp-football-clock-bet-id]').forEach(element => {
            const bet = betsById.get(element.dataset.tbpFootballClockBetId || '');
            const score = findFootballScoreForBet(bet, matches);
            const clock = footballDisplayClock(footballClockSourceForBet(bet, score));
            element.textContent = clock.visible ? ` ⚽ ${clock.text}` : '';
            element.style.display = clock.visible ? 'inline' : 'none';
        });
    }

    function startFootballDisplayClock() {
        if (footballDisplayClockTimer) return;
        footballDisplayClockTimer = setInterval(refreshFootballDisplayClocks, 15000);
    }

    function safeJson(value) {
        try {
            if (value === null || value === undefined) return '';
            if (typeof value === 'string') return value;
            return JSON.stringify(value, null, 2);
        } catch {
            return String(value);
        }
    }

    function deepText(value) {
        if (value === null || value === undefined) return '';
        if (typeof value === 'string') return value;
        if (typeof value === 'number' || typeof value === 'boolean') return String(value);
        if (Array.isArray(value)) return value.map(deepText).join(' ');
        if (typeof value === 'object') return Object.keys(value).map(k => `${k}: ${deepText(value[k])}`).join(' ');
        return String(value);
    }

    function localDateKey(date) {
        const y = date.getFullYear();
        const m = String(date.getMonth() + 1).padStart(2, '0');
        const d = String(date.getDate()).padStart(2, '0');
        return `${y}-${m}-${d}`;
    }

    function inclusiveCalendarDayCount(startDateKey, endDate = new Date()) {
        const parts = String(startDateKey || '').split('-').map(Number);
        if (parts.length !== 3 || parts.some(part => !Number.isFinite(part))) return 0;
        const startUtc = Date.UTC(parts[0], parts[1] - 1, parts[2]);
        const endUtc = Date.UTC(endDate.getFullYear(), endDate.getMonth(), endDate.getDate());
        return Math.max(0, Math.floor((endUtc - startUtc) / 86400000) + 1);
    }

    function dateToUnixStart(dateString) {
        const d = new Date(`${dateString}T00:00:00`);
        return Math.floor(d.getTime() / 1000);
    }

    function unixToDateKey(ts) {
        return localDateKey(new Date(ts * 1000));
    }

    function formatDate(ts) {
        if (!ts) return 'n/a';
        return new Date(ts * 1000).toLocaleDateString();
    }

    function getTodayStartUnix() {
        const d = new Date();
        d.setHours(0, 0, 0, 0);
        return Math.floor(d.getTime() / 1000);
    }

    function getScanFromUnix() {
        if (scanMode === 'pages') return 0;
        return dateToUnixStart(scanStartDate || defaultScanStartDate());
    }

    function normalizeLog(raw) {
        const timestamp = raw.timestamp || raw.time || raw.date || 0;
        const title = raw.title || raw.event || raw.log || raw.message || '';
        const text = [title, deepText(raw.data), deepText(raw.params)].filter(Boolean).join(' ');

        return {
            id: raw.id || `${timestamp}_${title}_${Math.random()}`,
            timestamp,
            title,
            text,
            raw
        };
    }

    function getSelectionKey(log) {
        const sel = log.raw?.data?.selection;
        if (Array.isArray(sel) && sel.length > 0) return sel.join('/');

        const match = log.text.match(/selection:\s*([\d\s]+)/i);
        if (match) return match[1].trim().split(/\s+/).join('/');

        return '';
    }

    function getBetAmount(log) {
        const val = Number(log.raw?.data?.bet || 0);
        return isNaN(val) ? 0 : val;
    }

    function getWinnings(log) {
        const val = Number(log.raw?.data?.winnings || 0);
        return isNaN(val) ? 0 : val;
    }

    function getOdds(log) {
        const val = Number(log.raw?.data?.odds || 0);
        return isNaN(val) ? 0 : val;
    }

    function classifyLog(log) {
        const t = `${log.title} ${log.text}`.toLowerCase();

        if (!t.includes('bookie')) return 'other';
        if (t.includes('withdraw')) return 'withdraw';
        if (t.includes('deposit')) return 'deposit';
        if (t.includes('refund') || t.includes('refunded')) return 'refund';
        if (t.includes('win') || t.includes('won')) return 'win';
        if (t.includes('lose') || t.includes('loss') || t.includes('lost')) return 'loss';
        if (t.includes('bookie bet') || t.includes('bet placed') || t.includes('placed')) return 'placed';

        return 'other';
    }

    function betMatchesBatchAmount(amount, batch) {
        const suffix = String(batch?.endsWith || '').trim();
        if (!suffix) return true;
        return String(amount || 0).endsWith(suffix);
    }

    function isOnOrAfterDate(log, dateString) {
        if (!dateString) return true;
        return log.timestamp >= dateToUnixStart(dateString);
    }

    function loadBetStatsLinks() {
        try {
            const parsed = JSON.parse(localStorage.getItem(BET_STATS_LINKS_KEY) || '{}');
            return parsed && typeof parsed === 'object' ? parsed : {};
        } catch {
            return {};
        }
    }

    function getFixtureStatsCategory(fixture, betOdds = 0) {
        if (!fixture) return '';
        const market = String(fixture.market || '').replace(/\s+/g, ' ').trim();
        const odds = Number(betOdds || fixture.myBetsOdds || fixture.odds || 0);
        const isHockey = fixture.sport === 'hockey' || String(fixture.matchType || '').startsWith('hockey-');
        if (isHockey) {
            const hockeySelection = normalizeScoreTeamName(fixture.placedSelection || fixture.recommendedSelection || '');
            const hockeyHome = normalizeScoreTeamName(fixture.homeTeam);
            if (!hockeySelection || hockeySelection !== hockeyHome) return 'other';
            const isRegularThreeWay = /^3[\s-]*Way\s+(?:Regular|Ordinary)\s+time/i.test(market);
            const isIncludingOvertime = /^2[\s-]*Way\s+(?:Including|Incl\.?)\s+Overtime/i.test(market);
            if (isRegularThreeWay) {
                if (odds >= HOCKEY_ML_YELLOW_MIN && odds <= HOCKEY_ML_YELLOW_MAX) return 'hockeyYellow';
                if (odds >= HOCKEY_ML_GREEN_MIN && odds <= HOCKEY_ML_GREEN_MAX) return 'hockeyGreen';
                if (odds >= HOCKEY_3WAY_MOSS_MIN && odds <= HOCKEY_3WAY_MOSS_MAX) return 'hockeyMoss';
                if (!odds && fixture.matchType === 'hockey-yellow') return 'hockeyYellow';
                if (!odds && fixture.matchType === 'hockey-green') return 'hockeyGreen';
                if (!odds && fixture.matchType === 'hockey-moss') return 'hockeyMoss';
            }
            if (isIncludingOvertime) {
                if (odds >= HOCKEY_ML_YELLOW_MIN && odds <= HOCKEY_ML_YELLOW_MAX) return 'hockeyOtOrange';
                if (odds >= HOCKEY_ML_GREEN_MIN && odds <= HOCKEY_ML_GREEN_MAX) return 'hockeyOtOlive';
                if (!odds && fixture.matchType === 'hockey-ot-orange') return 'hockeyOtOrange';
                if (!odds && fixture.matchType === 'hockey-ot-olive') return 'hockeyOtOlive';
            }
            return 'other';
        }
        const isThreeWay = !market || /^3-Way Ordinary time$/i.test(market);
        const isHalfGoalHandicap = /^Asian Handicap 0(?:[.,]5) Ordinary time(?:\s+due to start.*)?$/i.test(market);
        const isOneGoalHandicap = /^Asian Handicap 1(?:[.,]0)? Ordinary time(?:\s+due to start.*)?$/i.test(market);
        if (!isThreeWay && !isHalfGoalHandicap && !isOneGoalHandicap) return 'non3way';
        const rawSelection = String(fixture.placedSelection || fixture.recommendedSelection || '').trim();
        const selectionHandicapMatch = rawSelection.match(/\(\s*([+-]?\d+(?:[.,]\d+)?)\s*\)\s*$/);
        const placedHandicap = fixture.placedHandicap !== null && fixture.placedHandicap !== undefined && Number.isFinite(Number(fixture.placedHandicap))
            ? Number(fixture.placedHandicap)
            : selectionHandicapMatch ? Number(selectionHandicapMatch[1].replace(',', '.')) : NaN;
        if (isHalfGoalHandicap && (!Number.isFinite(placedHandicap) || Math.abs(placedHandicap + 0.5) > 0.001)) return 'non3way';
        if (isOneGoalHandicap && (!Number.isFinite(placedHandicap) || Math.abs(placedHandicap + 1) > 0.001)) return 'non3way';
        const selection = normalizeScoreTeamName(rawSelection.replace(/\s*\([^)]*\)\s*$/, ''));
        const home = normalizeScoreTeamName(fixture.homeTeam);
        const away = normalizeScoreTeamName(fixture.awayTeam);
        const hasMinusOneSignal = Number(fixture.homeOdds || 0) > 1
            && Number(fixture.homeOdds) < FOOTBALL_HOME_MINUS_ONE_ML_MAX
            && Number(fixture.homeMinusOneOdds || 0) > 1;
        if (selection && selection === home && (hasMinusOneSignal || fixture.matchType === 'home-minus-one')) return 'slate';
        if (isOneGoalHandicap) return 'non3way';
        if (selection && selection === home) {
            if (odds >= FOOTBALL_HOME_YELLOW_MIN && odds <= FOOTBALL_HOME_YELLOW_MAX) return 'yellow';
            if (odds >= FOOTBALL_HOME_LIME_MIN && odds <= FOOTBALL_HOME_LIME_MAX) return 'lime';
            if (odds >= FOOTBALL_HOME_GREEN_MIN && odds <= FOOTBALL_HOME_GREEN_MAX) return 'green';
            if (odds >= FOOTBALL_HOME_OLIVE_MIN && odds <= FOOTBALL_HOME_OLIVE_MAX) return 'olive';
        }
        if (selection && selection === away && odds >= FOOTBALL_AWAY_ODDS_MIN && odds <= FOOTBALL_AWAY_ODDS_MAX) return 'orange';
        if (!odds) {
            if (fixture.matchType === 'home-yellow' && selection && selection === home) return 'yellow';
            if (fixture.matchType === 'home-green' && selection && selection === home) return 'green';
            if (fixture.matchType === 'home-lime' && selection && selection === home) return 'lime';
            if (fixture.matchType === 'home-olive' && selection && selection === home) return 'olive';
            if (fixture.matchType === 'away-orange' && selection && selection === away) return 'orange';
        }
        return 'other';
    }

    function saveBetStatsLink(betId, fixture, placedAt = 0, betData = {}) {
        if (!betId || !fixture) return;
        const links = loadBetStatsLinks();
        const existing = links[String(betId)] || {};
        const nextCategory = getFixtureStatsCategory(fixture, betData.odds);
        links[String(betId)] = {
            ...existing,
            category: nextCategory !== 'other' || !existing.category ? nextCategory : existing.category,
            gameId: fixture.gameId || existing.gameId || '',
            homeTeam: fixture.homeTeam || existing.homeTeam || '',
            awayTeam: fixture.awayTeam || existing.awayTeam || '',
            placedSelection: fixture.placedSelection || fixture.recommendedSelection || existing.placedSelection || '',
            placedHandicap: fixture.placedHandicap !== null && fixture.placedHandicap !== undefined && Number.isFinite(Number(fixture.placedHandicap)) ? Number(fixture.placedHandicap) : existing.placedHandicap,
            market: fixture.market || existing.market || '',
            startTimestamp: Number(fixture.startTimestamp || existing.startTimestamp || 0),
            placedAt: Number(placedAt || existing.placedAt || 0),
            stake: Number(betData.stake || existing.stake || 0),
            odds: Number(betData.odds || fixture.myBetsOdds || existing.odds || 0),
            sourceFingerprint: betData.sourceFingerprint || existing.sourceFingerprint || '',
            capturedAt: Date.now()
        };
        const limited = Object.entries(links)
            .sort((a, b) => Number(b[1]?.capturedAt || 0) - Number(a[1]?.capturedAt || 0))
            .slice(0, 1000);
        try {
            localStorage.setItem(BET_STATS_LINKS_KEY, JSON.stringify(Object.fromEntries(limited)));
        } catch (error) {
            console.warn('Bookie stats storage is full; capture details remain available in IndexedDB.', error);
        }
    }

    function buildBookieData() {
        const todayStart = getTodayStartUnix();
        const overallFromTimestamp = getScanFromUnix();

        todaySummary = { bets: 0, wins: 0, losses: 0, refunds: 0, won: 0, lost: 0, net: 0 };
        overallBookieNet = 0;

        // Keep the complete cache so later date changes do not require another
        // API scan, but only build the visible summaries and bet lists from the
        // range selected in Settings.
        const logs = rawLogs
            .filter(log => !overallFromTimestamp || Number(log.timestamp || 0) >= overallFromTimestamp)
            .sort((a, b) => b.timestamp - a.timestamp);

        logs.forEach(log => {
            const type = classifyLog(log);

            if (type === 'other' || type === 'withdraw' || type === 'deposit') return;

            const bet = getBetAmount(log);
            const winnings = getWinnings(log);

            let net = 0;
            if (type === 'win') net = (winnings || bet) - bet;
            if (type === 'loss') net = -bet;

            if (!overallFromTimestamp || Number(log.timestamp || 0) >= overallFromTimestamp) {
                overallBookieNet += net;
            }

            if (log.timestamp >= todayStart) {
                if (type === 'placed') todaySummary.bets++;

                if (type === 'win') {
                    todaySummary.wins++;
                    todaySummary.won += net;
                    todaySummary.net += net;
                }

                if (type === 'loss') {
                    todaySummary.losses++;
                    todaySummary.lost += bet;
                    todaySummary.net += net;
                }

                if (type === 'refund') todaySummary.refunds++;
            }
        });

        buildDailyTotals(logs);

        const unsettledResultCounts = new Map();
        const seenOpenIds = new Set();
        const foundOpen = [];

        let clusterStarted = false;
        let lastClusterTimestamp = 0;

        for (const log of logs) {
            const type = classifyLog(log);
            const key = getSelectionKey(log);

            if (type === 'other') continue;

            if (type === 'withdraw' || type === 'deposit') break;

            if (clusterStarted && lastClusterTimestamp > 0) {
                const gap = lastClusterTimestamp - log.timestamp;
                if (gap > MAX_CLUSTER_GAP_SECONDS) break;
            }

            if (type === 'win' || type === 'loss' || type === 'refund') {
                if (key) unsettledResultCounts.set(key, Number(unsettledResultCounts.get(key) || 0) + 1);
                if (clusterStarted) lastClusterTimestamp = log.timestamp;
                continue;
            }

            if (type !== 'placed') continue;

            const bet = getBetAmount(log);
            const odds = getOdds(log);

            if (!key) continue;
            if (!bet || bet <= 0) continue;
            if (!odds || odds <= 1) continue;
            const settledCount = Number(unsettledResultCounts.get(key) || 0);
            if (settledCount > 0) {
                if (settledCount === 1) unsettledResultCounts.delete(key);
                else unsettledResultCounts.set(key, settledCount - 1);
                continue;
            }

            const uniqueId = `${log.id}|${key}|${bet}|${odds}|${log.timestamp}`;
            if (seenOpenIds.has(uniqueId)) continue;
            seenOpenIds.add(uniqueId);

            clusterStarted = true;
            lastClusterTimestamp = log.timestamp;
            const fixture = findFixtureForOpenBet(log, bet, odds);
            if (fixture) saveBetStatsLink(log.id, fixture, log.timestamp, { stake: bet, odds });

            foundOpen.push({
                id: log.id,
                timestamp: log.timestamp,
                key,
                stake: bet,
                odds,
                potentialProfit: odds > 0 ? bet * (odds - 1) : 0,
                potentialReturn: odds > 0 ? bet * odds : 0,
                selection: key,
                fixture
            });
        }

        const fallbackOpen = foundOpen.sort((a, b) => b.timestamp - a.timestamp);
        const myBetsSnapshot = loadMyBetsOpenSnapshot();
        openBets = myBetsSnapshot
            ? buildOpenBetsFromMyBetsSnapshot(myBetsSnapshot, fallbackOpen)
            : fallbackOpen;
    }

    function buildDailyTotals(logs = rawLogs) {
        const map = new Map();

        logs.forEach(log => {
            const type = classifyLog(log);
            if (type === 'other' || type === 'deposit' || type === 'withdraw') return;

            const dateKey = unixToDateKey(log.timestamp);
            const bet = getBetAmount(log);
            const winnings = getWinnings(log);

            if (!map.has(dateKey)) {
                map.set(dateKey, {
                    dateKey,
                    bets: 0,
                    wins: 0,
                    losses: 0,
                    refunds: 0,
                    net: 0
                });
            }

            const row = map.get(dateKey);

            if (type === 'placed') row.bets++;

            if (type === 'win') {
                const netWin = (winnings || bet) - bet;
                row.wins++;
                row.net += netWin;
            }

            if (type === 'loss') {
                row.losses++;
                row.net -= bet;
            }

            if (type === 'refund') row.refunds++;
        });

        dailyTotals = [...map.values()].sort((a, b) => b.dateKey.localeCompare(a.dateKey));
    }

    function getBatchStats(batch) {
        const rows = [];
        const batchFromDate = batch?.fromDate || defaultBatchStartDate();

        rawLogs.forEach(log => {
            if (!isOnOrAfterDate(log, batchFromDate)) return;

            const type = classifyLog(log);
            if (type === 'other' || type === 'deposit' || type === 'withdraw') return;

            const bet = getBetAmount(log);
            if (!bet) return;
            if (!betMatchesBatchAmount(bet, batch)) return;

            const winnings = getWinnings(log);
            const odds = getOdds(log);
            const key = getSelectionKey(log);

            let net = 0;
            if (type === 'win') net = (winnings || bet) - bet;
            if (type === 'loss') net = -bet;

            rows.push({ type, timestamp: log.timestamp, key, bet, odds, winnings, net });
        });

        const batchOpenBets = openBets
            .filter(b => isOnOrAfterDate({ timestamp: b.timestamp }, batchFromDate))
            .filter(b => betMatchesBatchAmount(b.stake, batch));

        return {
            rows,
            placed: rows.filter(r => r.type === 'placed').length,
            wins: rows.filter(r => r.type === 'win').length,
            losses: rows.filter(r => r.type === 'loss').length,
            refunds: rows.filter(r => r.type === 'refund').length,
            stake: rows.filter(r => r.type === 'placed').reduce((s, r) => s + r.bet, 0),
            won: rows.filter(r => r.type === 'win').reduce((s, r) => s + r.net, 0),
            lost: rows.filter(r => r.type === 'loss').reduce((s, r) => s + r.bet, 0),
            net: rows.reduce((s, r) => s + r.net, 0),

            openBets: batchOpenBets,
            openCount: batchOpenBets.length,
            openStake: batchOpenBets.reduce((s, b) => s + b.stake, 0),
            openProfit: batchOpenBets.reduce((s, b) => s + b.potentialProfit, 0),
            openReturn: batchOpenBets.reduce((s, b) => s + b.potentialReturn, 0)
        };
    }

    async function requestLogPage(from, to) {
        await acquireTornApiRequestSlot();
        return new Promise(resolve => {
            let url = `https://api.torn.com/user/?selections=log&cat=195&key=${encodeURIComponent(apiKey)}`;

            if (from && from > 0) url += `&from=${from}`;
            if (to) url += `&to=${to}`;

            GM_xmlhttpRequest({
                method: 'GET',
                url,
                onload: res => {
                    try {
                        const data = JSON.parse(res.responseText);

                        if (data.error) {
                            resolve({
                                error: data.error.error || data.error.code,
                                errorCode: Number(data.error.code || 0),
                                logs: []
                            });
                            return;
                        }

                        const logObj = data.log || data.logs || {};
                        const logs = Array.isArray(logObj)
                            ? logObj.map(normalizeLog)
                            : Object.keys(logObj).map(k => normalizeLog({ id: k, ...logObj[k] }));

                        resolve({ error: null, logs });
                    } catch {
                        resolve({ error: 'Could not parse API response.', logs: [] });
                    }
                },
                onerror: () => resolve({ error: 'Could not reach Torn API.', logs: [] })
            });
        });
    }

    async function fetchLogs(fullRescan = false) {
        if (!apiKey) {
            alert('Add a Torn API key in Settings first.');
            return false;
        }

        const cachedNewest = rawLogs.length ? Math.max(...rawLogs.map(log => log.timestamp)) : 0;
        const configuredFrom = getScanFromUnix();
        const from = fullRescan || !cachedNewest
            ? configuredFrom
            : Math.max(configuredFrom, cachedNewest);
        const configuredPageLimit = Math.max(1, Math.min(Number(maxPages) || 5, MAX_API_PAGES_PER_SCAN));
        const pageLimit = scanMode === 'date' ? MAX_API_PAGES_PER_SCAN : configuredPageLimit;
        const seen = new Set();
        const fetched = [];
        let to = null;
        let stopReason = '';

        for (let page = 1; page <= pageLimit; page++) {
            const result = await requestLogPage(from, to);

            if (result.error) {
                stopReason = result.errorCode === 5
                    ? 'Torn rate limit reached; the scan stopped and retained all completed pages.'
                    : `Torn API Error: ${result.error}`;
                alert(stopReason);
                break;
            }

            const pageLogs = result.logs
                .filter(l => scanMode === 'pages' || l.timestamp >= from)
                .sort((a, b) => b.timestamp - a.timestamp);

            let added = 0;

            pageLogs.forEach(log => {
                const id = String(log.id);
                if (!seen.has(id)) {
                    seen.add(id);
                    fetched.push(log);
                    added++;
                }
            });

            if (pageLogs.length === 0 || added === 0) break;

            const oldest = Math.min(...pageLogs.map(l => l.timestamp));

            if (scanMode !== 'pages' && (!oldest || oldest <= from)) break;

            to = oldest - 1;
            if (page === pageLimit && scanMode === 'date') {
                stopReason = `Stopped at the ${MAX_API_PAGES_PER_SCAN}-page emergency ceiling before reaching ${scanStartDate}.`;
            }
            if (page < pageLimit) await delay(API_PAGE_DELAY_MS);
        }

        if (!fetched.length && stopReason) return false;

        const previousIds = new Set(rawLogs.map(log => String(log.id)));
        const merged = new Map(rawLogs.map(log => [String(log.id), log]));
        fetched.forEach(log => merged.set(String(log.id), log));
        rawLogs = Array.from(merged.values()).sort((a, b) => b.timestamp - a.timestamp);

        await storeCachedLogs(fetched);
        buildBookieData();

        const oldest = rawLogs.length ? Math.min(...rawLogs.map(l => l.timestamp)) : 0;
        const newest = rawLogs.length ? Math.max(...rawLogs.map(l => l.timestamp)) : 0;
        const newCount = fetched.filter(log => !previousIds.has(String(log.id))).length;

        lastLoadStatus = `${rawLogs.length} cached Bookie log entries, not bets (${newCount} new). Range: ${formatDate(oldest)} to ${formatDate(newest)}.`;
        if (stopReason) lastLoadStatus += ` ${stopReason}`;

        return true;
    }

    async function hydrateFromCache() {
        if (!apiKey) {
            lastLoadStatus = 'Add an API key in Settings, then run a manual scan.';
            render();
            return;
        }

        lastLoadStatus = 'Loading locally cached history...';
        render();

        try {
            [indexedManualBetLinks, indexedLoanLedger] = await Promise.all([
                loadIndexedManualBetLinks(),
                loadIndexedLoanLedger()
            ]);
            rawLogs = (await loadCachedLogs()).sort((a, b) => b.timestamp - a.timestamp);
            buildBookieData();

            if (loanLedgerNeedsMigration) {
                loanLedgerNeedsMigration = false;
                try {
                    await storeIndexedLoanLedger(indexedLoanLedger);
                } catch (migrationError) {
                    console.warn('Could not persist the upgraded loan ledger.', migrationError);
                }
            }

            if (rawLogs.length) {
                const oldest = Math.min(...rawLogs.map(log => log.timestamp));
                const newest = Math.max(...rawLogs.map(log => log.timestamp));
                lastLoadStatus = `${rawLogs.length} cached Bookie log entries, not bets. Range: ${formatDate(oldest)} to ${formatDate(newest)}.`;
            } else {
                lastLoadStatus = 'No local history yet. Use Full Rescan once to build it.';
            }
        } catch (error) {
            console.error('Could not load local bookie history.', error);
            lastLoadStatus = 'Could not load local history. Check the console for details.';
        }

        scheduleFootballAutoScores();

        if (/^#\/your-bets(?:\/|$)/i.test(location.hash)) {
            captureVisibleMyBetsSnapshot();
        } else {
            render();
        }
    }

    function isFootballBookiePage() {
        try {
            const params = new URLSearchParams(location.search);
            return location.pathname === '/page.php'
                && params.get('sid') === 'bookie'
                && /^#\/football(?:\/|$)/i.test(location.hash);
        } catch {
            return false;
        }
    }

    function isHockeyBookiePage() {
        try {
            const params = new URLSearchParams(location.search);
            return location.pathname === '/page.php'
                && params.get('sid') === 'bookie'
                && /^#\/hockey(?:\/|$)/i.test(location.hash);
        } catch {
            return false;
        }
    }

    function getReviewSport(hash = location.hash) {
        return String(hash || '').match(/^#\/(football|hockey)(?:\/|$)/i)?.[1]?.toLowerCase() || '';
    }

    function getReviewFixtureKey(sport, gameId) {
        return `${String(sport || 'football').toLowerCase()}:${String(gameId || '')}`;
    }

    function isReviewableBookiePage() {
        return isFootballBookiePage() || isHockeyBookiePage();
    }

    let footballBookmarkExpiryTimer = null;

    function scheduleFootballBookmarkExpiry(bookmarks) {
        if (footballBookmarkExpiryTimer) clearTimeout(footballBookmarkExpiryTimer);
        footballBookmarkExpiryTimer = null;
        const now = Date.now();
        const futureStarts = Object.values(bookmarks?.games || {})
            .map(bookmark => Number(bookmark?.startTimestamp || 0))
            .filter(timestamp => timestamp > now)
            .sort((a, b) => a - b);
        if (!futureStarts.length) return;
        footballBookmarkExpiryTimer = setTimeout(() => {
            footballBookmarkExpiryTimer = null;
            const current = loadFootballBookmarks();
            document.querySelectorAll('li.tbp-football-bookmarked').forEach(item => {
                const toggle = item.querySelector('.tbp-football-bookmark-toggle');
                const key = getReviewFixtureKey(toggle?.dataset.sport, toggle?.dataset.gameId);
                if (!toggle || current.games[key]) return;
                item.classList.remove('tbp-football-bookmarked');
                toggle.remove();
            });
        }, Math.min(futureStarts[0] - now + 1000, 2147483647));
    }

    function updateFootballBookmarkCount(count) {
        const countElement = document.getElementById('tbp-football-bookmark-count');
        if (!countElement) return;
        countElement.textContent = `★ ${count}`;
        countElement.style.display = count ? '' : 'none';
    }

    let footballBookmarkMemory = null;
    let footballBookmarkInitPromise = null;
    let footballBookmarkStorageReady = false;

    async function bookmarkDatabaseRecord(value = null) {
        const db = await openCacheDb();
        try {
            return await new Promise((resolve, reject) => {
                const transaction = db.transaction(CACHE_STORE_NAME, value ? 'readwrite' : 'readonly');
                const store = transaction.objectStore(CACHE_STORE_NAME);
                const request = value
                    ? store.put({ cacheId: 'bookie:fixture-bookmarks', recordType: 'fixture-bookmarks', bookmarks: value })
                    : store.get('bookie:fixture-bookmarks');
                let result = null;
                request.onsuccess = () => { result = value || request.result?.bookmarks || null; };
                transaction.oncomplete = () => resolve(result);
                transaction.onerror = () => reject(transaction.error);
                transaction.onabort = () => reject(transaction.error || new Error('Bookmark storage transaction aborted.'));
            });
        } finally { db.close(); }
    }

    function initializeFootballBookmarkStorage() {
        if (footballBookmarkInitPromise) return footballBookmarkInitPromise;
        footballBookmarkInitPromise = (async () => {
            try {
                const stored = await bookmarkDatabaseRecord();
                let local = null;
                try { local = JSON.parse(localStorage.getItem(FOOTBALL_BOOKMARKS_KEY) || 'null'); } catch {}
                if (stored?.games) footballBookmarkMemory = local?.games && Number(local.updatedAt || 0) > Number(stored.updatedAt || 0) ? local : stored;
            } catch (error) { console.warn('Bookmark database unavailable; using local storage.', error); }
            footballBookmarkStorageReady = true;
            const bookmarks = loadFootballBookmarks();
            updateFootballBookmarkCount(Object.keys(bookmarks.games).length);
            scheduleFootballBookmarkRestore();
        })();
        return footballBookmarkInitPromise;
    }

    function loadFootballBookmarks() {
        let bookmarks = { version: 1, games: {} };
        try {
            const parsed = footballBookmarkMemory
                ? JSON.parse(JSON.stringify(footballBookmarkMemory))
                : JSON.parse(localStorage.getItem(FOOTBALL_BOOKMARKS_KEY) || '{}');
            if (parsed && typeof parsed === 'object' && parsed.games) bookmarks = parsed;
        } catch {}
        const migratedGames = {};
        Object.values(bookmarks.games || {}).forEach(bookmark => {
            if (!bookmark?.gameId) return;
            const sport = bookmark.sport || getReviewSport(bookmark.href) || 'football';
            migratedGames[getReviewFixtureKey(sport, bookmark.gameId)] = { ...bookmark, sport };
        });
        bookmarks.games = migratedGames;
        const now = Date.now();
        let changed = false;
        Object.entries(bookmarks.games || {}).forEach(([gameId, bookmark]) => {
            const startsAt = Number(bookmark?.startTimestamp || 0);
            if (startsAt && startsAt <= now) {
                delete bookmarks.games[gameId];
                changed = true;
            }
        });
        if (changed) {
            footballBookmarkMemory = bookmarks;
            if (footballBookmarkStorageReady) saveFootballBookmarks(bookmarks);
        }
        else scheduleFootballBookmarkExpiry(bookmarks);
        updateFootballBookmarkCount(Object.keys(bookmarks.games || {}).length);
        return bookmarks;
    }

    async function saveFootballBookmarks(bookmarks) {
        const games = Object.entries(bookmarks?.games || {})
            .sort((a, b) => Number(b[1]?.savedAt || 0) - Number(a[1]?.savedAt || 0))
            .slice(0, MAX_FOOTBALL_BOOKMARKS);
        const record = { version: 1, updatedAt: Date.now(), games: Object.fromEntries(games) };
        let databaseSaved = false;
        let localSaved = false;
        try { await bookmarkDatabaseRecord(record); databaseSaved = true; }
        catch (error) { console.warn('Bookmark database write failed.', error); }
        try {
            const serialized = JSON.stringify(record);
            localStorage.setItem(FOOTBALL_BOOKMARKS_KEY, serialized);
            localSaved = localStorage.getItem(FOOTBALL_BOOKMARKS_KEY) === serialized;
        } catch (error) { console.warn('Bookmark local-storage write failed.', error); }
        if (!databaseSaved && !localSaved) return false;
        // Startup chooses the newer complete snapshot when only one backend
        // accepted the latest write, including removals (not a union of games).
        footballBookmarkMemory = record;
        scheduleFootballBookmarkExpiry(record);
        return true;
    }

    function setFootballBookmarkToggleState(toggle, saved) {
        if (!toggle) return;
        toggle.classList.toggle('saved', saved);
        const label = saved ? '★ SAVED' : '☆ SAVE';
        if (toggle.textContent !== label) toggle.textContent = label;
        toggle.title = saved ? 'Remove this saved fixture' : 'Keep this fixture marked until it starts';
        toggle.setAttribute('aria-pressed', saved ? 'true' : 'false');
    }

    function renderFootballBookmarkToggle(matchElement, fixture) {
        if (!matchElement || !fixture?.gameId || !fixture?.matchType) return;
        const gameBar = matchElement.closest('ul.pop-game')
            || matchElement.closest('li.c-pointer')?.querySelector('ul.pop-game');
        if (!gameBar) return;
        gameBar.classList.add('tbp-bookmark-host');
        let toggle = gameBar.querySelector('.tbp-football-bookmark-toggle');
        if (!toggle) {
            toggle = document.createElement('span');
            toggle.className = 'tbp-football-bookmark-toggle';
            toggle.setAttribute('role', 'button');
            toggle.setAttribute('tabindex', '0');
            gameBar.appendChild(toggle);
        }
        toggle.dataset.gameId = String(fixture.gameId);
        const fixtureSport = fixture.sport || getReviewSport(fixture.href) || getReviewSport() || 'football';
        toggle.dataset.sport = fixtureSport;
        toggle.dataset.href = String(fixture.href || `#/${fixtureSport}/${fixture.gameId}`);
        toggle.dataset.matchType = String(fixture.matchType);
        toggle.dataset.badgeText = String(fixture.badgeText || 'SAVED');
        toggle.dataset.badgeTitle = String(fixture.badgeTitle || fixture.matchTitle || 'Saved Bookie fixture');
        toggle.dataset.startTimestamp = String(Number(fixture.startTimestamp || 0));
        toggle.dataset.matchTitle = String(fixture.matchTitle || '');
        const saved = Boolean(loadFootballBookmarks().games[getReviewFixtureKey(fixtureSport, fixture.gameId)]);
        matchElement.closest('li.c-pointer')?.classList.toggle('tbp-football-bookmarked', saved);
        setFootballBookmarkToggleState(toggle, saved);
    }

    async function toggleFootballBookmark(toggle) {
        if (toggle?.dataset.saving === 'true') return;
        const gameId = String(toggle?.dataset.gameId || '');
        if (!gameId) return;
        toggle.dataset.saving = 'true';
        await initializeFootballBookmarkStorage();
        // The reviewed fixture identity is already attached to this control.
        // Torn changes header markup while expanded; never discard a user's
        // explicit Save tap because a second DOM lookup cannot confirm it.
        const bookmarks = loadFootballBookmarks();
        const sport = toggle.dataset.sport || getReviewSport(toggle.dataset.href) || 'football';
        const bookmarkKey = getReviewFixtureKey(sport, gameId);
        const wasSaved = Boolean(bookmarks.games[bookmarkKey]);
        if (wasSaved) {
            delete bookmarks.games[bookmarkKey];
        } else {
            bookmarks.games[bookmarkKey] = {
                gameId,
                sport,
                href: toggle.dataset.href || `#/${toggle.dataset.sport || 'football'}/${gameId}`,
                matchType: toggle.dataset.matchType || '',
                badgeText: toggle.dataset.badgeText || 'SAVED',
                badgeTitle: toggle.dataset.badgeTitle || '',
                matchTitle: toggle.dataset.matchTitle || '',
                startTimestamp: Number(toggle.dataset.startTimestamp || 0),
                savedAt: Date.now()
            };
        }
        toggle.textContent = 'Saving…';
        const persisted = await saveFootballBookmarks(bookmarks);
        delete toggle.dataset.saving;
        if (!persisted) {
            setFootballBookmarkToggleState(toggle, wasSaved);
            alert('Bookmark was NOT saved: PDA storage could not be written. Your existing bookmarks have not been changed.');
            return;
        }
        const saved = !wasSaved;
        toggle.closest('li.c-pointer')?.classList.toggle('tbp-football-bookmarked', saved);
        setFootballBookmarkToggleState(toggle, saved);
        updateFootballBookmarkCount(Object.keys(bookmarks.games || {}).length);
    }

    function restoreFootballBookmarks() {
        if (document.visibilityState !== 'visible' || !isReviewableBookiePage()) return;
        if (!footballBookmarkStorageReady) return;
        const bookmarks = loadFootballBookmarks();
        Object.values(bookmarks.games || {}).forEach(bookmark => {
            const item = findFootballItemForHref(bookmark.href || `#/${bookmark.sport || 'football'}/${bookmark.gameId}`, bookmark.matchTitle);
            if (!item || !bookmark.matchType) return;
            const matchElement = item.querySelector('.matchName p, .pop-game .name p');
            if (!matchElement) return;
            item.classList.remove(
                'tbp-football-home-green',
                'tbp-football-home-yellow',
                'tbp-football-home-lime',
                'tbp-football-home-olive',
                'tbp-football-home-minus-one',
                'tbp-football-away-orange',
                'tbp-football-hockey-yellow',
                'tbp-football-hockey-green',
                'tbp-football-hockey-moss',
                'tbp-football-hockey-ot-orange',
                'tbp-football-hockey-ot-olive'
            );
            item.classList.add('tbp-football-match', `tbp-football-${bookmark.matchType}`, 'tbp-football-bookmarked');
            matchElement.querySelectorAll('.tbp-football-color-badge').forEach(badge => {
                if (!badge.classList.contains(`tbp-football-badge-${bookmark.matchType}`)) badge.remove();
            });
            if (!matchElement.querySelector(`.tbp-football-badge-${bookmark.matchType}`)) {
                const badge = document.createElement('span');
                badge.className = `tbp-football-badge tbp-football-color-badge tbp-football-badge-${bookmark.matchType}`;
                badge.textContent = bookmark.badgeText || 'SAVED';
                badge.title = bookmark.badgeTitle || bookmark.matchTitle || 'Saved Bookie fixture';
                matchElement.appendChild(badge);
            }
            renderFootballBookmarkToggle(matchElement, bookmark);
        });
    }

    let footballBookmarkRestoreTimer = null;

    function scheduleFootballBookmarkRestore() {
        if (footballBookmarkRestoreTimer || document.visibilityState !== 'visible' || !isReviewableBookiePage()) return;
        footballBookmarkRestoreTimer = setTimeout(() => {
            footballBookmarkRestoreTimer = null;
            restoreFootballBookmarks();
        }, 100);
    }

    function clearFootballHighlights() {
        document.querySelectorAll('li.tbp-football-match').forEach(item => {
            item.classList.remove(
                'tbp-football-match',
                'tbp-football-home-green',
                'tbp-football-home-yellow',
                'tbp-football-home-lime',
                'tbp-football-home-olive',
                'tbp-football-home-minus-one',
                'tbp-football-away-orange',
                'tbp-football-hockey-yellow',
                'tbp-football-hockey-green',
                'tbp-football-hockey-moss',
                'tbp-football-hockey-ot-orange',
                'tbp-football-hockey-ot-olive'
            );
        });
        document.querySelectorAll('.tbp-football-badge').forEach(badge => badge.remove());
        document.querySelectorAll('.tbp-football-bookmark-toggle').forEach(toggle => toggle.remove());
        document.querySelectorAll('li.tbp-football-bookmarked').forEach(item => item.classList.remove('tbp-football-bookmarked'));
        document.querySelectorAll('.tbp-football-market-math-line').forEach(line => line.remove());
        scheduleFootballBookmarkRestore();
    }

    function parseDecimalMultiplier(value) {
        const match = String(value || '').match(/x\s*([\d.]+)/i);
        return match ? Number(match[1]) : 0;
    }

    function parseFootballStartTimestamp(item) {
        const value = String(item.querySelector('.state-wrap .state')?.title || '').trim();
        const match = value.match(/Due to start at\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s+-\s+(\d{1,2})\/(\d{1,2})\/(\d{4})\s+TCT/i);
        if (!match) return 0;

        return Date.UTC(
            Number(match[6]),
            Number(match[5]) - 1,
            Number(match[4]),
            Number(match[1]),
            Number(match[2]),
            Number(match[3] || 0)
        );
    }

    function purgeExpiredFootballOddsHistory(history, now = Date.now()) {
        let removed = 0;
        Object.entries(history.games || {}).forEach(([gameId, game]) => {
            const startTimestamp = Number(game?.startTimestamp || 0);
            if (startTimestamp && startTimestamp <= now) {
                delete history.games[gameId];
                removed++;
            }
        });
        return removed;
    }

    let footballHistoryExpiryTimer = null;

    function scheduleFootballHistoryExpiry(history) {
        if (footballHistoryExpiryTimer) clearTimeout(footballHistoryExpiryTimer);
        footballHistoryExpiryTimer = null;

        const now = Date.now();
        const futureStarts = Object.values(history.games || {})
            .map(game => Number(game?.startTimestamp || 0))
            .filter(timestamp => timestamp > now)
            .sort((a, b) => a - b);
        if (!futureStarts.length) return;

        const wait = Math.min(futureStarts[0] - now + 1000, 2147483647);
        footballHistoryExpiryTimer = setTimeout(() => {
            const current = loadFootballOddsHistory();
            saveFootballOddsHistory(current);
            updateFootballOddsChangeStrip();
        }, wait);
    }

    function loadFootballOddsHistory() {
        try {
            const parsed = JSON.parse(localStorage.getItem(FOOTBALL_ODDS_HISTORY_KEY) || '{}');
            const history = parsed && typeof parsed === 'object' && parsed.games
                ? parsed
                : { version: 1, games: {} };
            if (purgeExpiredFootballOddsHistory(history)) {
                localStorage.setItem(FOOTBALL_ODDS_HISTORY_KEY, JSON.stringify(history));
            }
            return history;
        } catch {
            return { version: 1, games: {} };
        }
    }

    function saveFootballOddsHistory(history) {
        purgeExpiredFootballOddsHistory(history);
        const games = Object.entries(history.games || {})
            .sort((a, b) => Number(b[1]?.lastViewedAt || 0) - Number(a[1]?.lastViewedAt || 0))
            .slice(0, MAX_ODDS_HISTORY_GAMES);
        history.games = Object.fromEntries(games);
        try {
            localStorage.setItem(FOOTBALL_ODDS_HISTORY_KEY, JSON.stringify(history));
        } catch (error) {
            console.error('Could not save Bookie odds history.', error);
        }
        scheduleFootballHistoryExpiry(history);
    }

    function getLatestFootballOddsChange(history = loadFootballOddsHistory()) {
        return Object.values(history.games || {})
            .filter(game => game?.latestChanges?.changes?.length)
            .sort((a, b) => Number(b.latestChanges.observedAt || 0) - Number(a.latestChanges.observedAt || 0))[0] || null;
    }

    function formatFootballOddsChangeSummary(game) {
        if (!game?.latestChanges?.changes?.length) return '';
        const changes = game.latestChanges.changes.map(change => {
            const sign = Number(change.delta || 0) > 0 ? '+' : '−';
            return `${change.selection} ${sign}${Math.abs(Number(change.delta || 0)).toFixed(2)} → x${Number(change.odds || 0).toFixed(2)}`;
        }).join(' · ');
        const time = new Date(Number(game.latestChanges.observedAt || Date.now())).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
        return `Odds moved — ${game.matchTitle || 'Bookie game'}: ${changes} (${time})`;
    }

    function updateFootballOddsChangeStrip() {
        const strip = document.getElementById('tbp-odds-change-strip');
        if (!strip) return;
        const summary = formatFootballOddsChangeSummary(getLatestFootballOddsChange());
        strip.textContent = summary;
        strip.classList.toggle('visible', Boolean(summary));
        strip.title = summary;
    }

    function getThreeWayMarket(item) {
        return Array.from(item.querySelectorAll('.info-wrap ul.bets-wrap')).find(wrap => {
            const name = String(wrap.querySelector('.market-name-cell .bold')?.textContent || '')
                .replace(/\s+/g, ' ')
                .trim();
            const rows = wrap.querySelectorAll(':scope > li.bets .bet-cell.result');
            return /^3-Way Ordinary time$/i.test(name) && rows.length === 3;
        }) || null;
    }

    function getHockeyThreeWayMarket(item) {
        return Array.from(item.querySelectorAll('.info-wrap ul.bets-wrap')).find(wrap => {
            const name = getMarketName(wrap);
            const rows = wrap.querySelectorAll(':scope > li.bets .bet-cell.result');
            return /^3[\s-]*Way\s+(?:Regular|Ordinary)\s+time(?:\s+due to start.*)?$/i.test(name)
                && rows.length === 3;
        }) || null;
    }

    function getHockeyOvertimeMarket(item) {
        return Array.from(item.querySelectorAll('.info-wrap ul.bets-wrap')).find(wrap => {
            const name = getMarketName(wrap);
            const rows = wrap.querySelectorAll(':scope > li.bets .bet-cell.result');
            return /^2[\s-]*Way\s+(?:Including|Incl\.?)\s+Overtime(?:\s+due to start.*)?$/i.test(name)
                && rows.length === 2;
        }) || null;
    }

    function isHockeyReviewMarketName(name) {
        return /^3[\s-]*Way\s+(?:Regular|Ordinary)\s+time(?:\s+due to start.*)?$/i.test(String(name || ''))
            || /^2[\s-]*Way\s+(?:Including|Incl\.?)\s+Overtime(?:\s+due to start.*)?$/i.test(String(name || ''));
    }

    function getHalfGoalAsianHandicapMarket(item) {
        return Array.from(item.querySelectorAll('.info-wrap ul.bets-wrap')).find(wrap => {
            const name = String(wrap.querySelector('.market-name-cell .bold')?.textContent || '')
                .replace(/\s+/g, ' ')
                .trim();
            return /^Asian Handicap 0(?:[.,]5) Ordinary time(?:\s+due to start.*)?$/i.test(name);
        }) || null;
    }

    function getMarketName(market) {
        return String(market?.querySelector('.market-name-cell .bold')?.textContent || '')
            .replace(/\s+/g, ' ')
            .trim();
    }

    function getHalfGoalHandicapRows(market) {
        return Array.from(market?.querySelectorAll(':scope > li.bets') || []).map(row => {
            const rawSelection = String(row.querySelector('.bet-cell.result')?.textContent || '').replace(/\s+/g, ' ').trim();
            const handicapMatch = rawSelection.match(/\(\s*([+-]?\d+(?:[.,]\d+)?)\s*\)\s*$/);
            return {
                row,
                rawSelection,
                selection: rawSelection.replace(/\s*\([^)]*\)\s*$/, '').trim(),
                handicap: handicapMatch ? Number(handicapMatch[1].replace(',', '.')) : NaN,
                odds: parseDecimalMultiplier(row.querySelector('.bet-cell.odds.decimal')?.textContent)
            };
        }).filter(entry => entry.selection && Number.isFinite(entry.handicap) && entry.odds);
    }

    function getMinusHalfOdds(item, teamName) {
        const team = normalizeScoreTeamName(teamName);
        return getHalfGoalHandicapRows(getHalfGoalAsianHandicapMarket(item)).find(entry => {
            return Math.abs(entry.handicap + 0.5) < 0.001 && normalizeScoreTeamName(entry.selection) === team;
        }) || null;
    }

    function getAsianHandicapOdds(item, teamName, targetHandicap) {
        const team = normalizeScoreTeamName(teamName);
        const markets = Array.from(item?.querySelectorAll('.info-wrap ul.bets-wrap') || []).filter(market => {
            return /^Asian Handicap\b.*\bOrdinary time\b/i.test(getMarketName(market));
        });
        for (const market of markets) {
            const match = getHalfGoalHandicapRows(market).find(entry => {
                return Math.abs(entry.handicap - targetHandicap) < 0.001
                    && normalizeScoreTeamName(entry.selection) === team;
            });
            if (match) return match;
        }
        return null;
    }

    function footballBetRowIsSuspended(row) {
        return row?.classList.contains('disabled')
            || row?.querySelector('.input-money-group')?.classList.contains('disabled')
            || /suspended/i.test(String(row?.querySelector('input.amount')?.value || ''));
    }

    function footballMathCleanText(value) {
        return String(value || '').replace(/\s+/g, ' ').trim();
    }

    function footballMathCanonical(value) {
        return footballMathCleanText(value)
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[^a-z0-9]+/g, ' ')
            .trim();
    }

    function classifyFootballMathMarket(name) {
        const value = footballMathCanonical(name);
        if (/\b3 way\b/.test(value)) return 'three_way';
        if (/draw no bet/.test(value)) return 'draw_no_bet';
        if (/double chance/.test(value)) return 'double_chance';
        if (/win to nil/.test(value)) return 'win_to_nil';
        if (/odd even/.test(value)) return 'odd_even';
        if (/asian handicap/.test(value)) return 'asian_handicap';
        if (/handicap|spread/.test(value)) return 'spread';
        if (/over under|total goals|total points|total games|total sets/.test(value)) return 'total';
        if (/both teams.*score/.test(value)) return 'both_teams_to_score';
        if (/correct score/.test(value)) return 'correct_score';
        if (/moneyline|match winner|to win|winner/.test(value)) return 'moneyline';
        return 'other';
    }

    function footballMathMarketPeriod(name) {
        return footballMathCleanText(name).match(
            /\b(ordinary time|full time|full match|first half|second half|first period|second period|third period|first set|second set|third set)\b/i
        )?.[1] || '';
    }

    function parseFootballMathSelection(row, marketType) {
        const rawName = footballMathCleanText(row.querySelector('.bet-cell.result')?.textContent)
            .replace(/\s*\$\s*[\d,.]+\s*[kmb]?\s*$/i, '')
            .trim();
        const handicapMatch = rawName.match(/\(\s*([+-]?\d+(?:[.,]\d+)?)\s*\)\s*$/);
        const name = rawName.replace(/\s*\(\s*[+-]?\d+(?:[.,]\d+)?\s*\)\s*$/, '').trim();
        const lineMatch = /^(?:total|spread|asian_handicap)$/.test(marketType)
            ? rawName.match(/(?:over|under|[+-])\s*([+-]?\d+(?:[.,]\d+)?)/i)
            : null;
        const amount = row.querySelector('input.amount');
        const suspended = row.classList.contains('disabled')
            || row.querySelector('.input-money-group')?.classList.contains('disabled')
            || /suspended/i.test(String(amount?.value || ''));
        const odds = parseDecimalMultiplier(row.querySelector('.bet-cell.odds.decimal')?.textContent);
        const handicap = handicapMatch ? Number(handicapMatch[1].replace(',', '.')) : null;
        const line = lineMatch ? Number(lineMatch[1].replace(',', '.')) : null;
        return {
            selectionKey: `${footballMathCanonical(name)}|h:${handicap ?? ''}|l:${line ?? ''}`,
            name,
            rawName,
            handicap,
            line,
            oddsDecimal: odds || null,
            suspended,
            available: Boolean(odds) && !suspended
        };
    }

    function parseFootballMathMarket(wrap, index) {
        const name = footballMathCleanText(wrap.querySelector('.market-name-cell .bold')?.textContent)
            || footballMathCleanText(wrap.querySelector('.market-name-cell')?.textContent)
            || `Unknown market ${index + 1}`;
        const marketType = classifyFootballMathMarket(name);
        const rows = Array.from(wrap.querySelectorAll(':scope > li.bets')).filter(row => {
            return row.querySelector('.bet-cell.result') && row.querySelector('.bet-cell.odds.decimal');
        });
        const selections = rows.map(row => parseFootballMathSelection(row, marketType))
            .filter(selection => selection.name);
        return {
            marketKey: `${footballMathCanonical(name)}|${footballMathCanonical(footballMathMarketPeriod(name))}|s:${selections.map(selection => selection.selectionKey).sort().join('||')}`,
            name,
            marketType,
            period: footballMathMarketPeriod(name),
            capturedAsComplete: rows.length > 0,
            selections
        };
    }

    function isFootballMathOrdinaryTime(market) {
        return ['ordinary time', 'full time', 'full match'].includes(footballMathCanonical(market.period));
    }

    function activeFootballMathSelections(market) {
        return (market.selections || []).filter(selection => {
            return selection.available && !selection.suspended && Number(selection.oddsDecimal) > 1;
        });
    }

    function isHalfFootballGoalLine(value) {
        const number = Number(value);
        if (!Number.isFinite(number)) return false;
        const doubled = number * 2;
        return Math.abs(doubled - Math.round(doubled)) < 1e-8
            && Math.abs(Math.round(doubled)) % 2 === 1;
    }

    function footballMathSelectionRole(selection, event) {
        const name = footballMathCanonical(selection.name);
        if (name === footballMathCanonical(event.homeTeam)) return 'home';
        if (name === footballMathCanonical(event.awayTeam)) return 'away';
        if (name === 'draw' || name === 'tie') return 'draw';
        if (['yes', 'no', 'odd', 'even'].includes(name)) return name;
        if (name.startsWith('over ')) return 'over';
        if (name.startsWith('under ')) return 'under';
        return '';
    }

    function exhaustiveFootballMathSelections(market, event) {
        if (!market.capturedAsComplete || !isFootballMathOrdinaryTime(market)) return [];
        const selections = activeFootballMathSelections(market);
        const roles = selections.map(selection => footballMathSelectionRole(selection, event));
        if (market.marketType === 'three_way') {
            return selections.length === 3 && ['home', 'draw', 'away'].every(role => roles.includes(role))
                ? selections : [];
        }
        if (market.marketType === 'both_teams_to_score') {
            return selections.length === 2 && roles.includes('yes') && roles.includes('no')
                ? selections : [];
        }
        if (market.marketType === 'odd_even') {
            return selections.length === 2 && roles.includes('odd') && roles.includes('even')
                ? selections : [];
        }
        if (market.marketType === 'total') {
            const lines = selections.map(selection => Number(selection.line));
            return selections.length === 2
                && roles.includes('over') && roles.includes('under')
                && lines.every(Number.isFinite)
                && Math.abs(lines[0] - lines[1]) < 1e-8
                && isHalfFootballGoalLine(lines[0])
                ? selections : [];
        }
        if (market.marketType === 'asian_handicap') {
            const handicaps = selections.map(selection => Number(selection.handicap));
            return selections.length === 2
                && roles.includes('home') && roles.includes('away')
                && handicaps.every(Number.isFinite)
                && handicaps.every(isHalfFootballGoalLine)
                && Math.abs(handicaps[0] + handicaps[1]) < 1e-8
                ? selections : [];
        }
        return [];
    }

    function footballDutchCandidate(label, legs, source) {
        if (legs.length < 2 || legs.some(leg => !(Number(leg.odds) > 1))) return null;
        const reciprocalSum = legs.reduce((sum, leg) => sum + 1 / Number(leg.odds), 0);
        if (reciprocalSum >= 1 - 1e-9) return null;
        return {
            source,
            label,
            reciprocalSum,
            minimumReturn: 1 / reciprocalSum,
            minimumProfitRate: 1 / reciprocalSum - 1,
            legs: legs.map(leg => ({
                market: leg.market,
                selection: leg.selection,
                oddsDecimal: Number(leg.odds),
                stakeFraction: (1 / Number(leg.odds)) / reciprocalSum
            }))
        };
    }

    function footballMathEquivalenceKey(market, selection, event) {
        if (!isFootballMathOrdinaryTime(market)) return '';
        const role = footballMathSelectionRole(selection, event);
        const handicap = selection.handicap === null || selection.handicap === undefined
            ? NaN
            : Number(selection.handicap);
        if (market.marketType === 'three_way' && ['home', 'draw', 'away'].includes(role)) {
            return `result:${role}`;
        }
        if (market.marketType === 'asian_handicap' && Number.isFinite(handicap)) {
            if (role === 'home' && Math.abs(handicap + 0.5) < 1e-8) return 'result:home';
            if (role === 'away' && Math.abs(handicap - 0.5) < 1e-8) return 'result:not_home';
            if (role === 'away' && Math.abs(handicap + 0.5) < 1e-8) return 'result:away';
            if (role === 'home' && Math.abs(handicap - 0.5) < 1e-8) return 'result:not_away';
            if (role === 'home' && Math.abs(handicap) < 1e-8) return 'result:home_dnb';
            if (role === 'away' && Math.abs(handicap) < 1e-8) return 'result:away_dnb';
        }
        if (market.marketType === 'draw_no_bet') {
            if (role === 'home') return 'result:home_dnb';
            if (role === 'away') return 'result:away_dnb';
        }
        if (market.marketType === 'double_chance') {
            const pieces = footballMathCleanText(selection.name).split(/\s+or\s+/i)
                .map(footballMathCanonical)
                .filter(Boolean);
            const hasHome = Boolean(event.homeTeam) && pieces.includes(footballMathCanonical(event.homeTeam));
            const hasAway = Boolean(event.awayTeam) && pieces.includes(footballMathCanonical(event.awayTeam));
            const hasDraw = pieces.includes('draw') || pieces.includes('tie');
            if (hasAway && hasDraw && !hasHome) return 'result:not_home';
            if (hasHome && hasDraw && !hasAway) return 'result:not_away';
            if (hasHome && hasAway && !hasDraw) return 'result:not_draw';
        }
        return '';
    }

    function footballMathTotalSubject(market, event) {
        if (market.marketType !== 'total' || !isFootballMathOrdinaryTime(market)) return '';
        const name = footballMathCanonical(market.name);
        const home = footballMathCanonical(event.homeTeam);
        const away = footballMathCanonical(event.awayTeam);
        if (home && name.includes(`${home} score`)) return 'home';
        if (away && name.includes(`${away} score`)) return 'away';
        return /^over under\b/.test(name) ? 'match' : '';
    }

    function footballMathTotalSurface(market, event) {
        const subject = footballMathTotalSubject(market, event);
        if (!subject) return null;
        const selections = activeFootballMathSelections(market);
        const over = selections.find(selection => footballMathSelectionRole(selection, event) === 'over');
        const under = selections.find(selection => footballMathSelectionRole(selection, event) === 'under');
        if (!over || !under || !Number.isFinite(Number(over.line))
            || Math.abs(Number(over.line) - Number(under.line)) > 1e-8) return null;
        const overImplied = 1 / Number(over.oddsDecimal);
        const underImplied = 1 / Number(under.oddsDecimal);
        const reciprocalSum = overImplied + underImplied;
        return {
            subject,
            line: Number(over.line),
            overProbability: overImplied / reciprocalSum,
            underProbability: underImplied / reciprocalSum,
            overOdds: Number(over.oddsDecimal),
            underOdds: Number(under.oddsDecimal),
            market: market.name
        };
    }

    function analyzeFootballMarketEvent(event) {
        const alerts = [];
        const guaranteedCandidates = [];
        const marketMetrics = [];
        const quoteGroups = new Map();
        const allQuotes = [];

        (event.markets || []).forEach(market => {
            activeFootballMathSelections(market).forEach(selection => {
                const quote = {
                    market: market.name,
                    marketType: market.marketType,
                    period: market.period,
                    marketKey: market.marketKey,
                    selection: selection.name,
                    selectionKey: selection.selectionKey,
                    odds: Number(selection.oddsDecimal),
                    handicap: selection.handicap,
                    line: selection.line,
                    role: footballMathSelectionRole(selection, event)
                };
                allQuotes.push(quote);
                const key = footballMathEquivalenceKey(market, selection, event);
                if (!key) return;
                if (!quoteGroups.has(key)) quoteGroups.set(key, []);
                quoteGroups.get(key).push(quote);
            });

            const exhaustive = exhaustiveFootballMathSelections(market, event);
            if (!exhaustive.length) return;
            const reciprocalSum = exhaustive.reduce(
                (sum, selection) => sum + 1 / Number(selection.oddsDecimal),
                0
            );
            marketMetrics.push({
                market: market.name,
                marketKey: market.marketKey,
                reciprocalSum,
                overround: reciprocalSum - 1
            });
            const candidate = footballDutchCandidate(
                market.name,
                exhaustive.map(selection => ({
                    market: market.name,
                    selection: selection.name,
                    odds: selection.oddsDecimal
                })),
                'complete_market'
            );
            if (candidate) guaranteedCandidates.push(candidate);
            else if (reciprocalSum < FOOTBALL_NEAR_ARBITRAGE_SUM) {
                alerts.push({
                    code: 'NEAR_ARB',
                    severity: 'purple',
                    message: `${market.name} reciprocal sum is ${reciprocalSum.toFixed(4)}.`
                });
            } else if (reciprocalSum > 1.18) {
                alerts.push({
                    code: 'MARGIN',
                    severity: 'purple',
                    message: `${market.name} carries an unusually high ${((reciprocalSum - 1) * 100).toFixed(1)}% raw margin.`
                });
            }
        });

        quoteGroups.forEach((quotes, key) => {
            if (quotes.length < 2) return;
            const ordered = [...quotes].sort((a, b) => b.odds - a.odds);
            const gap = ordered[0].odds / ordered[ordered.length - 1].odds - 1;
            if (gap >= FOOTBALL_EQUIVALENT_ODDS_GAP) {
                alerts.push({
                    code: 'EQUIV',
                    severity: 'purple',
                    message: `${key} is x${ordered[0].odds.toFixed(2)} in ${ordered[0].market} versus x${ordered[ordered.length - 1].odds.toFixed(2)} in ${ordered[ordered.length - 1].market} (${(gap * 100).toFixed(2)}% gap).`
                });
            }
        });

        const bestQuote = key => {
            const quotes = quoteGroups.get(key) || [];
            return quotes.reduce((best, quote) => !best || quote.odds > best.odds ? quote : best, null);
        };
        [
            ['Home / not-home', 'result:home', 'result:not_home'],
            ['Away / not-away', 'result:away', 'result:not_away'],
            ['Draw / no-draw', 'result:draw', 'result:not_draw']
        ].forEach(([label, firstKey, secondKey]) => {
            const first = bestQuote(firstKey);
            const second = bestQuote(secondKey);
            if (!first || !second) return;
            const candidate = footballDutchCandidate(label, [first, second], 'equivalent_complements');
            if (candidate) guaranteedCandidates.push(candidate);
        });

        const surfaces = (event.markets || []).map(market => footballMathTotalSurface(market, event)).filter(Boolean);
        ['match', 'home', 'away'].forEach(subject => {
            const ladder = surfaces.filter(surface => surface.subject === subject)
                .sort((a, b) => a.line - b.line);
            for (let index = 1; index < ladder.length; index += 1) {
                const lower = ladder[index - 1];
                const upper = ladder[index];
                if (upper.overProbability > lower.overProbability + 0.015) {
                    alerts.push({
                        code: 'LADDER',
                        severity: 'purple',
                        message: `${subject} Over ${upper.line} is priced more likely than Over ${lower.line}.`
                    });
                }
            }
        });

        const bestFrom = predicate => allQuotes.filter(predicate)
            .reduce((best, quote) => !best || quote.odds > best.odds ? quote : best, null);
        const mainOver = line => surfaces.find(
            item => item.subject === 'match' && Math.abs(item.line - line) < 1e-8
        ) || null;
        const teamOver = (subject, line) => surfaces.find(
            item => item.subject === subject && Math.abs(item.line - line) < 1e-8
        ) || null;
        const bttsMarket = (event.markets || []).find(market => {
            return market.marketType === 'both_teams_to_score' && isFootballMathOrdinaryTime(market);
        });
        const bttsSelections = bttsMarket ? activeFootballMathSelections(bttsMarket) : [];
        const bttsYes = bttsSelections.find(selection => footballMathCanonical(selection.name) === 'yes');
        const bttsNo = bttsSelections.find(selection => footballMathCanonical(selection.name) === 'no');
        const matchOver15 = mainOver(1.5);
        if (bttsYes && matchOver15
            && Number(bttsYes.oddsDecimal) < matchOver15.overOdds * (1 - FOOTBALL_LOGIC_ODDS_GAP)) {
            alerts.push({
                code: 'LOGIC',
                severity: 'purple',
                message: `BTTS Yes x${Number(bttsYes.oddsDecimal).toFixed(2)} is shorter than its parent event, match Over 1.5 x${matchOver15.overOdds.toFixed(2)}.`
            });
        }
        surfaces.filter(surface => surface.subject !== 'match').forEach(surface => {
            const parent = mainOver(surface.line);
            if (parent && surface.overOdds < parent.overOdds * (1 - FOOTBALL_LOGIC_ODDS_GAP)) {
                alerts.push({
                    code: 'LOGIC',
                    severity: 'purple',
                    message: `${surface.subject} team Over ${surface.line} x${surface.overOdds.toFixed(2)} is shorter than match Over ${surface.line} x${parent.overOdds.toFixed(2)}.`
                });
            }
        });

        const homeWin = bestQuote('result:home');
        const awayWin = bestQuote('result:away');
        [['home', homeWin], ['away', awayWin]].forEach(([role, parent]) => {
            if (!parent) return;
            const winToNil = bestFrom(quote => quote.marketType === 'win_to_nil'
                && ['ordinary time', 'full time', 'full match'].includes(footballMathCanonical(quote.period))
                && quote.role === role);
            if (winToNil && winToNil.odds < parent.odds * (1 - FOOTBALL_LOGIC_ODDS_GAP)) {
                alerts.push({
                    code: 'LOGIC',
                    severity: 'purple',
                    message: `${role} win-to-nil x${winToNil.odds.toFixed(2)} is shorter than ${role} win x${parent.odds.toFixed(2)}.`
                });
            }
        });

        const home05 = teamOver('home', 0.5);
        const away05 = teamOver('away', 0.5);
        const match05 = mainOver(0.5);
        if (home05 && away05 && match05 && bttsYes && bttsNo) {
            const bttsSum = 1 / Number(bttsYes.oddsDecimal) + 1 / Number(bttsNo.oddsDecimal);
            const bttsProbability = (1 / Number(bttsYes.oddsDecimal)) / bttsSum;
            const identityProbability = home05.overProbability + away05.overProbability - match05.overProbability;
            if (identityProbability < -FOOTBALL_IDENTITY_PROBABILITY_GAP
                || identityProbability > 1 + FOOTBALL_IDENTITY_PROBABILITY_GAP
                || Math.abs(identityProbability - bttsProbability) > FOOTBALL_IDENTITY_PROBABILITY_GAP) {
                alerts.push({
                    code: 'LOGIC',
                    severity: 'purple',
                    message: `Team-score and match-total prices imply BTTS ${(identityProbability * 100).toFixed(1)}%, versus the BTTS market's ${(bttsProbability * 100).toFixed(1)}%.`
                });
            }
        }

        if (!event.capturedAsComplete) {
            alerts.push({
                code: 'DATA',
                severity: 'red',
                message: `${event.additionalMarketsRemaining || 'Some'} additional market(s) were not available to review; guaranteed coverage is unproven.`
            });
        }
        guaranteedCandidates.forEach(candidate => alerts.push({
            code: 'ARB',
            severity: 'purple',
            message: `${candidate.label} locks ${(candidate.minimumProfitRate * 100).toFixed(2)}% before caps and settlement verification.`
        }));
        guaranteedCandidates.sort((a, b) => b.minimumProfitRate - a.minimumProfitRate);
        return {
            schemaVersion: 'tbp.football-market-math.v1',
            status: guaranteedCandidates.length ? 'guaranteed_candidate' : alerts.length ? 'anomaly' : 'clear',
            guaranteedMoney: guaranteedCandidates[0] || null,
            guaranteedCandidates,
            alerts,
            metrics: {
                marketsReviewed: (event.markets || []).length,
                exhaustiveMarkets: marketMetrics.length,
                marketMetrics
            },
            note: 'Visible captured-odds arithmetic only; verify availability, kickoff, settlement, pushes, rounding, bankroll, and option caps before acting.'
        };
    }

    function analyzeFootballMarketMath(item, fixtureDetails) {
        const controls = Array.from(item.querySelectorAll('a, button')).filter(control => {
            const text = footballMathCleanText(control.textContent);
            const disabled = control.disabled
                || control.getAttribute('aria-disabled') === 'true'
                || control.classList.contains('disabled');
            return !disabled && /show(?:\s+\d+)?\s+additional betting options/i.test(text);
        });
        const event = {
            homeTeam: fixtureDetails.homeTeam,
            awayTeam: fixtureDetails.awayTeam,
            capturedAsComplete: controls.length === 0,
            additionalMarketsRemaining: controls.reduce((sum, control) => {
                const count = footballMathCleanText(control.textContent)
                    .match(/show\s+(\d+)\s+additional betting options/i)?.[1];
                return sum + Number(count || 0);
            }, 0),
            markets: Array.from(item.querySelectorAll('.info-wrap ul.bets-wrap'))
                .map(parseFootballMathMarket)
                .filter(market => market.selections.length)
        };
        return analyzeFootballMarketEvent(event);
    }

    function renderFootballMarketMathBadges(matchElement, marketMath) {
        matchElement.querySelectorAll('.tbp-football-market-math-line').forEach(line => line.remove());
        const guaranteed = marketMath?.guaranteedMoney;
        if (guaranteed) {
            const line = document.createElement('span');
            const legs = guaranteed.legs.map(leg => `${leg.selection} x${leg.oddsDecimal.toFixed(2)}`).join(' + ');
            line.className = 'tbp-football-market-math-line tbp-football-market-math-guaranteed';
            line.textContent = `LOCK CANDIDATE +${(guaranteed.minimumProfitRate * 100).toFixed(2)}% · ${legs}`;
            line.title = `${guaranteed.label}: ${guaranteed.legs.map(leg => `${leg.selection} x${leg.oddsDecimal.toFixed(2)} in ${leg.market}`).join(' + ')}. Verify kickoff, availability, settlement, rounding, bankroll, and the $1B-per-option cap.`;
            matchElement.appendChild(line);
        }

        const anomalyAlerts = (marketMath?.alerts || []).filter(alert => alert.code !== 'ARB');
        if (!anomalyAlerts.length) return;
        const counts = new Map();
        anomalyAlerts.forEach(alert => counts.set(alert.code, Number(counts.get(alert.code) || 0) + 1));
        const codes = [...counts.entries()].map(([code, count]) => `${code}${count > 1 ? `×${count}` : ''}`).join(' · ');
        const line = document.createElement('span');
        line.className = `tbp-football-market-math-line ${anomalyAlerts.some(alert => alert.severity === 'red')
            ? 'tbp-football-market-math-danger'
            : 'tbp-football-market-math-anomaly'}`;
        line.textContent = `ODDS CHECK ${codes} · ${anomalyAlerts[0].message}`;
        line.title = anomalyAlerts.map(alert => `${alert.code}: ${alert.message}`).join('\n');
        matchElement.appendChild(line);
    }

    function escapeHtml(value) {
        return String(value ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
    }

    function normalizeReviewHref(href) {
        return String(href || '').match(/#\/(football|hockey)\/(\d+)(?:$|[/?&])/i)?.[0]?.replace(/[/?&]$/, '').toLowerCase() || '';
    }

    function bookmarkRowMatches(item, href, title = '') {
        if (!item) return false;
        const link = item.querySelector('a[href*="#/football/"], a[href*="#/hockey/"]');
        if (link && normalizeReviewHref(link.getAttribute('href')) === normalizeReviewHref(href)) return true;
        // Expanded rows may lose/change their navigation link. Their native
        // fixture title remains available, so validate that instead of deleting
        // a valid Save control merely because the link is absent.
        const label = item.querySelector('.matchName p, .pop-game .name p');
        if (!label || !title) return false;
        const clean = value => String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
        const copy = label.cloneNode(true);
        copy.querySelectorAll('.tbp-football-badge, .tbp-football-bookmark-toggle').forEach(node => node.remove());
        return clean(label.title || copy.textContent) === clean(title);
    }

    function findFootballItemForHref(href, title = '') {
        const expected = normalizeReviewHref(href);
        if (!expected) return null;
        const link = Array.from(document.querySelectorAll('a[href*="#/football/"], a[href*="#/hockey/"]'))
            .find(candidate => normalizeReviewHref(candidate.getAttribute('href')) === expected);
        if (link) return link.closest('li.c-pointer');
        if (title) {
            const matches = [...document.querySelectorAll('li.c-pointer')].filter(item => bookmarkRowMatches(item, href, title));
            if (matches.length === 1) return matches[0];
        }
        // Review/capture callers without a saved title still need Torn's active
        // item while the route points to this game and its link is transitioning.
        if (!title && normalizeReviewHref(location.hash) === expected) return document.querySelector('li.c-pointer.active');
        return null;
    }

    function getFootballGameId(item, href = '') {
        const candidates = [
            href,
            item?.classList.contains('active') ? location.hash : '',
            item?.querySelector('a[href*="#/football/"], a[href*="#/hockey/"]')?.getAttribute('href') || ''
        ];
        for (const candidate of candidates) {
            const gameId = String(candidate || '').match(/#\/(?:football|hockey)\/(\d+)/i)?.[1];
            if (gameId) return gameId;
        }
        return '';
    }

    function parseFootballFixtureTitle(matchTitle) {
        const title = String(matchTitle || '').replace(/\s+/g, ' ').trim();
        const versus = title.match(/\s+v\s+/i);
        if (!versus || versus.index === undefined) {
            return { homeTeam: '', awayTeam: '', competition: '' };
        }

        const homeTeam = title.slice(0, versus.index).trim();
        const remainder = title.slice(versus.index + versus[0].length).trim();
        const competitionIndex = remainder.indexOf(' - ');
        return {
            homeTeam,
            awayTeam: (competitionIndex >= 0 ? remainder.slice(0, competitionIndex) : remainder).trim(),
            competition: (competitionIndex >= 0 ? remainder.slice(competitionIndex + 3) : '').trim()
        };
    }

    function createColorStatCategories() {
        return {
            hockeyYellow: { key: 'hockeyYellow', label: 'Yellow Hockey 3-Way', rule: `Home Regular-time odds: ${HOCKEY_ML_YELLOW_MIN.toFixed(2)}-${HOCKEY_ML_YELLOW_MAX.toFixed(2)}`, wins: 0, losses: 0, net: 0 },
            hockeyGreen: { key: 'hockeyGreen', label: 'Green Hockey 3-Way', rule: `Home Regular-time odds: ${HOCKEY_ML_GREEN_MIN.toFixed(2)}-${HOCKEY_ML_GREEN_MAX.toFixed(2)}`, wins: 0, losses: 0, net: 0 },
            hockeyMoss: { key: 'hockeyMoss', label: 'Brown-Green Hockey 3-Way', rule: `Home Regular-time odds: ${HOCKEY_3WAY_MOSS_MIN.toFixed(2)}-${HOCKEY_3WAY_MOSS_MAX.toFixed(2)}`, wins: 0, losses: 0, net: 0 },
            hockeyOtOrange: { key: 'hockeyOtOrange', label: 'Light Orange Hockey OT', rule: `Home 2-Way Including Overtime odds: ${HOCKEY_ML_YELLOW_MIN.toFixed(2)}-${HOCKEY_ML_YELLOW_MAX.toFixed(2)}`, wins: 0, losses: 0, net: 0 },
            hockeyOtOlive: { key: 'hockeyOtOlive', label: 'Olive Hockey OT', rule: `Home 2-Way Including Overtime odds: ${HOCKEY_ML_GREEN_MIN.toFixed(2)}-${HOCKEY_ML_GREEN_MAX.toFixed(2)}`, wins: 0, losses: 0, net: 0 },
            slate: { key: 'slate', label: 'Slate Home −1', rule: `Home ML below ${FOOTBALL_HOME_MINUS_ONE_ML_MAX.toFixed(2)} with an active Asian Handicap -1 line`, wins: 0, losses: 0, net: 0 },
            yellow: { key: 'yellow', label: 'Yellow Home', rule: `Best Home Win / -0.5 Odds: ${FOOTBALL_HOME_YELLOW_MIN.toFixed(2)}-${FOOTBALL_HOME_YELLOW_MAX.toFixed(2)}`, wins: 0, losses: 0, net: 0 },
            lime: { key: 'lime', label: 'Lime Home', rule: `Best Home Win / -0.5 Odds: ${FOOTBALL_HOME_LIME_MIN.toFixed(2)}-${FOOTBALL_HOME_LIME_MAX.toFixed(2)}`, wins: 0, losses: 0, net: 0 },
            green: { key: 'green', label: 'Green Home', rule: `Best Home Win / -0.5 Odds: ${FOOTBALL_HOME_GREEN_MIN.toFixed(2)}-${FOOTBALL_HOME_GREEN_MAX.toFixed(2)}`, wins: 0, losses: 0, net: 0 },
            olive: { key: 'olive', label: 'Olive Home', rule: `Best Home Win / -0.5 Odds: ${FOOTBALL_HOME_OLIVE_MIN.toFixed(2)}-${FOOTBALL_HOME_OLIVE_MAX.toFixed(2)}`, wins: 0, losses: 0, net: 0 },
            orange: { key: 'orange', label: 'Orange Away', rule: `Best Away Win / -0.5 Odds: ${FOOTBALL_AWAY_ODDS_MIN.toFixed(2)}-${FOOTBALL_AWAY_ODDS_MAX.toFixed(2)}`, wins: 0, losses: 0, net: 0 },
            other: { key: 'other', label: 'All Other Win Bets', rule: 'Captured 3-Way or equivalent -0.5 bets outside the colored ranges', wins: 0, losses: 0, net: 0 },
            non3way: { key: 'non3way', label: 'Other / Non-Equivalent Bets', rule: 'Other markets, sports, +0.5 handicaps, or bets without captured details', wins: 0, losses: 0, net: 0 }
        };
    }

    function hasColorStatsFixtureEvidence(link) {
        return Boolean(link?.homeTeam && link?.awayTeam && link?.placedSelection);
    }

    function finishColorStatsScope(scope) {
        const rows = Object.values(scope.categories).map(row => {
            const settled = row.wins + row.losses;
            return {
                ...row,
                settled,
                winPct: settled ? row.wins / settled * 100 : 0,
                lossPct: settled ? row.losses / settled * 100 : 0
            };
        });
        const total = rows.reduce((summary, row) => ({
            wins: summary.wins + row.wins,
            losses: summary.losses + row.losses,
            net: summary.net + row.net
        }), { wins: 0, losses: 0, net: 0 });
        total.settled = total.wins + total.losses;
        total.winPct = total.settled ? total.wins / total.settled * 100 : 0;
        total.lossPct = total.settled ? total.losses / total.settled * 100 : 0;
        total.refunds = scope.refunds;
        total.open = Math.max(0, scope.totalPlaced - total.settled - scope.refunds);
        return { ...scope, rows, total };
    }

    function getColorBetStats() {
        const links = loadBetStatsLinks();
        const pendingBySelection = new Map();
        const fromTimestamp = dateToUnixStart(scanStartDate || defaultScanStartDate());
        const logs = [...rawLogs].sort((a, b) => a.timestamp - b.timestamp);
        const scopes = {
            current: { categories: createColorStatCategories(), totalPlaced: 0, classifiedPlaced: 0, missingFixture: 0, refunds: 0, unmatchedResults: 0 },
            before: { categories: createColorStatCategories(), totalPlaced: 0, classifiedPlaced: 0, missingFixture: 0, refunds: 0, unmatchedResults: 0 }
        };

        const addUnmatchedResult = (scope, type, log) => {
            scope.unmatchedResults++;
            if (type === 'refund') {
                scope.refunds++;
                return;
            }
            const bet = getBetAmount(log);
            const row = scope.categories.non3way;
            if (type === 'win') {
                row.wins++;
                row.net += (getWinnings(log) || bet) - bet;
            } else if (type === 'loss') {
                row.losses++;
                row.net -= bet;
            }
        };

        logs.forEach(log => {
            const type = classifyLog(log);
            const key = getSelectionKey(log);

            if (type === 'placed') {
                const scopeKey = Number(log.timestamp || 0) < fromTimestamp ? 'before' : 'current';
                const scope = scopes[scopeKey];
                scope.totalPlaced++;
                if (!key) {
                    scope.missingFixture++;
                    return;
                }
                const bet = getBetAmount(log);
                const odds = getOdds(log);
                let link = links[String(log.id)] || null;
                let category = link ? getFixtureStatsCategory(link, odds) : '';
                if (!link) {
                    const fixture = findFixtureForOpenBet(log, bet, odds);
                    category = getFixtureStatsCategory(fixture, odds);
                    if (fixture) {
                        saveBetStatsLink(log.id, fixture, log.timestamp, { stake: bet, odds });
                        link = loadBetStatsLinks()[String(log.id)] || fixture;
                    }
                }
                if (!hasColorStatsFixtureEvidence(link)) {
                    scope.missingFixture++;
                    category = 'non3way';
                } else {
                    scope.classifiedPlaced++;
                }
                if (!scope.categories[category]) category = 'other';
                if (!pendingBySelection.has(key)) pendingBySelection.set(key, []);
                pendingBySelection.get(key).push({ log, bet, category, scopeKey });
                return;
            }

            if (!['win', 'loss', 'refund'].includes(type)) return;
            const resultScope = Number(log.timestamp || 0) < fromTimestamp ? scopes.before : scopes.current;
            if (!key) {
                addUnmatchedResult(resultScope, type, log);
                return;
            }
            const pending = pendingBySelection.get(key) || [];
            if (!pending.length) {
                addUnmatchedResult(resultScope, type, log);
                return;
            }
            const resultBet = getBetAmount(log);
            let matchIndex = resultBet
                ? pending.findIndex(candidate => Math.abs(Number(candidate.bet || 0) - resultBet) < 1)
                : -1;
            if (matchIndex < 0) matchIndex = 0;
            const [placed] = pending.splice(matchIndex, 1);
            if (!pending.length) pendingBySelection.delete(key);
            const scope = resultScope;
            if (type === 'refund') {
                scope.refunds++;
                return;
            }

            const row = scope.categories[placed.category] || scope.categories.other;
            if (type === 'win') {
                row.wins++;
                row.net += (getWinnings(log) || resultBet || placed.bet) - (resultBet || placed.bet);
            } else {
                row.losses++;
                row.net -= resultBet || placed.bet;
            }
        });

        pendingBySelection.forEach(pending => {
            pending.forEach(placed => {
                const providerResult = links[String(placed.log.id)] || {};
                if (!['win', 'loss'].includes(providerResult.providerOutcome)) return;
                const scope = scopes[placed.scopeKey];
                const row = scope.categories[placed.category] || scope.categories.other;
                if (providerResult.providerOutcome === 'win') row.wins++;
                else row.losses++;
                row.net += Number(providerResult.providerNet || 0);
            });
        });

        const current = finishColorStatsScope(scopes.current);
        const before = finishColorStatsScope(scopes.before);
        const directTornNet = logs.reduce((net, log) => {
            if (Number(log.timestamp || 0) < fromTimestamp) return net;
            const type = classifyLog(log);
            const bet = getBetAmount(log);
            if (type === 'win') return net + (getWinnings(log) || bet) - bet;
            if (type === 'loss') return net - bet;
            return net;
        }, 0);
        return {
            ...current,
            fromDate: scanStartDate || defaultScanStartDate(),
            trackedPlaced: current.classifiedPlaced,
            excludedUntracked: current.missingFixture,
            directTornNet,
            reconciliationDelta: current.total.net - directTornNet,
            before
        };
    }

    function getSettledPlacedBetIds(fromTimestamp) {
        const settled = new Set();
        const pendingBySelection = new Map();
        [...rawLogs].sort((a, b) => a.timestamp - b.timestamp).forEach(log => {
            if (Number(log.timestamp || 0) < fromTimestamp) return;
            const type = classifyLog(log);
            const key = getSelectionKey(log);
            if (!key) return;
            if (type === 'placed') {
                if (!pendingBySelection.has(key)) pendingBySelection.set(key, []);
                pendingBySelection.get(key).push({ id: String(log.id), bet: getBetAmount(log) });
                return;
            }
            if (!['win', 'loss', 'refund'].includes(type)) return;
            const pending = pendingBySelection.get(key) || [];
            if (!pending.length) return;
            const resultBet = getBetAmount(log);
            let index = resultBet ? pending.findIndex(entry => Math.abs(entry.bet - resultBet) < 1) : -1;
            if (index < 0) index = 0;
            const [placed] = pending.splice(index, 1);
            settled.add(placed.id);
            if (!pending.length) pendingBySelection.delete(key);
        });
        return settled;
    }

    function outcomeForTrackedSelection(link, homeGoals, awayGoals) {
        const selection = normalizeScoreTeamName(link.placedSelection);
        const home = normalizeScoreTeamName(link.homeTeam);
        const away = normalizeScoreTeamName(link.awayTeam);
        if (!selection || !Number.isFinite(homeGoals) || !Number.isFinite(awayGoals)) return '';
        if (selection === home) return homeGoals > awayGoals ? 'win' : 'loss';
        if (selection === away) return awayGoals > homeGoals ? 'win' : 'loss';
        if (/^(draw|tie)$/i.test(String(link.placedSelection || '').trim())) return homeGoals === awayGoals ? 'win' : 'loss';
        return '';
    }

    function parseVisibleFootballResultMessages() {
        const text = String(document.body?.innerText || '').replace(/\r/g, '');
        if (!/3-Way Ordinary time/i.test(text)) return [];
        const messages = [];
        const patterns = [
            {
                type: 'win',
                regex: /You won \$([\d,]+) on your \$([\d,]+)(?:\s+\(x([\d.]+)\)\s+bet in the Bookie on|\s+)(.+?)\s+\(3-Way Ordinary time\)\s+bet on\s+(.+?)\s+v\s+(.+?)(?=\s+\(Football\)|\.\s+You can|\.|\n|$)/gi
            },
            {
                type: 'loss',
                regex: /You lost your \$([\d,]+)(?:\s+\(x([\d.]+)\)\s+bet in the Bookie on|\s+)(.+?)\s+\(3-Way Ordinary time\)\s+bet on\s+(.+?)\s+v\s+(.+?)(?=\s+\(Football\)|\.|\n|$)/gi
            }
        ];
        patterns.forEach(({ type, regex }) => {
            for (const match of text.matchAll(regex)) {
                if (type === 'win') {
                    messages.push({
                        type,
                        winnings: Number(match[1].replace(/,/g, '')),
                        stake: Number(match[2].replace(/,/g, '')),
                        odds: Number(match[3] || 0),
                        selection: match[4].trim(),
                        homeTeam: match[5].trim(),
                        awayTeam: match[6].trim()
                    });
                } else {
                    messages.push({
                        type,
                        winnings: 0,
                        stake: Number(match[1].replace(/,/g, '')),
                        odds: Number(match[2] || 0),
                        selection: match[3].trim(),
                        homeTeam: match[4].trim(),
                        awayTeam: match[5].trim()
                    });
                }
            }
        });
        return messages;
    }

    function captureVisibleFootballResultNames() {
        const messages = parseVisibleFootballResultMessages();
        if (!messages.length || !rawLogs.length) return { found: messages.length, captured: 0 };
        const usedResultIds = new Set();
        let links = loadBetStatsLinks();
        let captured = 0;

        messages.forEach(message => {
            const resultCandidates = rawLogs
                .filter(log => classifyLog(log) === message.type)
                .filter(log => Math.abs(getBetAmount(log) - message.stake) < 1)
                .filter(log => !usedResultIds.has(String(log.id)))
                .filter(log => !message.odds || !getOdds(log) || Math.abs(getOdds(log) - message.odds) <= 0.011)
                .filter(log => message.type !== 'win' || !message.winnings || Math.abs(getWinnings(log) - message.winnings) < 1)
                .sort((a, b) => b.timestamp - a.timestamp);
            const resultLog = resultCandidates[0];
            if (!resultLog) return;
            usedResultIds.add(String(resultLog.id));
            const key = getSelectionKey(resultLog);
            if (!key) return;
            const placedLog = rawLogs
                .filter(log => classifyLog(log) === 'placed')
                .filter(log => getSelectionKey(log) === key)
                .filter(log => Math.abs(getBetAmount(log) - message.stake) < 1)
                .filter(log => !message.odds || !getOdds(log) || Math.abs(getOdds(log) - message.odds) <= 0.011)
                .filter(log => Number(log.timestamp || 0) <= Number(resultLog.timestamp || 0))
                .sort((a, b) => b.timestamp - a.timestamp)[0];
            if (!placedLog) return;
            const id = String(placedLog.id);
            const odds = Number(message.odds || getOdds(placedLog) || 0);
            const previous = links[id] || {};
            const fingerprint = [message.type, message.stake, odds, message.selection, message.homeTeam, message.awayTeam]
                .map(value => normalizeScoreTeamName(value))
                .join('|');
            if (previous.sourceFingerprint === fingerprint) return;
            const fixture = {
                ...previous,
                homeTeam: message.homeTeam,
                awayTeam: message.awayTeam,
                placedSelection: message.selection,
                myBetsOdds: odds
            };
            saveBetStatsLink(id, fixture, placedLog.timestamp, { stake: message.stake, odds, sourceFingerprint: fingerprint });
            links = loadBetStatsLinks();
            captured++;
        });

        if (captured) {
            buildBookieData();
            lastLoadStatus = `Captured home/away names for ${captured} visible settled Football bet${captured === 1 ? '' : 's'} from Torn Events.`;
        }
        return { found: messages.length, captured };
    }

    async function measureTrackedStatsDatabase() {
        captureCompletedMyBetsStats();
        captureVisibleFootballResultNames();
        buildBookieData();
        const fromTimestamp = dateToUnixStart(scanStartDate || defaultScanStartDate());
        const settledIds = getSettledPlacedBetIds(fromTimestamp);
        let links = loadBetStatsLinks();
        const placedLogs = rawLogs
            .filter(log => classifyLog(log) === 'placed' && Number(log.timestamp || 0) >= fromTimestamp)
            .sort((a, b) => a.timestamp - b.timestamp);
        let measured = 0;
        let alreadySettled = 0;
        let unresolved = 0;
        let requests = 0;
        let cacheHits = 0;

        for (const log of placedLogs) {
            const id = String(log.id);
            if (settledIds.has(id)) {
                alreadySettled++;
                continue;
            }
            let link = links[id];
            if (!link) {
                const fixture = findFixtureForOpenBet(log, getBetAmount(log), getOdds(log));
                if (fixture) {
                    saveBetStatsLink(id, fixture, log.timestamp, { stake: getBetAmount(log), odds: getOdds(log) });
                    links = loadBetStatsLinks();
                    link = links[id];
                }
            }
            if (!link?.homeTeam || !link?.awayTeam || !link?.placedSelection || !Number(link.startTimestamp || 0)) {
                unresolved++;
                continue;
            }
            if ((link.sport || 'football') !== 'football') {
                unresolved++;
                continue;
            }
            if (['win', 'loss'].includes(link.providerOutcome)) {
                measured++;
                continue;
            }
            if (Number(link.startTimestamp) > Date.now()) continue;

            const fixture = {
                homeTeam: link.homeTeam,
                awayTeam: link.awayTeam,
                startTimestamp: Number(link.startTimestamp)
            };
            const result = await getSportsDbEventForFixture(fixture, utcDateKey(fixture.startTimestamp));
            if (result.error || !result.event) {
                unresolved++;
                continue;
            }
            if (result.cached) cacheHits++;
            else requests++;
            const event = result.event;
            if (!isFinalFootballStatus(event.strStatus)) continue;
            const homeGoals = Number(event.intHomeScore);
            const awayGoals = Number(event.intAwayScore);
            const outcome = outcomeForTrackedSelection(link, homeGoals, awayGoals);
            if (!outcome) {
                unresolved++;
                continue;
            }
            const stake = Number(link.stake || getBetAmount(log) || 0);
            const odds = Number(link.odds || getOdds(log) || 0);
            links[id] = {
                ...link,
                providerOutcome: outcome,
                providerNet: outcome === 'win' ? stake * Math.max(0, odds - 1) : -stake,
                providerScore: `${homeGoals}-${awayGoals}`,
                providerStatus: event.strStatus,
                providerMeasuredAt: Date.now()
            };
            localStorage.setItem(BET_STATS_LINKS_KEY, JSON.stringify(links));
            measured++;
            if (!result.cached) await delay(SPORTSDB_MIN_REQUEST_GAP_MS);
        }

        const usage = getSportsDbUsage();
        lastLoadStatus = `All-Bookie outcome audit: ${alreadySettled} bets settled by Torn logs, ${measured} resolved by TheSportsDB, ${unresolved} open or missing provider-ready fixture details. ${requests} requests, ${cacheHits} cached; ${usage.remaining}/${usage.limit} calls remain this minute.`;
    }

    function getFootballFixtureDetails(item, href = '') {
        const matchElement = item?.querySelector('.matchName p, .pop-game .name p');
        const matchTitle = String(matchElement?.title || matchElement?.textContent || '')
            .replace(/\s+/g, ' ')
            .trim();
        return {
            gameId: getFootballGameId(item, href),
            sport: getReviewSport(href || (item?.classList.contains('active') ? location.hash : '')) || 'football',
            matchTitle,
            ...parseFootballFixtureTitle(matchTitle),
            startTimestamp: parseFootballStartTimestamp(item)
        };
    }

    function loadFootballFixtureRecords() {
        try {
            const parsed = JSON.parse(localStorage.getItem(FOOTBALL_FIXTURE_RECORDS_KEY) || '[]');
            const records = Array.isArray(parsed) ? parsed : [];
            const now = Date.now();
            return records.filter(record => {
                const expiryBase = Number(record.startTimestamp || record.updatedAt || record.reviewedAt || 0);
                return expiryBase && expiryBase + FOOTBALL_FIXTURE_RETENTION_MS > now;
            });
        } catch {
            return [];
        }
    }

    function saveFootballFixtureRecord(record) {
        if (!record?.gameId) return null;
        const records = loadFootballFixtureRecords();
        const recordSport = record.sport || 'football';
        const index = records.findIndex(candidate =>
            String(candidate.gameId) === String(record.gameId)
            && String(candidate.sport || 'football') === String(recordSport)
        );
        const existing = index >= 0 ? records[index] : {};
        const merged = {
            ...existing,
            ...record,
            betClicks: Array.isArray(record.betClicks)
                ? record.betClicks.slice(-5)
                : Array.isArray(existing.betClicks) ? existing.betClicks.slice(-5) : [],
            updatedAt: Date.now()
        };
        if (index >= 0) records[index] = merged;
        else records.push(merged);

        const limited = records
            .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0))
            .slice(0, MAX_FOOTBALL_FIXTURE_RECORDS);
        try {
            localStorage.setItem(FOOTBALL_FIXTURE_RECORDS_KEY, JSON.stringify(limited));
        } catch (error) {
            console.error('Could not save Bookie fixture details.', error);
        }
        return merged;
    }

    function getThreeWayRows(market) {
        return Array.from(market?.querySelectorAll(':scope > li.bets') || []).filter(row => {
            return row.querySelector('.bet-cell.result') && row.querySelector('.bet-cell.odds.decimal');
        }).map(row => ({
            row,
            selection: String(row.querySelector('.bet-cell.result')?.textContent || '').replace(/\s+/g, ' ').trim(),
            odds: parseDecimalMultiplier(row.querySelector('.bet-cell.odds.decimal')?.textContent)
        }));
    }

    function captureReviewedFootballFixture(item, href, market, matchType = null) {
        const details = getFootballFixtureDetails(item, href);
        if (!details.gameId || !details.homeTeam || !details.awayTeam) return null;
        const rows = getThreeWayRows(market);
        const home = rows.find(entry => entry.selection.toLowerCase() === details.homeTeam.toLowerCase());
        const away = rows.find(entry => entry.selection.toLowerCase() === details.awayTeam.toLowerCase());
        const draw = rows.find(entry => /^(draw|tie)$/i.test(entry.selection));
        const homeMinusHalf = getMinusHalfOdds(item, details.homeTeam);
        const awayMinusHalf = getMinusHalfOdds(item, details.awayTeam);
        const homeMinusOne = getAsianHandicapOdds(item, details.homeTeam, -1);
        const homeBestOdds = Math.max(Number(home?.odds || 0), Number(homeMinusHalf?.odds || 0));
        const awayBestOdds = Math.max(Number(away?.odds || 0), Number(awayMinusHalf?.odds || 0));
        const recommendedSelection = matchType?.startsWith('home-')
            ? details.homeTeam
            : matchType === 'away-orange' ? details.awayTeam : '';
        const recommendedOdds = matchType?.startsWith('home-')
            ? homeBestOdds
            : matchType === 'away-orange' ? awayBestOdds : 0;
        const recommendedMarket = matchType?.startsWith('home-')
            ? (Number(homeMinusHalf?.odds || 0) > Number(home?.odds || 0) ? 'Asian Handicap 0.5 Ordinary time' : '3-Way Ordinary time')
            : matchType === 'away-orange'
                ? (Number(awayMinusHalf?.odds || 0) > Number(away?.odds || 0) ? 'Asian Handicap 0.5 Ordinary time' : '3-Way Ordinary time')
                : '';

        const record = {
            ...details,
            market: '3-Way Ordinary time',
            homeOdds: Number(home?.odds || 0),
            drawOdds: Number(draw?.odds || 0),
            awayOdds: Number(away?.odds || 0),
            homeMinusHalfOdds: Number(homeMinusHalf?.odds || 0),
            awayMinusHalfOdds: Number(awayMinusHalf?.odds || 0),
            homeMinusOneOdds: homeMinusOne && !footballBetRowIsSuspended(homeMinusOne.row)
                ? Number(homeMinusOne.odds || 0)
                : 0,
            reviewedAt: Date.now()
        };
        if (matchType) {
            record.matchType = matchType;
            record.recommendedSelection = recommendedSelection;
            record.recommendedOdds = recommendedOdds;
            record.recommendedMarket = recommendedMarket;
        }
        return saveFootballFixtureRecord(record);
    }

    function captureReviewedHockeyFixture(item, href, market, matchType = null, selected = null) {
        const details = getFootballFixtureDetails(item, href);
        if (!details.gameId || !details.homeTeam || !details.awayTeam || !market) return null;
        const regularMarket = getHockeyThreeWayMarket(item);
        const overtimeMarket = getHockeyOvertimeMarket(item);
        const rows = getThreeWayRows(market);
        const regularRows = getThreeWayRows(regularMarket);
        const overtimeRows = getThreeWayRows(overtimeMarket);
        const findTeam = (marketRows, team) => marketRows.find(entry =>
            normalizeScoreTeamName(entry.selection) === normalizeScoreTeamName(team)
        );
        const home = rows.find(entry => normalizeScoreTeamName(entry.selection) === normalizeScoreTeamName(details.homeTeam));
        const away = rows.find(entry => normalizeScoreTeamName(entry.selection) === normalizeScoreTeamName(details.awayTeam));
        const draw = rows.find(entry => /^(draw|tie)$/i.test(entry.selection));
        const record = {
            ...details,
            sport: 'hockey',
            market: getMarketName(market) || 'Hockey winner',
            homeOdds: Number(home?.odds || 0),
            drawOdds: Number(draw?.odds || 0),
            awayOdds: Number(away?.odds || 0),
            hockeyRegularHomeOdds: Number(findTeam(regularRows, details.homeTeam)?.odds || 0),
            hockeyRegularAwayOdds: Number(findTeam(regularRows, details.awayTeam)?.odds || 0),
            hockeyRegularDrawOdds: Number(regularRows.find(entry => /^(draw|tie)$/i.test(entry.selection))?.odds || 0),
            hockeyOvertimeHomeOdds: Number(findTeam(overtimeRows, details.homeTeam)?.odds || 0),
            hockeyOvertimeAwayOdds: Number(findTeam(overtimeRows, details.awayTeam)?.odds || 0),
            reviewedAt: Date.now()
        };
        if (matchType && selected) {
            record.matchType = matchType;
            record.recommendedSelection = selected.selection;
            record.recommendedOdds = Number(selected.odds || 0);
            record.recommendedMarket = record.market;
        }
        return saveFootballFixtureRecord(record);
    }

    function parseVisibleStake(row) {
        const value = String(row?.querySelector('input.amount[type="text"]')?.value || '');
        const parsed = Number(value.replace(/[^\d.-]/g, ''));
        return Number.isFinite(parsed) ? parsed : 0;
    }

    function captureManualFootballBet(item, row, market) {
        const href = location.hash;
        const threeWayMarket = getThreeWayMarket(item);
        const fixture = captureReviewedFootballFixture(item, href, threeWayMarket, null);
        if (!fixture) return;
        const rawSelection = String(row.querySelector('.bet-cell.result')?.textContent || '').replace(/\s+/g, ' ').trim();
        const handicapMatch = rawSelection.match(/\(\s*([+-]?\d+(?:[.,]\d+)?)\s*\)\s*$/);
        const selection = rawSelection.replace(/\s*\([^)]*\)\s*$/, '').trim();
        const odds = parseDecimalMultiplier(row.querySelector('.bet-cell.odds.decimal')?.textContent);
        const betClicks = Array.isArray(fixture.betClicks) ? [...fixture.betClicks] : [];
        betClicks.push({
            selection,
            rawSelection,
            market: getMarketName(market),
            handicap: handicapMatch ? Number(handicapMatch[1].replace(',', '.')) : null,
            odds,
            stake: parseVisibleStake(row),
            clickedAt: Date.now()
        });
        return saveFootballFixtureRecord({ ...fixture, betClicks });
    }

    function captureManualHockeyBet(item, row, market) {
        const href = location.hash;
        const fixture = captureReviewedHockeyFixture(item, href, market, null, null);
        if (!fixture) return;
        const selection = String(row.querySelector('.bet-cell.result')?.textContent || '').replace(/\s+/g, ' ').trim();
        const odds = parseDecimalMultiplier(row.querySelector('.bet-cell.odds.decimal')?.textContent);
        const betClicks = Array.isArray(fixture.betClicks) ? [...fixture.betClicks] : [];
        betClicks.push({
            selection,
            rawSelection: selection,
            market: getMarketName(market) || 'Hockey winner',
            handicap: null,
            odds,
            stake: parseVisibleStake(row),
            clickedAt: Date.now()
        });
        return saveFootballFixtureRecord({ ...fixture, betClicks });
    }

    function loadManualBetLinks() {
        let localLinks = {};
        try {
            const parsed = JSON.parse(localStorage.getItem(MANUAL_BET_LINKS_KEY) || '{}');
            localLinks = parsed && typeof parsed === 'object' ? parsed : {};
        } catch {}
        return { ...localLinks, ...indexedManualBetLinks };
    }

    function saveManualBetLink(betId, fixture, betData = {}) {
        const links = loadManualBetLinks();
        links[String(betId)] = {
            ...fixture,
            linkedBetId: String(betId),
            linkedStake: Number(betData.stake || 0),
            linkedOdds: Number(betData.odds || 0),
            capturedAt: Date.now(),
            linkedBy: 'manual-my-bets'
        };
        const limited = Object.entries(links)
            .sort((a, b) => Number(b[1]?.capturedAt || 0) - Number(a[1]?.capturedAt || 0))
            .slice(0, 200);
        indexedManualBetLinks = Object.fromEntries(limited);
        storeIndexedManualBetLinks(indexedManualBetLinks).catch(error => {
            console.error('Could not save captured Bookie names to IndexedDB.', error);
            lastLoadStatus = `Captured names are visible for this session, but permanent storage failed: ${String(error?.message || error)}`;
            showManualCaptureNotice(lastLoadStatus);
        });
        saveBetStatsLink(betId, fixture, 0, betData);
    }

    function clearPendingManualCapture() {
        sessionStorage.removeItem(PENDING_MANUAL_CAPTURE_KEY);
        localStorage.removeItem(PENDING_MANUAL_CAPTURE_KEY);
    }

    function getPendingManualCapture() {
        try {
            const pending = JSON.parse(sessionStorage.getItem(PENDING_MANUAL_CAPTURE_KEY)
                || localStorage.getItem(PENDING_MANUAL_CAPTURE_KEY)
                || 'null');
            if (!pending?.betId || Date.now() - Number(pending.armedAt || 0) > MANUAL_CAPTURE_TTL_MS) {
                clearPendingManualCapture();
                return null;
            }
            return pending;
        } catch {
            clearPendingManualCapture();
            return null;
        }
    }

    function setPendingManualCapture(bet) {
        sessionStorage.setItem(PENDING_MANUAL_CAPTURE_KEY, JSON.stringify({
            betId: String(bet.id),
            stake: Number(bet.stake || 0),
            odds: Number(bet.odds || 0),
            armedAt: Date.now()
        }));
        return true;
    }

    function armManualCaptureFromButton(button) {
        const betId = String(button?.getAttribute?.('data-tbp-capture-bet-id') || '');
        const bet = openBets.find(candidate => String(candidate.id) === betId);
        if (!bet) {
            showManualCaptureNotice('Capture could not find that Open bet. Refresh the Open tab and try again.');
            return;
        }
        const armed = setPendingManualCapture(bet);
        lastLoadStatus = armed
            ? `Manual name capture armed for ${money(bet.stake)} at x${num(bet.odds)}. Open My Bets and let the matching game appear.`
            : 'Manual name capture cancelled.';
        showManualCaptureNotice(armed
            ? `CAPTURE ARMED — ${money(bet.stake)} at x${num(bet.odds)}. Open My Bets; the matching visible game will be captured automatically.`
            : 'Manual capture cancelled.', false);
        render();
    }

    function parsePendingMyBetTitle(value) {
        const title = String(value || '').replace(/\s+/g, ' ').trim();
        const match = title.match(/^Pending\s+\$([\d,]+).*?\(x([\d.]+)\)\s+bet on\s+(.+?)\s+\((.+)\)$/i);
        if (!match) return null;
        return {
            stake: Number(match[1].replace(/,/g, '')),
            odds: Number(match[2]),
            selection: match[3].trim(),
            market: match[4].trim()
        };
    }

    function getMyBetsGameId(linkOrHref) {
        const href = typeof linkOrHref === 'string'
            ? linkOrHref
            : String(linkOrHref?.getAttribute?.('href') || linkOrHref?.href || '');
        return href.match(/#\/your-bets\/(\d+)/i)?.[1] || '';
    }

    function getVisibleMyBetsLinks() {
        return Array.from(document.querySelectorAll('a[href*="#/your-bets/"]'))
            .filter(link => getMyBetsGameId(link));
    }

    function getMyBetsFixtureDetails(link) {
        const row = link?.closest('li') || link?.parentElement || link;
        const candidates = [
            link?.querySelector('.matchName p, .pop-game .name p, .matchName, .team-names'),
            row?.querySelector('.matchName p, .pop-game .name p, .matchName, .team-names'),
            ...Array.from(row?.querySelectorAll('[title]') || [])
        ].filter(Boolean);
        for (const candidate of candidates) {
            for (const value of [candidate.getAttribute?.('title'), candidate.getAttribute?.('aria-label'), candidate.textContent]) {
                const matchTitle = String(value || '').replace(/\s+/g, ' ').trim();
                const details = parseFootballFixtureTitle(matchTitle);
                if (details.homeTeam && details.awayTeam) return { matchTitle, ...details };
            }
        }
        return { matchTitle: '', homeTeam: '', awayTeam: '', competition: '' };
    }

    function getMyBetsTitleValues(link) {
        const row = link?.closest('li') || link?.parentElement || link;
        const values = [];
        Array.from(row?.querySelectorAll('.stick .text, .stick [title], [title*="Pending"], [title*="Won"], [title*="Lost"], [title*="Refunded"]') || [])
            .forEach(element => {
                [element.getAttribute?.('title'), element.getAttribute?.('aria-label'), element.textContent].forEach(value => {
                    const normalized = String(value || '').replace(/\r/g, '').trim();
                    if (normalized && /\b(?:Pending|Won|Lost|Refunded)\b/i.test(normalized)) values.push(normalized);
                });
            });
        return [...new Set(values)];
    }

    function findMyBetsLinkFromTarget(target) {
        if (!(target instanceof Element)) return null;
        const direct = target.closest('a[href*="#/your-bets/"]');
        if (direct) return direct;
        const row = target.closest('li, [data-gameid], [data-game-id], .c-pointer');
        return row?.querySelector('a[href*="#/your-bets/"]') || null;
    }

    function parseCompletedMyBetTitlePart(value) {
        const title = String(value || '').replace(/\s+/g, ' ').trim();
        let match = title.match(/^Won\s+\$([\d,]+)\s+\(x([\d.]+)\)\s+from a\s+\$([\d,]+)\s+bet on\s+(.+?)\s+\((.+)\)$/i);
        if (match) {
            return {
                type: 'win',
                profit: Number(match[1].replace(/,/g, '')),
                odds: Number(match[2]),
                stake: Number(match[3].replace(/,/g, '')),
                selection: match[4].trim(),
                market: match[5].trim()
            };
        }
        match = title.match(/^Lost\s+\$([\d,]+)\s+\(x([\d.]+)\)\s+bet on\s+(.+?)\s+\((.+)\)$/i);
        if (match) {
            return {
                type: 'loss',
                profit: -Number(match[1].replace(/,/g, '')),
                odds: Number(match[2]),
                stake: Number(match[1].replace(/,/g, '')),
                selection: match[3].trim(),
                market: match[4].trim()
            };
        }
        match = title.match(/^Refunded\s+\$([\d,]+)\s+\(x([\d.]+)\)\s+bet on\s+(.+?)\s+\((.+)\)$/i);
        if (match) {
            return {
                type: 'refund',
                profit: 0,
                odds: Number(match[2]),
                stake: Number(match[1].replace(/,/g, '')),
                selection: match[3].trim(),
                market: match[4].trim()
            };
        }
        return null;
    }

    function parseCompletedMyBetTitles(value) {
        return String(value || '')
            .replace(/<br\s*\/?>/gi, '\n')
            .replace(/\r/g, '')
            .split(/\n(?=(?:Won|Lost|Refunded)\s)/i)
            .map(parseCompletedMyBetTitlePart)
            .filter(Boolean);
    }

    function selectionKeyGameId(log) {
        return String(getSelectionKey(log) || '').split('/')[0] || '';
    }

    function captureCompletedMyBetsStats(links = null) {
        if (!/^#\/your-bets(?:\/|$)/i.test(location.hash) || !rawLogs.length) return { found: 0, captured: 0 };
        const rows = links || getVisibleMyBetsLinks();
        let statsLinks = loadBetStatsLinks();
        let found = 0;
        let captured = 0;
        const usedResultIds = new Set();
        const usedPlacedIds = new Set();

        rows.forEach(link => {
            const gameId = getMyBetsGameId(link);
            const { matchTitle, ...details } = getMyBetsFixtureDetails(link);
            if (!gameId || !details.homeTeam || !details.awayTeam) return;

            getMyBetsTitleValues(link).forEach(titleValue => {
                const completedBets = parseCompletedMyBetTitles(titleValue);
                completedBets.forEach(completed => {
                    found++;
                    const resultCandidates = rawLogs
                        .filter(log => classifyLog(log) === completed.type)
                        .filter(log => !usedResultIds.has(String(log.id)))
                        .filter(log => selectionKeyGameId(log) === gameId)
                        .filter(log => Math.abs(getBetAmount(log) - completed.stake) < 1)
                        .filter(log => !getOdds(log) || Math.abs(getOdds(log) - completed.odds) <= 0.011)
                        .sort((a, b) => b.timestamp - a.timestamp);
                    const resultLog = resultCandidates[0] || null;
                    if (resultLog) usedResultIds.add(String(resultLog.id));
                    const selectionKey = resultLog ? getSelectionKey(resultLog) : '';
                    const placedCandidates = rawLogs
                        .filter(log => classifyLog(log) === 'placed')
                        .filter(log => !usedPlacedIds.has(String(log.id)))
                        .filter(log => selectionKeyGameId(log) === gameId)
                        .filter(log => !selectionKey || getSelectionKey(log) === selectionKey)
                        .filter(log => Math.abs(getBetAmount(log) - completed.stake) < 1)
                        .filter(log => Math.abs(getOdds(log) - completed.odds) <= 0.011)
                        .filter(log => !resultLog || Number(log.timestamp || 0) <= Number(resultLog.timestamp || 0))
                        .sort((a, b) => b.timestamp - a.timestamp);
                    const placedLog = placedCandidates[0] || null;
                    if (!placedLog) return;
                    const id = String(placedLog.id);
                    usedPlacedIds.add(id);
                    const fingerprint = `mybets|${gameId}|${String(resultLog?.id || '')}|${completed.type}|${completed.stake}|${completed.odds}|${normalizeScoreTeamName(completed.selection)}|${completed.market.toLowerCase()}`;
                    if (statsLinks[id]?.sourceFingerprint === fingerprint) return;
                    saveBetStatsLink(id, {
                        ...(statsLinks[id] || {}),
                        gameId,
                        matchTitle,
                        ...details,
                        placedSelection: completed.selection,
                        myBetsOdds: completed.odds,
                        market: completed.market,
                        linkedBy: 'completed-my-bets'
                    }, placedLog.timestamp, { stake: completed.stake, odds: completed.odds, sourceFingerprint: fingerprint });
                    statsLinks = loadBetStatsLinks();
                    captured++;
                });
            });
        });

        if (captured) lastLoadStatus = `Captured market details for ${captured} completed Bookie bet${captured === 1 ? '' : 's'} from My Bets.`;
        return { found, captured };
    }

    function loadMyBetsOpenSnapshot() {
        try {
            const snapshot = JSON.parse(localStorage.getItem(MY_BETS_SNAPSHOT_KEY) || 'null');
            if (!snapshot || !Array.isArray(snapshot.entries)) return null;
            if (Date.now() - Number(snapshot.capturedAt || 0) > MY_BETS_SNAPSHOT_TTL_MS) return null;
            return snapshot;
        } catch {
            return null;
        }
    }

    function buildOpenBetsFromMyBetsSnapshot(snapshot, fallbackOpen) {
        const unusedFallback = new Set(fallbackOpen.map((_, index) => index));
        const manualLinks = loadManualBetLinks();
        const manualLinkValues = Object.values(manualLinks);
        return snapshot.entries.map((entry, snapshotIndex) => {
            let matchedIndex = fallbackOpen.findIndex((bet, index) =>
                unusedFallback.has(index)
                && Math.abs(Number(bet.stake || 0) - Number(entry.stake || 0)) < 1
                && Math.abs(Number(bet.odds || 0) - Number(entry.odds || 0)) <= 0.011
            );
            if (matchedIndex < 0) {
                matchedIndex = fallbackOpen.findIndex((bet, index) =>
                    unusedFallback.has(index)
                    && Math.abs(Number(bet.stake || 0) - Number(entry.stake || 0)) < 1
                );
            }

            const apiBet = matchedIndex >= 0 ? fallbackOpen[matchedIndex] : null;
            if (matchedIndex >= 0) unusedFallback.delete(matchedIndex);
            const stake = Number(entry.stake || apiBet?.stake || 0);
            const odds = Number(entry.odds || apiBet?.odds || 0);
            const openBetId = apiBet?.id || `mybets_${entry.gameId}_${snapshotIndex}_${stake}_${odds}`;
            const manualByGameId = manualLinkValues
                .filter(link => entry.gameId && String(link?.gameId || '') === String(entry.gameId));
            const manualByFingerprint = manualLinkValues.filter(link =>
                Number(link?.linkedStake || 0) > 0
                && Math.abs(Number(link.linkedStake) - stake) < 1
                && Math.abs(Number(link?.linkedOdds || 0) - odds) <= 0.021
            );
            const manualFixture = manualLinks[String(openBetId)]
                || (apiBet ? manualLinks[String(apiBet.id)] : null)
                || (manualByGameId.length === 1 ? manualByGameId[0] : null)
                || (manualByFingerprint.length === 1 ? manualByFingerprint[0] : null)
                || {};
            const fixture = {
                ...(apiBet?.fixture || {}),
                ...manualFixture,
                gameId: entry.gameId || manualFixture.gameId || apiBet?.fixture?.gameId || '',
                matchTitle: entry.matchTitle || manualFixture.matchTitle || apiBet?.fixture?.matchTitle || '',
                homeTeam: entry.homeTeam || manualFixture.homeTeam || apiBet?.fixture?.homeTeam || '',
                awayTeam: entry.awayTeam || manualFixture.awayTeam || apiBet?.fixture?.awayTeam || '',
                competition: entry.competition || manualFixture.competition || apiBet?.fixture?.competition || '',
                placedSelection: entry.selection || manualFixture.placedSelection || apiBet?.fixture?.placedSelection || '',
                market: entry.market || manualFixture.market || apiBet?.fixture?.market || '',
                myBetsOdds: odds,
                linkedBy: manualFixture.gameId ? manualFixture.linkedBy || 'manual-my-bets' : 'my-bets-snapshot'
            };

            return {
                id: openBetId,
                timestamp: apiBet?.timestamp || Math.floor(Number(snapshot.capturedAt || Date.now()) / 1000),
                key: apiBet?.key || `mybets/${entry.gameId}/${snapshotIndex}`,
                stake,
                odds,
                potentialProfit: odds > 0 ? stake * (odds - 1) : 0,
                potentialReturn: odds > 0 ? stake * odds : 0,
                selection: entry.selection || apiBet?.selection || '',
                fixture
            };
        }).sort((a, b) => b.timestamp - a.timestamp);
    }

    function captureArmedBetFromMyBetsEntries(entries) {
        const pending = getPendingManualCapture();
        if (!pending || !Array.isArray(entries) || !entries.length) return { captured: false, inactive: !pending };
        const candidates = Array.from(new Map(entries
            .filter(entry => entry.gameId && entry.homeTeam && entry.awayTeam)
            .map(entry => [`${entry.gameId}|${Number(entry.stake || 0)}|${Number(entry.odds || 0)}|${String(entry.selection || '').toLowerCase()}|${String(entry.market || '').toLowerCase()}`, entry]))
            .values());
        const exactMatches = candidates.filter(entry => {
            return Math.abs(Number(entry.stake || 0) - Number(pending.stake || 0)) < 1
                && Math.abs(Number(entry.odds || 0) - Number(pending.odds || 0)) <= 0.021;
        });
        const stakeMatches = candidates.filter(entry =>
            Math.abs(Number(entry.stake || 0) - Number(pending.stake || 0)) < 1
        );
        const oddsRanked = [...candidates].sort((a, b) =>
            Math.abs(Number(a.odds || 0) - Number(pending.odds || 0))
                - Math.abs(Number(b.odds || 0) - Number(pending.odds || 0))
        );
        const nearestOddsDifference = oddsRanked.length ? Math.abs(Number(oddsRanked[0].odds || 0) - Number(pending.odds || 0)) : Infinity;
        const nearestOddsIsUnique = nearestOddsDifference <= 0.10 && (oddsRanked.length === 1
            || (oddsRanked.length > 1
                && Math.abs(Number(oddsRanked[0].odds || 0) - Number(pending.odds || 0)) + 0.001
                    < Math.abs(Number(oddsRanked[1].odds || 0) - Number(pending.odds || 0))));
        const match = exactMatches.length === 1 ? exactMatches[0]
            : stakeMatches.length === 1 ? stakeMatches[0]
                : candidates.length === 1 ? candidates[0]
                    : nearestOddsIsUnique ? oddsRanked[0] : null;
        if (!match) {
            return {
                captured: false,
                inactive: false,
                reason: `Capture is armed, but ${candidates.length} visible My Bets entries could not be matched uniquely yet. Expand or scroll to the target game.`
            };
        }

        const reviewedFixture = loadFootballFixtureRecords()
            .find(fixture => String(fixture.gameId) === String(match.gameId)) || {};
        const fixture = {
            ...reviewedFixture,
            gameId: match.gameId,
            matchTitle: match.matchTitle,
            homeTeam: match.homeTeam,
            awayTeam: match.awayTeam,
            competition: match.competition || '',
            placedSelection: match.selection || '',
            market: match.market || '',
            myBetsOdds: Number(match.odds || 0),
            apiOddsAtCapture: Number(pending.odds || 0),
            captureMatch: exactMatches.length === 1 ? 'snapshot-exact' : 'snapshot-relaxed',
            linkedBy: 'manual-my-bets-snapshot'
        };
        saveManualBetLink(pending.betId, fixture, { stake: pending.stake, odds: pending.odds });
        clearPendingManualCapture();
        buildBookieData();
        return {
            captured: true,
            fixture,
            selection: match.selection || '',
            source: 'My Bets list'
        };
    }

    function captureVisibleMyBetsSnapshot() {
        if (document.visibilityState !== 'visible') return false;
        if (!/^#\/your-bets(?:\/|$)/i.test(location.hash)) return false;
        const links = getVisibleMyBetsLinks();
        if (!links.length) return false;
        const completedCapture = captureCompletedMyBetsStats(links);

        const entries = [];
        links.forEach(link => {
            const gameId = getMyBetsGameId(link);
            const { matchTitle, ...details } = getMyBetsFixtureDetails(link);
            if (!gameId || !details.homeTeam || !details.awayTeam) return;

            getMyBetsTitleValues(link).forEach(titleValue => {
                const pendingBet = parsePendingMyBetTitle(titleValue);
                if (!pendingBet) return;
                entries.push({ gameId, matchTitle, ...details, ...pendingBet });
            });
        });

        const previous = loadMyBetsOpenSnapshot();
        const previousEntries = JSON.stringify(previous?.entries || []);
        const nextEntries = JSON.stringify(entries);
        try {
            localStorage.setItem(MY_BETS_SNAPSHOT_KEY, JSON.stringify({ capturedAt: Date.now(), entries }));
        } catch (error) {
            console.warn('My Bets snapshot could not be persisted because PDA storage is full.', error);
        }
        const armedCapture = captureArmedBetFromMyBetsEntries(entries);
        if (armedCapture.captured) {
            handleManualCaptureResult(armedCapture);
            return true;
        }
        if (previousEntries === nextEntries && !completedCapture.captured) return false;

        buildBookieData();
        lastLoadStatus = completedCapture.captured
            ? `Synced ${entries.length} open and captured market details for ${completedCapture.captured} completed Bookie bet${completedCapture.captured === 1 ? '' : 's'} from My Bets.`
            : `Synced ${entries.length} open bet${entries.length === 1 ? '' : 's'} from My Bets.`;
        render();
        return true;
    }

    function scheduleMyBetsSnapshotCapture() {
        if (!/^#\/your-bets(?:\/|$)/i.test(location.hash)) return;
        setTimeout(captureVisibleMyBetsSnapshot, 500);
        setTimeout(captureVisibleMyBetsSnapshot, 1600);
    }

    function captureArmedBetFromMyBetsLink(link) {
        const pending = getPendingManualCapture();
        if (!pending || !link) return { captured: false, inactive: true };

        const gameId = getMyBetsGameId(link);
        const { matchTitle, ...details } = getMyBetsFixtureDetails(link);
        const pendingBets = getMyBetsTitleValues(link)
            .map(parsePendingMyBetTitle)
            .filter(Boolean);
        const exactMatch = pendingBets.find(candidate => {
            const stakeMatches = Math.abs(candidate.stake - Number(pending.stake || 0)) < 1;
            const oddsMatch = Math.abs(candidate.odds - Number(pending.odds || 0)) <= 0.011;
            return stakeMatches && oddsMatch;
        });
        const stakeMatches = pendingBets.filter(candidate =>
            Math.abs(candidate.stake - Number(pending.stake || 0)) < 1
        );
        const oddsRanked = [...pendingBets].sort((a, b) =>
            Math.abs(a.odds - Number(pending.odds || 0)) - Math.abs(b.odds - Number(pending.odds || 0))
        );
        const closestIsUnique = oddsRanked.length === 1
            || (oddsRanked.length > 1
                && Math.abs(oddsRanked[0].odds - Number(pending.odds || 0))
                    < Math.abs(oddsRanked[1].odds - Number(pending.odds || 0)));
        const match = exactMatch
            || (stakeMatches.length === 1 ? stakeMatches[0] : null)
            || (pendingBets.length === 1 ? pendingBets[0] : null)
            || (closestIsUnique ? oddsRanked[0] : null);

        if (!gameId || !details.homeTeam || !details.awayTeam) {
            return { captured: false, inactive: false, reason: 'Club names were not visible in that My Bets game row.' };
        }

        const reviewedFixture = loadFootballFixtureRecords()
            .find(fixture => String(fixture.gameId) === String(gameId)) || {};
        saveManualBetLink(pending.betId, {
            ...reviewedFixture,
            gameId,
            matchTitle,
            ...details,
            placedSelection: match?.selection || '',
            market: match?.market || '',
            myBetsOdds: Number(match?.odds || 0),
            apiOddsAtCapture: Number(pending.odds || 0),
            captureMatch: exactMatch ? 'exact' : match ? 'manual-relaxed' : 'names-only'
        }, { stake: pending.stake, odds: pending.odds });
        clearPendingManualCapture();
        buildBookieData();
        return { captured: true, fixture: details, selection: match?.selection || '' };
    }

    function showManualCaptureNotice(message, success = false) {
        document.getElementById('tbp-manual-capture-notice')?.remove();
        const notice = document.createElement('div');
        notice.id = 'tbp-manual-capture-notice';
        notice.style.cssText = `position:fixed; top:72px; right:20px; max-width:340px; padding:9px 12px; border-radius:6px; background:${success ? '#22623a' : '#6b4b18'}; border:1px solid ${success ? '#48ad6c' : '#d69a32'}; color:#fff; z-index:1000000; font:12px Segoe UI,sans-serif; box-shadow:0 5px 18px rgba(0,0,0,.65);`;
        notice.textContent = message;
        document.body.appendChild(notice);
        setTimeout(() => notice.remove(), 6000);
    }

    function handleManualCaptureResult(result) {
        if (result?.inactive) return;
        if (!result?.captured) {
            showManualCaptureNotice(result?.reason || 'Club names were not visible in that game row.');
            return;
        }

        lastLoadStatus = `Captured ${result.fixture.homeTeam} v ${result.fixture.awayTeam} for the armed bet.`;
        showManualCaptureNotice(result.selection
            ? `${lastLoadStatus} Pick: ${result.selection}.`
            : `${lastLoadStatus} Club names saved; selection could not be identified uniquely.`, true);
        setTimeout(render, 0);
    }

    let armedMyBetsCaptureTimers = [];

    function clearArmedMyBetsCaptureTimers() {
        armedMyBetsCaptureTimers.forEach(clearTimeout);
        armedMyBetsCaptureTimers = [];
    }

    function attemptArmedCaptureFromCurrentMyBetsRoute(showFailure = false) {
        const pending = getPendingManualCapture();
        const routeGameId = getMyBetsGameId(location.hash);
        if (!pending || !routeGameId) return false;
        const link = getVisibleMyBetsLinks().find(candidate => getMyBetsGameId(candidate) === routeGameId);
        if (!link) return false;
        const result = captureArmedBetFromMyBetsLink(link);
        if (result.captured) {
            clearArmedMyBetsCaptureTimers();
            handleManualCaptureResult(result);
            return true;
        }
        if (showFailure && !result.inactive) handleManualCaptureResult(result);
        return false;
    }

    function captureArmedBetFromCurrentMyBetsRoute() {
        clearArmedMyBetsCaptureTimers();
        if (!getPendingManualCapture() || !getMyBetsGameId(location.hash)) return;
        [250, 700, 1400, 2600, 4500].forEach((delayMs, index, delays) => {
            armedMyBetsCaptureTimers.push(setTimeout(() => {
                attemptArmedCaptureFromCurrentMyBetsRoute(index === delays.length - 1);
            }, delayMs));
        });
    }

    function findFixtureForOpenBet(log, stake, odds) {
        const manual = loadManualBetLinks()[String(log.id)];
        if (manual) {
            const reviewed = loadFootballFixtureRecords()
                .find(fixture => String(fixture.gameId) === String(manual.gameId)) || {};
            return { ...reviewed, ...manual };
        }
        const placedAt = Number(log.timestamp || 0) * 1000;
        const fixtures = loadFootballFixtureRecords();
        let best = null;
        fixtures.forEach(fixture => {
            (fixture.betClicks || []).forEach(click => {
                const timeGap = Math.abs(placedAt - Number(click.clickedAt || 0));
                const oddsMatch = Math.abs(Number(click.odds || 0) - Number(odds || 0)) <= 0.011;
                const stakeMatch = !Number(click.stake || 0) || Math.abs(Number(click.stake) - Number(stake || 0)) < 1;
                if (timeGap > FOOTBALL_BET_LINK_WINDOW_MS || !oddsMatch || !stakeMatch) return;
                if (!best || timeGap < best.timeGap) best = { fixture, click, timeGap };
            });
        });
        if (best) {
            return {
                ...best.fixture,
                placedSelection: best.click.selection,
                placedHandicap: best.click.handicap,
                market: best.click.market || best.fixture.market,
                linkedClickAt: best.click.clickedAt,
                linkedBy: 'bet-click'
            };
        }

        const retroCandidates = [];
        fixtures.forEach(fixture => {
            const kickoff = Number(fixture.startTimestamp || 0);
            if (!kickoff || !placedAt || placedAt >= kickoff) return;

            [
                { selection: fixture.homeTeam, odds: fixture.homeOdds },
                { selection: 'Draw', odds: fixture.drawOdds },
                { selection: fixture.awayTeam, odds: fixture.awayOdds },
                { selection: fixture.homeTeam, odds: fixture.homeMinusHalfOdds, handicap: -0.5, market: 'Asian Handicap 0.5 Ordinary time' },
                { selection: fixture.awayTeam, odds: fixture.awayMinusHalfOdds, handicap: -0.5, market: 'Asian Handicap 0.5 Ordinary time' }
            ].forEach(candidate => {
                if (!candidate.selection || !Number(candidate.odds || 0)) return;
                if (Math.abs(Number(candidate.odds) - Number(odds || 0)) > 0.011) return;
                retroCandidates.push({ fixture, selection: candidate.selection });
            });
        });

        const uniqueCandidates = Array.from(new Map(
            retroCandidates.map(candidate => [
                `${candidate.fixture.gameId}:${candidate.selection.toLowerCase()}:${candidate.market || '3way'}:${candidate.handicap ?? ''}`,
                candidate
            ])
        ).values());

        if (uniqueCandidates.length !== 1) return null;
        const retro = uniqueCandidates[0];
        return {
            ...retro.fixture,
            placedSelection: retro.selection,
            placedHandicap: retro.handicap,
            market: retro.market || retro.fixture.market,
            linkedBy: 'unique-reviewed-odds'
        };
    }

    function getReviewedOddsForFixtureSelection(fixture) {
        const selection = String(fixture?.placedSelection || '').replace(/\s*\([^)]*\)\s*$/, '').trim().toLowerCase();
        if (!selection) return 0;
        const isMinusHalf = Math.abs(Number(fixture.placedHandicap) + 0.5) < 0.001;
        if (selection === String(fixture.homeTeam || '').trim().toLowerCase()) return Number(isMinusHalf ? fixture.homeMinusHalfOdds : fixture.homeOdds || 0);
        if (selection === String(fixture.awayTeam || '').trim().toLowerCase()) return Number(isMinusHalf ? fixture.awayMinusHalfOdds : fixture.awayOdds || 0);
        if (/^(draw|tie)$/i.test(selection)) return Number(fixture.drawOdds || 0);
        return 0;
    }

    function getPendingFootballBetCaptures() {
        const now = Date.now();
        const linkedClicks = new Set(openBets
            .map(bet => Number(bet.fixture?.linkedClickAt || 0))
            .filter(Boolean));
        return loadFootballFixtureRecords().flatMap(fixture => {
            return (fixture.betClicks || [])
                .filter(click => now - Number(click.clickedAt || 0) <= FOOTBALL_PENDING_BET_VISIBLE_MS)
                .filter(click => !linkedClicks.has(Number(click.clickedAt || 0)))
                .map(click => ({ fixture, click }));
        }).sort((a, b) => Number(b.click.clickedAt || 0) - Number(a.click.clickedAt || 0));
    }

    function showFootballBetCaptureNotice(fixture, selection, odds) {
        document.getElementById('tbp-football-capture-notice')?.remove();
        const notice = document.createElement('div');
        notice.id = 'tbp-football-capture-notice';
        notice.style.cssText = 'position:fixed; top:72px; right:20px; max-width:340px; padding:9px 12px; border-radius:6px; background:#275a7a; border:1px solid #59a7d3; color:#fff; z-index:1000000; font:12px Segoe UI,sans-serif; box-shadow:0 5px 18px rgba(0,0,0,.65);';
        notice.textContent = `Bet click captured: ${fixture.homeTeam} v ${fixture.awayTeam} — ${selection} x${Number(odds || 0).toFixed(2)}. Refresh after Torn confirms the bet.`;
        document.body.appendChild(notice);
        setTimeout(() => notice.remove(), 5000);
    }

    function recordFootballOddsForItem(item, href = '') {
        if (!footballOddsHistoryEnabled || document.visibilityState !== 'visible' || !isReviewableBookiePage()) return 0;

        const reviewSport = getReviewSport(href) || getReviewSport();
        const market = reviewSport === 'hockey'
            ? (getHockeyThreeWayMarket(item) || getHockeyOvertimeMarket(item))
            : getThreeWayMarket(item);
        if (!market) return 0;

        const rawGameId = getFootballGameId(item, href);
        if (!rawGameId) return 0;
        const gameId = reviewSport === 'hockey' ? `hockey:${rawGameId}` : rawGameId;

        const matchElement = item.querySelector('.matchName p, .pop-game .name p');
        const matchTitle = String(matchElement?.title || matchElement?.textContent || '')
            .replace(/\s+/g, ' ')
            .trim();
        const observedAt = Date.now();
        const startTimestamp = parseFootballStartTimestamp(item);
        const history = loadFootballOddsHistory();
        const game = history.games[gameId] || { matchTitle, lastViewedAt: 0, selections: {} };
        game.matchTitle = matchTitle;
        game.lastViewedAt = observedAt;
        game.startTimestamp = startTimestamp || Number(game.startTimestamp || 0);

        if (game.startTimestamp && game.startTimestamp <= observedAt) {
            delete history.games[gameId];
            saveFootballOddsHistory(history);
            updateFootballOddsChangeStrip();
            return 0;
        }

        let recorded = 0;
        const visibleChanges = [];
        const comparisonMarkets = reviewSport === 'hockey'
            ? [getHockeyThreeWayMarket(item), getHockeyOvertimeMarket(item)].filter(Boolean)
            : [market, getHalfGoalAsianHandicapMarket(item)].filter(Boolean);
        const rows = comparisonMarkets.flatMap(comparisonMarket => {
            return Array.from(comparisonMarket.querySelectorAll(':scope > li.bets'))
                .filter(row => row.querySelector('.bet-cell.result') && row.querySelector('.bet-cell.odds.decimal'))
                .map(row => ({ row, marketName: getMarketName(comparisonMarket) }));
        });

        rows.forEach(({ row, marketName }) => {
            // Keep our display text out of both selection keys and odds parsing
            // when the same row is observed more than once.
            row.querySelectorAll('.tbp-odds-delta').forEach(badge => badge.remove());
            const selection = String(row.querySelector('.bet-cell.result')?.textContent || '')
                .replace(/\s+/g, ' ')
                .trim();
            const oddsCell = row.querySelector('.bet-cell.odds.decimal');
            const odds = parseDecimalMultiplier(oddsCell?.textContent);
            if (!selection || !odds) return;

            const selectionKey = reviewSport === 'hockey'
                ? `${marketName.toLowerCase()}|${selection.toLowerCase()}`
                : selection.toLowerCase();
            const observations = Array.isArray(game.selections[selectionKey])
                ? game.selections[selectionKey]
                : [];
            const previous = observations[observations.length - 1] || null;
            const delta = previous ? odds - Number(previous.odds || 0) : 0;

            if (!previous || Math.abs(delta) > 0.0001) {
                observations.push({ odds, observedAt, firstObservedAt: observedAt });
                if (observations.length > MAX_ODDS_OBSERVATIONS_PER_SELECTION) {
                    observations.splice(0, observations.length - MAX_ODDS_OBSERVATIONS_PER_SELECTION);
                }
            } else {
                previous.observedAt = observedAt;
            }
            game.selections[selectionKey] = observations;
            recorded++;

            oddsCell.dataset.tbpObservedAt = String(observedAt);
            if (previous && Math.abs(delta) > 0.0001) {
                const badge = document.createElement('span');
                const isUp = delta > 0;
                badge.className = `tbp-odds-delta ${isUp ? 'tbp-odds-delta-up' : 'tbp-odds-delta-down'}`;
                // Generated display text does not pollute native textContent
                // used by fixture capture and market calculations elsewhere.
                badge.dataset.deltaText = `${isUp ? '+' : '−'}${Math.abs(delta).toFixed(2)}`;
                badge.setAttribute('aria-label', `Odds change ${badge.dataset.deltaText}`);
                badge.title = `Previous x${Number(previous.odds).toFixed(2)} at ${new Date(previous.observedAt).toLocaleString()}; viewed now at ${new Date(observedAt).toLocaleString()}.`;
                // Mobile moves the betting controls below the odds cells. Put
                // movement next to the team name, never behind the Bet button.
                row.querySelector('.bet-cell.result').appendChild(badge);
                visibleChanges.push({ selection, market: marketName, delta, odds, previousOdds: Number(previous.odds || 0) });
            }
        });

        if (visibleChanges.length) {
            game.latestChanges = { observedAt, changes: visibleChanges };
        }

        history.games[gameId] = game;
        saveFootballOddsHistory(history);
        updateFootballOddsChangeStrip();
        return recorded;
    }

    let pendingFootballOddsObserver = null;
    let pendingFootballOddsTimeout = null;
    let pendingFootballOddsSettleTimeout = null;

    function watchManuallyOpenedFootballGame(href) {
        pendingFootballOddsObserver?.disconnect();
        if (pendingFootballOddsTimeout) clearTimeout(pendingFootballOddsTimeout);
        if (pendingFootballOddsSettleTimeout) clearTimeout(pendingFootballOddsSettleTimeout);

        const openedAt = Date.now();
        const reviewSport = getReviewSport(href);

        const tryRecord = () => {
            if (document.visibilityState !== 'visible') return false;
            const item = findFootballItemForHref(href);
            const info = item?.querySelector('.info-wrap');
            if (!item?.classList.contains('active') || info?.style?.display === 'none') return false;
            const primaryMarket = reviewSport === 'hockey'
                ? (getHockeyThreeWayMarket(item) || getHockeyOvertimeMarket(item))
                : getThreeWayMarket(item);
            if (!primaryMarket) {
                if (reviewSport !== 'hockey' || Date.now() - openedAt < 2500) return false;
                if (guidedFootballSession.active) {
                    recordGuidedFootballResult(href, { scanned: 1, matched: 0, matchType: null, marketMath: null });
                }
            } else {
                if (footballOddsHistoryEnabled) recordFootballOddsForItem(item, href);
                if (footballScanEnabled || guidedFootballSession.active) {
                    const scanResult = scanReviewItem(item, href);
                    recordGuidedFootballResult(href, scanResult);
                }
            }

            pendingFootballOddsObserver?.disconnect();
            pendingFootballOddsObserver = null;
            if (pendingFootballOddsTimeout) clearTimeout(pendingFootballOddsTimeout);
            pendingFootballOddsTimeout = null;
            if (pendingFootballOddsSettleTimeout) clearTimeout(pendingFootballOddsSettleTimeout);
            pendingFootballOddsSettleTimeout = null;
            return true;
        };

        const scheduleRecord = () => {
            if (!pendingFootballOddsObserver) return;
            if (pendingFootballOddsSettleTimeout) clearTimeout(pendingFootballOddsSettleTimeout);
            pendingFootballOddsSettleTimeout = setTimeout(() => tryRecord(), 400);
        };

        pendingFootballOddsObserver = new MutationObserver(scheduleRecord);
        pendingFootballOddsObserver.observe(document.body, { childList: true, subtree: true });
        scheduleRecord();
        if (reviewSport === 'hockey') setTimeout(scheduleRecord, 2600);
        pendingFootballOddsTimeout = setTimeout(() => {
            pendingFootballOddsObserver?.disconnect();
            pendingFootballOddsObserver = null;
            if (pendingFootballOddsSettleTimeout) clearTimeout(pendingFootballOddsSettleTimeout);
            pendingFootballOddsSettleTimeout = null;
            pendingFootballOddsTimeout = null;
        }, 10000);
    }

    function scanFootballItem(item, href = '') {
        if (item.classList.contains('disabled')) return { scanned: 0, matched: 0 };

        const sport = String(item.querySelector('li.game')?.title || '').trim().toLowerCase();
        if (sport && sport !== 'football') return { scanned: 0, matched: 0 };

        const matchElement = item.querySelector('.matchName p, .pop-game .name p');
        const matchTitle = String(matchElement?.title || matchElement?.textContent || '').replace(/\s+/g, ' ').trim();
        if (!matchTitle) return { scanned: 0, matched: 0 };

        const fixtureDetails = getFootballFixtureDetails(item, href);
        const homeName = fixtureDetails.homeTeam || String(
            matchElement.querySelector('b')?.textContent || matchTitle.split(/\s+v\s+/i)[0] || ''
        ).replace(/\s+/g, ' ').trim();

        const market = getThreeWayMarket(item);
        if (!market) return { scanned: 0, matched: 0 };
        if (!market.querySelector('[data-tbp-observed-at]')) recordFootballOddsForItem(item, href);
        const marketMath = analyzeFootballMarketMath(item, fixtureDetails);

        const rows = Array.from(market.querySelectorAll(':scope > li.bets')).filter(row => {
            return row.querySelector('.bet-cell.result') && row.querySelector('.bet-cell.odds.decimal');
        });
        if (rows.length !== 3) return { scanned: 0, matched: 0 };

        const homeRow = rows.find(row => {
            const result = String(row.querySelector('.bet-cell.result')?.textContent || '')
                .replace(/\s+/g, ' ')
                .trim();
            return result.toLowerCase() === homeName.toLowerCase();
        }) || rows[0];

        const awayName = fixtureDetails.awayTeam;
        const awayRow = rows.find(row => {
            const result = String(row.querySelector('.bet-cell.result')?.textContent || '')
                .replace(/\s+/g, ' ')
                .trim();
            return awayName && result.toLowerCase() === awayName.toLowerCase();
        }) || rows.find(row => {
            if (row === homeRow) return false;
            const result = String(row.querySelector('.bet-cell.result')?.textContent || '')
                .replace(/\s+/g, ' ')
                .trim();
            return !/^(draw|tie)$/i.test(result);
        }) || rows[2];

        const rowIsSuspended = row => row.querySelector('.input-money-group')?.classList.contains('disabled')
            || row.querySelector('input.amount')?.value === 'Suspended';
        const homeOdds = parseDecimalMultiplier(homeRow.querySelector('.bet-cell.odds.decimal')?.textContent);
        const awayOdds = parseDecimalMultiplier(awayRow.querySelector('.bet-cell.odds.decimal')?.textContent);
        const homeMinusHalf = getMinusHalfOdds(item, homeName);
        const awayMinusHalf = getMinusHalfOdds(item, awayName);
        const homeMinusOne = getAsianHandicapOdds(item, homeName, -1);
        const homeThreeWayAvailable = Boolean(homeOdds) && !rowIsSuspended(homeRow);
        const awayThreeWayAvailable = Boolean(awayOdds) && !rowIsSuspended(awayRow);
        const homeMinusHalfAvailable = Boolean(homeMinusHalf?.odds) && !rowIsSuspended(homeMinusHalf.row);
        const awayMinusHalfAvailable = Boolean(awayMinusHalf?.odds) && !rowIsSuspended(awayMinusHalf.row);
        const homeMinusOneAvailable = Boolean(homeMinusOne?.odds) && !footballBetRowIsSuspended(homeMinusOne.row);
        const homeBestOdds = Math.max(homeThreeWayAvailable ? homeOdds : 0, homeMinusHalfAvailable ? homeMinusHalf.odds : 0);
        const awayBestOdds = Math.max(awayThreeWayAvailable ? awayOdds : 0, awayMinusHalfAvailable ? awayMinusHalf.odds : 0);
        const homeUsesMinusHalf = homeMinusHalfAvailable && Number(homeMinusHalf.odds) > Number(homeThreeWayAvailable ? homeOdds : 0);
        const awayUsesMinusHalf = awayMinusHalfAvailable && Number(awayMinusHalf.odds) > Number(awayThreeWayAvailable ? awayOdds : 0);
        const homeAvailable = Boolean(homeBestOdds);
        const awayAvailable = Boolean(awayBestOdds);
        if (!homeAvailable && !awayAvailable) {
            captureReviewedFootballFixture(item, href, market, null);
            renderFootballMarketMathBadges(matchElement, marketMath);
            return { scanned: 1, matched: 0, matchType: null, marketMath };
        }

        item.classList.remove(
            'tbp-football-match',
            'tbp-football-home-green',
            'tbp-football-home-yellow',
            'tbp-football-home-lime',
            'tbp-football-home-olive',
            'tbp-football-home-minus-one',
            'tbp-football-away-orange',
            'tbp-football-hockey-yellow',
            'tbp-football-hockey-green',
            'tbp-football-hockey-moss',
            'tbp-football-hockey-ot-orange',
            'tbp-football-hockey-ot-olive'
        );
        matchElement.querySelectorAll('.tbp-football-badge').forEach(badge => badge.remove());
        item.querySelectorAll('.tbp-football-bookmark-toggle').forEach(toggle => toggle.remove());

        let matchType = null;
        let badgeText = '';
        let badgeTitle = '';
        if (homeThreeWayAvailable && homeOdds < FOOTBALL_HOME_MINUS_ONE_ML_MAX && homeMinusOneAvailable) {
            matchType = 'home-minus-one';
            badgeText = `HOME ML x${homeOdds.toFixed(2)} · -1`;
            badgeTitle = `${homeName} moneyline x${homeOdds.toFixed(2)} with active Asian Handicap -1 at x${Number(homeMinusOne.odds).toFixed(2)}`;
        } else if (homeAvailable && homeBestOdds >= FOOTBALL_HOME_YELLOW_MIN && homeBestOdds <= FOOTBALL_HOME_YELLOW_MAX) {
            matchType = 'home-yellow';
            badgeText = `HOME ${homeUsesMinusHalf ? '-0.5 ' : ''}x${homeBestOdds.toFixed(2)}`;
            badgeTitle = homeUsesMinusHalf
                ? `${homeName} -0.5 — +${(homeBestOdds - Number(homeOdds || 0)).toFixed(2)} versus 3-Way`
                : `${homeName} — 3-Way Ordinary time`;
        } else if (homeAvailable && homeBestOdds >= FOOTBALL_HOME_LIME_MIN && homeBestOdds <= FOOTBALL_HOME_LIME_MAX) {
            matchType = 'home-lime';
            badgeText = `HOME ${homeUsesMinusHalf ? '-0.5 ' : ''}x${homeBestOdds.toFixed(2)}`;
            badgeTitle = homeUsesMinusHalf
                ? `${homeName} -0.5 — +${(homeBestOdds - Number(homeOdds || 0)).toFixed(2)} versus 3-Way`
                : `${homeName} — 3-Way Ordinary time`;
        } else if (homeAvailable && homeBestOdds >= FOOTBALL_HOME_GREEN_MIN && homeBestOdds <= FOOTBALL_HOME_GREEN_MAX) {
            matchType = 'home-green';
            badgeText = `HOME ${homeUsesMinusHalf ? '-0.5 ' : ''}x${homeBestOdds.toFixed(2)}`;
            badgeTitle = homeUsesMinusHalf
                ? `${homeName} -0.5 — +${(homeBestOdds - Number(homeOdds || 0)).toFixed(2)} versus 3-Way`
                : `${homeName} — 3-Way Ordinary time`;
        } else if (homeAvailable && homeBestOdds >= FOOTBALL_HOME_OLIVE_MIN && homeBestOdds <= FOOTBALL_HOME_OLIVE_MAX) {
            matchType = 'home-olive';
            badgeText = `HOME ${homeUsesMinusHalf ? '-0.5 ' : ''}x${homeBestOdds.toFixed(2)}`;
            badgeTitle = homeUsesMinusHalf
                ? `${homeName} -0.5 — +${(homeBestOdds - Number(homeOdds || 0)).toFixed(2)} versus 3-Way`
                : `${homeName} — 3-Way Ordinary time`;
        } else if (awayAvailable && awayBestOdds >= FOOTBALL_AWAY_ODDS_MIN && awayBestOdds <= FOOTBALL_AWAY_ODDS_MAX) {
            matchType = 'away-orange';
            badgeText = `AWAY ${awayUsesMinusHalf ? '-0.5 ' : ''}x${awayBestOdds.toFixed(2)}`;
            badgeTitle = awayUsesMinusHalf
                ? `${awayName || 'Away team'} -0.5 — +${(awayBestOdds - Number(awayOdds || 0)).toFixed(2)} versus 3-Way`
                : `${awayName || 'Away team'} — 3-Way Ordinary time`;
        }

        const fixtureRecord = captureReviewedFootballFixture(item, href, market, matchType);
        if (!matchType) {
            renderFootballMarketMathBadges(matchElement, marketMath);
            return { scanned: 1, matched: 0, matchType: null, marketMath };
        }

        item.classList.add('tbp-football-match', `tbp-football-${matchType}`);
        const badge = document.createElement('span');
        badge.className = `tbp-football-badge tbp-football-color-badge tbp-football-badge-${matchType}`;
        badge.textContent = badgeText;
        badge.title = badgeTitle;
        matchElement.appendChild(badge);
        renderFootballBookmarkToggle(matchElement, {
            ...fixtureRecord,
            href,
            matchType,
            badgeText,
            badgeTitle
        });
        renderFootballMarketMathBadges(matchElement, marketMath);
        return { scanned: 1, matched: 1, matchType, marketMath };
    }

    function scanHockeyItem(item, href = '') {
        if (item.classList.contains('disabled')) return { scanned: 0, matched: 0 };
        const sport = String(item.querySelector('li.game')?.title || '').trim().toLowerCase();
        if (sport && !sport.includes('hockey')) return { scanned: 0, matched: 0 };

        const matchElement = item.querySelector('.matchName p, .pop-game .name p');
        const matchTitle = String(matchElement?.title || matchElement?.textContent || '').replace(/\s+/g, ' ').trim();
        if (!matchTitle) return { scanned: 0, matched: 0 };
        const fixtureDetails = getFootballFixtureDetails(item, href);
        const homeKey = normalizeScoreTeamName(fixtureDetails.homeTeam);
        const regularMarket = getHockeyThreeWayMarket(item);
        const overtimeMarket = getHockeyOvertimeMarket(item);
        if (!regularMarket && !overtimeMarket) return { scanned: 0, matched: 0 };
        if ([regularMarket, overtimeMarket].filter(Boolean).some(market => !market.querySelector('[data-tbp-observed-at]'))) {
            recordFootballOddsForItem(item, href);
        }

        const marketCandidates = (market, marketKind) => {
            const rows = getThreeWayRows(market).map(entry => ({
                ...entry,
                available: Boolean(entry.odds) && !footballBetRowIsSuspended(entry.row)
            }));
            const home = rows.find(entry => normalizeScoreTeamName(entry.selection) === homeKey);
            return [
                home?.available ? { ...home, side: 'HOME', market, marketKind } : null
            ].filter(Boolean);
        };
        const selectBaseRange = candidates => candidates.find(entry =>
            entry.odds >= HOCKEY_ML_YELLOW_MIN && entry.odds <= HOCKEY_ML_YELLOW_MAX
        ) || candidates.find(entry =>
            entry.odds >= HOCKEY_ML_GREEN_MIN && entry.odds <= HOCKEY_ML_GREEN_MAX
        ) || null;
        const regularCandidates = marketCandidates(regularMarket, 'regular');
        const regularSelected = selectBaseRange(regularCandidates) || regularCandidates.find(entry =>
            entry.odds >= HOCKEY_3WAY_MOSS_MIN && entry.odds <= HOCKEY_3WAY_MOSS_MAX
        ) || null;
        const overtimeSelected = selectBaseRange(marketCandidates(overtimeMarket, 'overtime'));
        const selected = overtimeSelected || regularSelected;
        const matchTypeFor = candidate => {
            if (!candidate) return null;
            if (candidate.marketKind === 'overtime') {
                return candidate.odds <= HOCKEY_ML_YELLOW_MAX ? 'hockey-ot-orange' : 'hockey-ot-olive';
            }
            if (candidate.odds <= HOCKEY_ML_YELLOW_MAX) return 'hockey-yellow';
            if (candidate.odds <= HOCKEY_ML_GREEN_MAX) return 'hockey-green';
            return 'hockey-moss';
        };
        const matchType = matchTypeFor(selected);

        item.classList.remove(
            'tbp-football-match',
            'tbp-football-home-green',
            'tbp-football-home-yellow',
            'tbp-football-home-lime',
            'tbp-football-home-olive',
            'tbp-football-home-minus-one',
            'tbp-football-away-orange',
            'tbp-football-hockey-yellow',
            'tbp-football-hockey-green',
            'tbp-football-hockey-moss',
            'tbp-football-hockey-ot-orange',
            'tbp-football-hockey-ot-olive'
        );
        matchElement.querySelectorAll('.tbp-football-badge').forEach(badge => badge.remove());
        item.querySelectorAll('.tbp-football-bookmark-toggle').forEach(toggle => toggle.remove());

        const fixtureRecord = captureReviewedHockeyFixture(item, href, selected?.market || regularMarket || overtimeMarket, matchType, selected);
        if (!matchType || !selected) return { scanned: 1, matched: 0, matchType: null, marketMath: null };

        const matchedMarkets = [regularSelected, overtimeSelected].filter(Boolean);
        const badgeTextFor = candidate => `${candidate.marketKind === 'overtime' ? 'OT' : 'REG'} ${candidate.side} x${Number(candidate.odds).toFixed(2)}`;
        const badgeTitleFor = candidate => `${candidate.selection} — ${getMarketName(candidate.market)}`;
        const badgeText = matchedMarkets.map(badgeTextFor).join(' · ');
        const badgeTitle = matchedMarkets.map(badgeTitleFor).join(' | ');
        item.classList.add('tbp-football-match', `tbp-football-${matchType}`);
        matchedMarkets.forEach(candidate => {
            const candidateType = matchTypeFor(candidate);
            const badge = document.createElement('span');
            badge.className = `tbp-football-badge tbp-football-color-badge tbp-football-badge-${candidateType}`;
            badge.textContent = badgeTextFor(candidate);
            badge.title = badgeTitleFor(candidate);
            matchElement.appendChild(badge);
        });
        renderFootballBookmarkToggle(matchElement, {
            ...fixtureRecord,
            href,
            matchType,
            badgeText,
            badgeTitle
        });
        return { scanned: 1, matched: 1, matchType, marketMath: null };
    }

    function scanReviewItem(item, href = '') {
        const sport = getReviewSport(href) || getReviewSport();
        return sport === 'hockey' ? scanHockeyItem(item, href) : scanFootballItem(item, href);
    }

    function scanLoadedFootballGames() {
        if (!guidedFootballSession.active) clearFootballHighlights();

        if (!footballScanEnabled) {
            return { error: 'Enable Football/Hockey odds scanning in Settings first.' };
        }
        if (!isReviewableBookiePage()) {
            return { error: 'Open the Football or Hockey section of Torn Bookie before scanning.' };
        }
        if (document.visibilityState !== 'visible') {
            return { error: 'The Bookie sport page must be visible while scanning.' };
        }

        let scanned = 0;
        let matched = 0;

        document.querySelectorAll('li.c-pointer').forEach(item => {
            const result = scanReviewItem(item);
            scanned += result.scanned;
            matched += result.matched;
        });

        return { scanned, matched };
    }

    let guidedFootballSession = {
        active: false,
        sport: '',
        hrefs: [],
        index: -1,
        results: {},
        loading: false,
        loadingHref: '',
        loadingError: ''
    };
    let guidedFootballHighlightObserver = null;
    let guidedFootballHighlightTimer = null;
    let guidedFootballLoadTimer = null;

    function stopGuidedFootballHighlightKeeper() {
        guidedFootballHighlightObserver?.disconnect();
        guidedFootballHighlightObserver = null;
        if (guidedFootballHighlightTimer) clearTimeout(guidedFootballHighlightTimer);
        guidedFootballHighlightTimer = null;
    }

    function resetGuidedFootballSession() {
        stopGuidedFootballHighlightKeeper();
        if (guidedFootballLoadTimer) clearTimeout(guidedFootballLoadTimer);
        guidedFootballLoadTimer = null;
        guidedFootballSession = {
            active: false,
            sport: '',
            hrefs: [],
            index: -1,
            results: {},
            loading: false,
            loadingHref: '',
            loadingError: ''
        };
    }

    function startGuidedFootballLoading(href) {
        if (guidedFootballLoadTimer) clearTimeout(guidedFootballLoadTimer);
        guidedFootballSession.loading = true;
        guidedFootballSession.loadingHref = href;
        guidedFootballSession.loadingError = '';
        guidedFootballLoadTimer = setTimeout(() => {
            guidedFootballLoadTimer = null;
            if (!guidedFootballSession.active
                || !guidedFootballSession.loading
                || guidedFootballSession.loadingHref !== href) return;
            guidedFootballSession.loading = false;
            guidedFootballSession.loadingHref = '';
            guidedFootballSession.loadingError = 'The game review did not finish loading. Press Game Review to continue, or press End and restart to retry this game.';
            updateGuidedFootballControls();
        }, GUIDED_FOOTBALL_LOAD_TIMEOUT_MS);
    }

    function finishGuidedFootballLoading(href) {
        if (!guidedFootballSession.loading || guidedFootballSession.loadingHref !== href) return;
        if (guidedFootballLoadTimer) clearTimeout(guidedFootballLoadTimer);
        guidedFootballLoadTimer = null;
        guidedFootballSession.loading = false;
        guidedFootballSession.loadingHref = '';
        guidedFootballSession.loadingError = '';
    }

    function guidedFootballFoundCount() {
        return Object.values(guidedFootballSession.results).filter(result => {
            return typeof result === 'string' ? Boolean(result) : Boolean(result?.matchType);
        }).length;
    }

    function guidedFootballButtonText() {
        if (!guidedFootballSession.active) return 'Game Review';
        const position = Math.max(0, guidedFootballSession.index + 1);
        const total = guidedFootballSession.hrefs.length;
        const found = guidedFootballFoundCount();
        return position >= total
            ? `Reviewed ${position}/${total} · ${found} found`
            : `Next ${position}/${total} · ${found} found`;
    }

    function updateGuidedFootballControls() {
        const reviewBtn = document.getElementById('tbp-football-guide-btn');
        const loadingIndicator = document.getElementById('tbp-football-guide-loading');
        const loading = Boolean(guidedFootballSession.loading);
        if (reviewBtn) {
            reviewBtn.textContent = guidedFootballButtonText();
            const complete = guidedFootballSession.active
                && guidedFootballSession.index >= guidedFootballSession.hrefs.length - 1;
            reviewBtn.disabled = loading || complete;
            reviewBtn.title = loading
                ? `Loading and calculating game ${guidedFootballSession.index + 1} of ${guidedFootballSession.hrefs.length}.`
                : guidedFootballSession.loadingError
                    ? guidedFootballSession.loadingError
                    : complete
                        ? `Review complete: ${guidedFootballFoundCount()} found. Press End to clear the review.`
                        : guidedFootballSession.active
                            ? `Press once to open the next game; ${guidedFootballFoundCount()} found so far.`
                            : 'Start a review of up to 20 upcoming Football or Hockey games.';
        }
        if (loadingIndicator) {
            loadingIndicator.classList.toggle('visible', loading);
            loadingIndicator.textContent = loading
                ? `Loading ${guidedFootballSession.index + 1}/${guidedFootballSession.hrefs.length}`
                : '';
            loadingIndicator.title = loading
                ? 'Expanding markets and running the odds checks for this game.'
                : '';
        }
    }

    function restoreGuidedFootballHighlights() {
        if (!guidedFootballSession.active || document.visibilityState !== 'visible' || !isReviewableBookiePage()) return;
        const colorClasses = [
            'tbp-football-home-green',
            'tbp-football-home-yellow',
            'tbp-football-home-lime',
            'tbp-football-home-olive',
            'tbp-football-home-minus-one',
            'tbp-football-away-orange',
            'tbp-football-hockey-yellow',
            'tbp-football-hockey-green',
            'tbp-football-hockey-moss',
            'tbp-football-hockey-ot-orange',
            'tbp-football-hockey-ot-olive'
        ];
        Object.entries(guidedFootballSession.results).forEach(([href, storedResult]) => {
            const result = typeof storedResult === 'string'
                ? { matchType: storedResult, marketMath: null }
                : storedResult || { matchType: null, marketMath: null };
            const item = findFootballItemForHref(href);
            if (!item) return;
            if (result.matchType) {
                const desiredClass = `tbp-football-${result.matchType}`;
                const hasWrongColor = colorClasses.some(className => className !== desiredClass && item.classList.contains(className));
                if (!item.classList.contains('tbp-football-match') || !item.classList.contains(desiredClass) || hasWrongColor) {
                    item.classList.remove('tbp-football-match', ...colorClasses);
                    item.classList.add('tbp-football-match', desiredClass);
                }
            }
            const matchElement = item.querySelector('.matchName p, .pop-game .name p');
            const shouldHaveMathLine = Boolean(result.marketMath?.guaranteedMoney)
                || Boolean((result.marketMath?.alerts || []).some(alert => alert.code !== 'ARB'));
            if (matchElement && shouldHaveMathLine && !matchElement.querySelector('.tbp-football-market-math-line')) {
                renderFootballMarketMathBadges(matchElement, result.marketMath);
            }
        });
    }

    function scheduleGuidedFootballHighlightRestore() {
        if (!guidedFootballSession.active || document.visibilityState !== 'visible' || !isReviewableBookiePage()) return;
        if (guidedFootballHighlightTimer) clearTimeout(guidedFootballHighlightTimer);
        guidedFootballHighlightTimer = setTimeout(() => {
            guidedFootballHighlightTimer = null;
            restoreGuidedFootballHighlights();
        }, 75);
    }

    function startGuidedFootballHighlightKeeper() {
        stopGuidedFootballHighlightKeeper();
        if (!guidedFootballSession.active || document.visibilityState !== 'visible' || !isReviewableBookiePage()) return;
        guidedFootballHighlightObserver = new MutationObserver(scheduleGuidedFootballHighlightRestore);
        guidedFootballHighlightObserver.observe(document.body, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['class']
        });
        restoreGuidedFootballHighlights();
    }

    function recordGuidedFootballResult(href, result) {
        if (!guidedFootballSession.active
            || !guidedFootballSession.hrefs.includes(href)
            || Object.prototype.hasOwnProperty.call(guidedFootballSession.results, href)) return;

        guidedFootballSession.results[href] = result;
        finishGuidedFootballLoading(href);
        restoreGuidedFootballHighlights();
        updateGuidedFootballControls();
    }

    function endGuidedFootballReview({ leftFootball = false } = {}) {
        const wasActive = guidedFootballSession.active;
        const reviewSport = guidedFootballSession.sport || getReviewSport() || 'football';
        resetGuidedFootballSession();
        clearFootballHighlights();
        if (wasActive && !leftFootball && isReviewableBookiePage()) location.hash = `#/${reviewSport}/`;
        render();
    }

    function getGuidedFootballCandidates() {
        const seen = new Set();
        const reviewSport = getReviewSport();
        return Array.from(document.querySelectorAll('li.c-pointer'))
            .filter(item => {
                if (item.classList.contains('disabled')) return false;
                const startTitle = String(item.querySelector('.state-wrap .state')?.title || '');
                return /^Due to start at/i.test(startTitle);
            })
            .map(item => item.querySelector(`a[href*="#/${reviewSport}/"]`)?.getAttribute('href') || '')
            .filter(href => {
                if (!new RegExp(`^#/${reviewSport}/\\d+$`, 'i').test(href) || seen.has(href)) return false;
                seen.add(href);
                return true;
            })
            .slice(0, MAX_GUIDED_FOOTBALL_GAMES);
    }

    function advanceGuidedFootballReview() {
        if (!guidedFootballReviewEnabled) {
            return { error: 'Enable Bookie Game Review in Settings first.' };
        }
        const reviewSport = getReviewSport();
        const reviewLabel = reviewSport === 'hockey' ? 'Hockey' : 'Football';
        if (!isReviewableBookiePage() || document.visibilityState !== 'visible') {
            return { error: 'Open and actively view the Football or Hockey section before starting Game Review.' };
        }
        if (guidedFootballSession.loading) {
            return { loading: true };
        }

        let started = false;
        if (!guidedFootballSession.active) {
            const hrefs = getGuidedFootballCandidates();
            if (!hrefs.length) return { error: `No upcoming ${reviewLabel} games are currently available in the loaded list.` };
            guidedFootballSession = {
                active: true,
                sport: reviewSport,
                hrefs,
                index: -1,
                results: {},
                loading: false,
                loadingHref: '',
                loadingError: ''
            };
            startGuidedFootballHighlightKeeper();
            started = true;
        }

        if (guidedFootballSession.index >= guidedFootballSession.hrefs.length - 1) {
            return {
                complete: true,
                total: guidedFootballSession.hrefs.length,
                matched: guidedFootballFoundCount()
            };
        }

        const nextIndex = guidedFootballSession.index + 1;
        const href = guidedFootballSession.hrefs[nextIndex];
        const link = Array.from(document.querySelectorAll(`a[href*="#/${guidedFootballSession.sport || reviewSport}/"]`))
            .find(candidate => candidate.getAttribute('href') === href);
        if (!link) {
            clearFootballHighlights();
            resetGuidedFootballSession();
            return { error: `The ${reviewLabel} list changed. Press Game Review again to start a fresh session.` };
        }

        guidedFootballSession.index = nextIndex;
        startGuidedFootballLoading(href);
        link.click();
        return {
            complete: false,
            started,
            position: nextIndex + 1,
            total: guidedFootballSession.hrefs.length,
            matched: guidedFootballFoundCount()
        };
    }

    function render() {
        ensurePanelMounted();
        if (isMinimized) {
            container.className = 'minimized';
            container.innerHTML = 'B';
            container.onclick = () => {
                minimizeChainAssistant();
                minimizeTrainingAssistant();
                isMinimized = false;
                container.onclick = null;
                saveData();
                render();
            };
            return;
        }

        const defaultVisibleTab = goalsFeatureEnabled ? 'goals' : openTabEnabled ? 'open' : 'daily';
        if (!showDebug && activeTab === 'debug') activeTab = defaultVisibleTab;
        if (activeTab === 'today'
            || (!openTabEnabled && activeTab === 'open')
            || (!goalsFeatureEnabled && activeTab === 'goals')
            || (!budgetFeatureEnabled && activeTab === 'budget')
            || (!loanFeatureEnabled && activeTab === 'loans')) activeTab = defaultVisibleTab;

        container.className = '';
        const footballBookmarkCount = Object.keys(loadFootballBookmarks().games || {}).length;

        container.innerHTML = `
            <div class="tbp-header">
                <div class="tbp-header-title">
                    <strong>Bookie Panel</strong><span class="tbp-muted" style="font-size:9px;">v${SCRIPT_VERSION}</span>
                    ${footballScanEnabled && !guidedFootballReviewEnabled ? '<button class="tbp-btn tbp-scan-btn" id="tbp-football-scan-btn">Scan Games</button>' : ''}
                    ${guidedFootballReviewEnabled ? `<button class="tbp-btn tbp-guide-btn" id="tbp-football-guide-btn">${guidedFootballButtonText()}</button>` : ''}
                    <span class="tbp-football-bookmark-count" id="tbp-football-bookmark-count" style="${footballBookmarkCount ? '' : 'display:none;'}">★ ${footballBookmarkCount}</span>
                    ${guidedFootballReviewEnabled ? '<span class="tbp-guide-loading" id="tbp-football-guide-loading" aria-live="polite"></span>' : ''}
                    ${guidedFootballReviewEnabled && guidedFootballSession.active ? '<button class="tbp-btn tbp-btn-danger" id="tbp-football-end-guide-btn">End</button>' : ''}
                </div>
                <button class="tbp-btn" id="tbp-hide-btn" style="background:transparent; color:#888;">_</button>
            </div>

            <div class="tbp-odds-change-strip" id="tbp-odds-change-strip"></div>

            <div class="tbp-tabs">
                ${openTabEnabled ? `<div class="tbp-tab ${activeTab === 'open' ? 'active' : ''}" data-tab="open">Open</div>` : ''}
                ${goalsFeatureEnabled ? `<div class="tbp-tab ${activeTab === 'goals' ? 'active' : ''}" data-tab="goals">Goals</div>` : ''}
                ${budgetFeatureEnabled ? `<div class="tbp-tab ${activeTab === 'budget' ? 'active' : ''}" data-tab="budget">Budget</div>` : ''}
                ${loanFeatureEnabled ? `<div class="tbp-tab ${activeTab === 'loans' ? 'active' : ''}" data-tab="loans">Loans${loanDueCount() ? ' !' : ''}</div>` : ''}
                <div class="tbp-tab ${activeTab === 'daily' ? 'active' : ''}" data-tab="daily">Daily</div>
                <div class="tbp-tab ${activeTab === 'batch' ? 'active' : ''}" data-tab="batch">${batchFeatureEnabled ? 'Batch' : 'Stats'}</div>
                ${showDebug ? `<div class="tbp-tab ${activeTab === 'debug' ? 'active' : ''}" data-tab="debug">Debug</div>` : ''}
                <div class="tbp-tab ${activeTab === 'settings' ? 'active' : ''}" data-tab="settings">Settings</div>
            </div>

            <div class="tbp-content" id="tbp-body"></div>

            <div class="tbp-btn-row" style="padding:10px; margin-top:0; border-top:1px solid #333;">
                <button class="tbp-btn tbp-btn-primary" id="tbp-refresh-btn">Check for New Data</button>
                <button class="tbp-btn" id="tbp-full-rescan-btn">Full Rescan</button>
            </div>
        `;

        const body = document.getElementById('tbp-body');

        if (activeTab === 'open') renderOpen(body);
        if (activeTab === 'goals') renderGoals(body);
        if (activeTab === 'budget') renderBudget(body);
        if (activeTab === 'loans') renderLoans(body);
        if (activeTab === 'daily') renderDaily(body);
        if (activeTab === 'batch') {
            if (batchFeatureEnabled) renderBatch(body);
            else renderStats(body);
        }
        if (activeTab === 'debug') renderDebug(body);
        if (activeTab === 'settings') renderSettings(body);

        attachEvents();
        updateFootballOddsChangeStrip();
    }

    async function budgetDatabaseRecord(snapshot = undefined) {
        const owner = await getCacheOwner();
        if (!owner) throw new Error('Bookie API key required.');
        const db = await openCacheDb();
        try {
            return await new Promise((resolve, reject) => {
                const writing = snapshot !== undefined;
                const transaction = db.transaction(CACHE_STORE_NAME, writing ? 'readwrite' : 'readonly');
                const store = transaction.objectStore(CACHE_STORE_NAME);
                const record = { cacheId: `${owner}:daily-budget`, owner, recordType: 'daily-budget', snapshot, updatedAt: Date.now() };
                const request = writing ? store.put(record) : store.get(record.cacheId);
                let result = null;
                request.onsuccess = () => { result = writing ? record : request.result; };
                transaction.oncomplete = () => resolve(result);
                transaction.onerror = () => reject(transaction.error);
                transaction.onabort = () => reject(transaction.error || new Error('Budget storage transaction aborted.'));
            });
        } finally { db.close(); }
    }

    function initializeBudgetStorage() {
        if (budgetStoragePromise) return budgetStoragePromise;
        budgetStoragePromise = (async () => {
            try {
                const record = await budgetDatabaseRecord();
                if (record && Number(record.updatedAt || 0) >= Number(budgetData?.updatedAt || budgetData?.activityUpdatedAt || budgetData?.calculatedAt || 0)) budgetData = record.snapshot || null;
            } catch (error) { console.warn('Budget database unavailable; using local snapshot.', error); }
            budgetLastActivityAttempt = Number(budgetData?.activityAttemptAt || 0);
            budgetStorageReady = true;
        })();
        return budgetStoragePromise;
    }

    async function persistBudgetSnapshot(snapshot) {
        const next = snapshot ? { ...snapshot, updatedAt: Date.now() } : null;
        let localSaved = false, databaseSaved = false;
        try {
            if (next) {
                const text = JSON.stringify(next);
                localStorage.setItem('tbp_budget_cache', text);
                localSaved = localStorage.getItem('tbp_budget_cache') === text;
            } else { localStorage.removeItem('tbp_budget_cache'); localSaved = true; }
        } catch (error) { console.warn('Budget local storage full; using database.', error); }
        try { await budgetDatabaseRecord(next); databaseSaved = true; }
        catch (error) { console.warn('Budget database write failed.', error); }
        if (!next && !databaseSaved) throw new Error('Could not clear the database budget copy. Try again.');
        if (!databaseSaved && !localSaved) throw new Error('Budget storage is full. Clear a cache category in Settings.');
        return next;
    }

    function budgetErrorText(error) {
        return error?.name === 'QuotaExceededError' ? 'PDA storage is full. Clear a cache category in Settings.' : String(error?.message || error);
    }

    function budgetDayKey(timestamp = Date.now()) {
        const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(timestamp));
        const fields = Object.fromEntries(parts.map(part => [part.type, part.value]));
        return `${fields.year}-${fields.month}-${fields.day}`;
    }

    function budgetDayStart(day) {
        const utc = Date.parse(`${day}T00:00:00Z`);
        const hour = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', hourCycle: 'h23' });
        for (let offset = 0; offset < 9; offset++) {
            const time = utc + offset * 3600000;
            if (budgetDayKey(time) === day && Number(hour.format(new Date(time))) === 0) return time / 1000;
        }
        throw new Error('Could not determine Eastern midnight.');
    }

    function budgetPortfolio(owned, market) {
        if (!Array.isArray(owned?.stocks) || !Array.isArray(market?.stocks)) throw new Error('Torn returned an unreadable stock portfolio.');
        const quotes = new Map(market.stocks.map(stock => [String(stock.id), stock]));
        return owned.stocks.filter(stock => Number(stock.shares) > 0).map(stock => {
            const quote = quotes.get(String(stock.id));
            const price = Number(quote?.market?.price);
            if (!quote || !Number.isFinite(price) || price <= 0) throw new Error(`No valid price returned for stock ${stock.id}.`);
            return { id: String(stock.id), name: quote.name, acronym: quote.acronym, shares: Number(stock.shares), price, value: Number(stock.shares) * price };
        }).sort((a, b) => b.value - a.value);
    }

    function calculateBudgetDay(logs, day) {
        const totals = { spent: 0, won: 0, lost: 0, refunded: 0, bets: 0, net: 0 };
        const seen = new Set();
        for (const log of logs) {
            if (seen.has(String(log.id)) || budgetDayKey(Number(log.timestamp) * 1000) !== day) continue;
            seen.add(String(log.id));
            const type = classifyLog(log), stake = getBetAmount(log);
            if (type === 'placed') { totals.spent += stake; totals.bets++; }
            if (type === 'win') totals.won += (getWinnings(log) || stake) - stake;
            if (type === 'loss') totals.lost += stake;
            if (type === 'refund') totals.refunded += stake;
        }
        totals.net = totals.won - totals.lost;
        return totals;
    }

    function calculateBudgetOpenBets(logs, day = budgetDayKey()) {
        const pending = [];
        const seen = new Set();
        // Budget reserves today's stakes only. Incomplete historical logs are
        // not proof that an old placement is still open.
        for (const log of [...logs].sort((a, b) => Number(a.timestamp) - Number(b.timestamp))) {
            if (budgetDayKey(Number(log.timestamp) * 1000) !== day) continue;
            if (seen.has(String(log.id))) continue;
            seen.add(String(log.id));
            const type = classifyLog(log);
            const key = getSelectionKey(log);
            const stake = getBetAmount(log);
            if (type === 'placed' && stake > 0) {
                pending.push({ id: log.id, key, stake, odds: getOdds(log), timestamp: log.timestamp });
            } else if (['win', 'loss', 'refund'].includes(type)) {
                const candidates = pending.map((bet, index) => ({ bet, index })).filter(({ bet }) => key && bet.key === key && (stake <= 0 || Math.abs(bet.stake - stake) < 1));
                // With no stake in the settlement, only release unambiguous
                // exposure. A missing identifier must never free unrelated bets.
                if (candidates.length && (stake > 0 || candidates.length === 1)) pending.splice(candidates[0].index, 1);
                else if (!key && stake > 0) {
                    const amountMatches = pending.map((bet, index) => ({ bet, index })).filter(({ bet }) => Math.abs(bet.stake - stake) < 1);
                    if (amountMatches.length === 1) pending.splice(amountMatches[0].index, 1);
                }
            }
        }
        return pending.sort((a, b) => Number(b.timestamp) - Number(a.timestamp));
    }

    function calculateBudgetFunds(baseAllowance, totals, pendingBets) {
        const base = Math.max(0, Number(baseAllowance || 0));
        const adjusted = base + Number(totals.net || 0);
        const reserved = (Array.isArray(pendingBets) ? pendingBets : []).reduce((sum, bet) => sum + Math.max(0, Number(bet.stake || 0)), 0);
        const available = adjusted - reserved;
        return { base, adjusted, reserved, available: Math.max(0, available), overBudget: Math.max(0, -available) };
    }

    async function requestBudgetStocks(path) {
        await acquireTornApiRequestSlot();
        const url = `https://api.torn.com/v2/${path}?comment=BookieBudget`;
        const pdaUrl = `${url}&key=${encodeURIComponent(apiKey)}`;
        if (typeof window.flutter_inappwebview?.callHandler === 'function') return validateTrainingApiResponse(decodeTrainingApiResponse(await window.flutter_inappwebview.callHandler('PDA_httpGet', pdaUrl, {})));
        if (typeof window.PDA_httpGet === 'function') return validateTrainingApiResponse(decodeTrainingApiResponse(await window.PDA_httpGet(pdaUrl, {})));
        return new Promise((resolve, reject) => GM_xmlhttpRequest({ method: 'GET', url, headers: { Authorization: `ApiKey ${apiKey}` }, timeout: 15000,
            onload: response => { try { resolve(validateTrainingApiResponse(decodeTrainingApiResponse(response), response.status)); } catch (error) { reject(error); } },
            onerror: () => reject(new Error('Could not reach Torn stocks API.')),
            ontimeout: () => reject(new Error('Stock request timed out.'))
        }));
    }

    async function recalculateBudget() {
        if (budgetLoading) return;
        if (!apiKey) { budgetError = 'Add a Bookie API key with user stocks, user log (Bookie), and torn stocks access in Settings.'; render(); return; }
        budgetLoading = true;
        budgetError = '';
        render();
        try {
            const day = budgetDayKey();
            const [owned, market] = await Promise.all([requestBudgetStocks('user/stocks'), requestBudgetStocks('torn/stocks')]);
            const holdings = budgetPortfolio(owned, market);
            const chosen = budgetSelection === 'auto' ? holdings[0] : holdings.find(stock => stock.id === budgetSelection);
            if (!chosen) throw new Error(holdings.length ? 'Selected stock is no longer held. Choose Auto or another stock.' : 'No owned stocks returned.');
            const from = budgetDayStart(day), toNow = Math.floor(Date.now() / 1000);
            let to = toNow, complete = false;
            const logs = new Map();
            for (let page = 0; page < 10; page++) {
                const result = await requestLogPage(from, to);
                if (result.error) throw new Error(String(result.error));
                const rows = result.logs.filter(log => Number(log.timestamp) >= from && Number(log.timestamp) <= toNow);
                rows.forEach(log => logs.set(String(log.id), log));
                if (!rows.length || rows.length < 100 || Math.min(...rows.map(log => Number(log.timestamp))) <= from) { complete = true; break; }
                to = Math.min(...rows.map(log => Number(log.timestamp))) - 1;
                await delay(API_PAGE_DELAY_MS);
            }
            if (!complete) throw new Error('Today exceeds the 10-page safety limit. Budget spending may be incomplete; no new allowance saved.');
            if (day !== budgetDayKey()) throw new Error('Midnight passed during refresh. Recalculate for the new day.');
            const merged = new Map(rawLogs.map(log => [String(log.id), log]));
            logs.forEach((log, id) => merged.set(id, log));
            rawLogs = [...merged.values()].sort((a, b) => b.timestamp - a.timestamp);
            await storeCachedLogs([...logs.values()]);
            buildBookieData();
            const next = { day, selection: budgetSelection, holdings, selectedId: chosen.id, value: chosen.value, allowance: Math.floor(chosen.value * 0.1), calculatedAt: Date.now(), logThrough: toNow };
            budgetData = await persistBudgetSnapshot(next);
        } catch (error) { budgetError = budgetErrorText(error); }
        finally { budgetLoading = false; render(); }
    }

    function budgetActivityDue(now, lastAttempt, lastSuccess) {
        return now - Math.max(Number(lastAttempt || 0), Number(lastSuccess || 0)) >= BUDGET_ACTIVITY_INTERVAL_MS;
    }

    async function refreshBudgetActivity(manual = false) {
        if (budgetLoading || !budgetFeatureEnabled || !apiKey) return;
        if (!manual && (!budgetAutoRefresh || activeTab !== 'budget' || isMinimized || document.visibilityState !== 'visible')) return;
        const day = budgetDayKey();
        if (budgetData?.day !== day || budgetData?.selection !== budgetSelection) return;
        const lastAttempt = Math.max(budgetLastActivityAttempt, Number(localStorage.getItem('tbp_budget_activity_attempt_at') || 0));
        const lastSuccess = Math.max(Number(budgetData.activityUpdatedAt || 0), Number(budgetData.calculatedAt || 0));
        if (!budgetActivityDue(Date.now(), lastAttempt, lastSuccess)) {
            if (manual) { budgetError = 'Activity refresh is limited to once every 5 minutes. The starting budget has not changed.'; render(); }
            return;
        }
        // Record attempts (not only successes) before sending requests. Errors,
        // tab switching and reloading must not bypass the refresh interval.
        budgetLastActivityAttempt = Date.now();
        try { localStorage.setItem('tbp_budget_activity_attempt_at', String(budgetLastActivityAttempt)); } catch {}
        budgetLoading = true;
        budgetError = '';
        const snapshot = budgetData;
        render();
        try {
            await persistBudgetSnapshot({ ...snapshot, activityAttemptAt: budgetLastActivityAttempt });
            const from = Math.max(budgetDayStart(day), Number(snapshot.logThrough || 0) - 1);
            const through = Math.floor(Date.now() / 1000);
            let to = through, complete = false;
            const incoming = new Map();
            for (let page = 0; page < 3; page++) {
                if (!manual && (activeTab !== 'budget' || isMinimized || document.visibilityState !== 'visible')) throw new Error('Activity refresh paused while Budget is not visible.');
                const result = await requestLogPage(from, to);
                if (result.error) throw new Error(String(result.error));
                const rows = result.logs.filter(log => Number(log.timestamp) >= from && Number(log.timestamp) <= through);
                rows.forEach(log => incoming.set(String(log.id), log));
                if (!rows.length || rows.length < 100 || Math.min(...rows.map(log => Number(log.timestamp))) <= from) { complete = true; break; }
                to = Math.min(...rows.map(log => Number(log.timestamp))) - 1;
                await delay(API_PAGE_DELAY_MS);
            }
            if (!complete) throw new Error('Activity exceeds the 3-page refresh cap. Use Recalculate to catch up; automatic retries remain limited to 5 minutes.');
            if (day !== budgetDayKey() || budgetData !== snapshot) throw new Error('Budget day changed during refresh. Refresh the new day.');
            await storeCachedLogs([...incoming.values()]);
            const merged = new Map(rawLogs.map(log => [String(log.id), log]));
            incoming.forEach((log, id) => merged.set(id, log));
            rawLogs = [...merged.values()].sort((a, b) => b.timestamp - a.timestamp);
            buildBookieData();
            budgetData = await persistBudgetSnapshot({ ...snapshot, logThrough: through, activityUpdatedAt: Date.now(), activityAttemptAt: budgetLastActivityAttempt });
        } catch (error) { budgetError = budgetErrorText(error); }
        finally { budgetLoading = false; render(); }
    }

    function renderBudget(body) {
        if (!budgetStorageReady) {
            body.innerHTML = '<div class="tbp-card tbp-muted">Loading budget…</div>';
            initializeBudgetStorage().then(() => { if (activeTab === 'budget') render(); });
            return;
        }
        const day = budgetDayKey();
        const valid = budgetData?.day === day && budgetData?.selection === budgetSelection;
        const totals = calculateBudgetDay(rawLogs, day);
        const selected = budgetData?.holdings?.find(stock => stock.id === budgetData.selectedId);
        const budgetOpen = calculateBudgetOpenBets(rawLogs, day).map(bet => ({ ...bet, fixture: findFixtureForOpenBet({ ...bet, timestamp: bet.timestamp }, bet.stake, bet.odds) }));
        const funds = calculateBudgetFunds(valid ? budgetData.allowance : 0, totals, budgetOpen);
        body.innerHTML = `
            <div class="tbp-card"><strong>Daily betting budget · ${day}</strong>
                <select class="tbp-select" id="tbp-budget-stock" ${budgetLoading ? 'disabled' : ''}>
                    <option value="auto" ${budgetSelection === 'auto' ? 'selected' : ''}>Auto · largest holding</option>
                    ${(budgetData?.holdings || []).map(stock => `<option value="${escapeHtml(stock.id)}" ${budgetSelection === stock.id ? 'selected' : ''}>${escapeHtml(stock.acronym || stock.name)} · ${money(stock.value)}</option>`).join('')}
                </select>
                ${valid ? `
                    <div class="tbp-row"><span>Selected stock</span><strong>${escapeHtml(selected?.name || budgetData.selectedId)}</strong></div>
                    <div class="tbp-row"><span>Stock value</span><strong>${money(budgetData.value)}</strong></div>
                    <div class="tbp-row"><span>Starting · 10%</span><strong class="tbp-blue">${money(funds.base)}</strong></div>
                    <div class="tbp-row"><span>Daily net</span><strong class="${totals.net >= 0 ? 'tbp-win' : 'tbp-loss'}">${money(totals.net)}</strong></div>
                    <div class="tbp-row"><span>Daily budget</span><strong class="tbp-blue">${money(funds.adjusted)}</strong></div>
                    <div class="tbp-row"><span>In today's open bets</span><strong>${money(funds.reserved)}</strong></div>
                    <div class="tbp-row"><span>Available</span><strong class="${funds.overBudget ? 'tbp-loss' : 'tbp-win'}">${money(funds.available)}</strong></div>
                    ${funds.overBudget ? `<div class="tbp-loss">Over budget: ${money(funds.overBudget)}</div>` : ''}
                ` : '<div class="tbp-muted">Recalculate to load budget.</div>'}
            </div>
            <div class="tbp-card">
                <div class="tbp-row"><span>Staked</span><strong>${money(totals.spent)} · ${totals.bets} bets</strong></div>
                <div class="tbp-row"><span>Won</span><strong class="tbp-win">${money(totals.won)}</strong></div>
                <div class="tbp-row"><span>Lost</span><strong class="tbp-loss">${money(totals.lost)}</strong></div>
                <div class="tbp-row"><span>Refunded</span><strong>${money(totals.refunded)}</strong></div>
            </div>
            <div class="tbp-card"><strong>Today's open bets</strong>
                <div class="tbp-row"><span>${budgetOpen.length} open bets</span><strong>${money(funds.reserved)} stake</strong></div>
                ${budgetOpen.map(bet => `<div class="tbp-row"><span>${escapeHtml(bet.fixture?.matchTitle || bet.fixture?.homeTeam || 'Uncaptured bet')} · x${num(bet.odds)}</span><strong>${money(bet.stake)}</strong></div>`).join('')}
            </div>
            ${budgetError ? `<div class="tbp-card tbp-loss">${escapeHtml(budgetError)}</div>` : ''}
            <div class="tbp-muted" style="margin-bottom:7px;">Auto: ${budgetAutoRefresh ? '5 min' : 'off'} · Updated ${budgetData?.activityUpdatedAt || budgetData?.calculatedAt ? escapeHtml(new Date(budgetData.activityUpdatedAt || budgetData.calculatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })) : '—'}</div>
            <div class="tbp-btn-row"><button class="tbp-btn tbp-btn-primary" id="tbp-budget-activity" ${budgetLoading ? 'disabled' : ''}>${budgetLoading ? 'Updating…' : 'Refresh activity'}</button>
            <button class="tbp-btn" id="tbp-budget-recalculate" ${budgetLoading ? 'disabled' : ''}>Recalculate budget</button></div>`;
        if (!valid && !budgetLoading && !budgetError && !isMinimized && document.visibilityState === 'visible') setTimeout(recalculateBudget, 0);
        if (valid && budgetAutoRefresh && !budgetLoading) setTimeout(() => refreshBudgetActivity(), 0);
    }

    function startBudgetDayRollover() {
        let displayedDay = budgetDayKey();
        const check = () => {
            if (document.visibilityState !== 'visible') return;
            const day = budgetDayKey();
            if (budgetFeatureEnabled && activeTab === 'budget' && !isMinimized && day === displayedDay) refreshBudgetActivity();
            if (day === displayedDay) return;
            displayedDay = day;
            budgetError = '';
            if (budgetFeatureEnabled && activeTab === 'budget' && !isMinimized) render();
        };
        // Local clock check only. API refresh occurs only through the active
        // Budget view, never by polling a hidden page at midnight.
        setInterval(check, 30000);
        document.addEventListener('visibilitychange', check);
        window.addEventListener('focus', check);
    }

    function goalsMonthBoundary(offset = 0) {
        const now = new Date();
        const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1));
        return {
            key: `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`,
            label: date.toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' }),
            timestamp: Math.floor(date.getTime() / 1000)
        };
    }

    function parseGoalsPersonalStats(data) {
        const rows = Array.isArray(data?.personalstats) ? data.personalstats : [];
        const values = Object.fromEntries(rows.map(row => [String(row?.name || '').toLowerCase(), Number(row?.value || 0)]));
        const required = ['xantaken', 'refills', 'totalstats', 'timeplayed'];
        const missing = required.filter(name => !Object.prototype.hasOwnProperty.call(values, name));
        if (missing.length) throw new Error(`Torn did not return ${missing.join(', ')}. Use a Limited or compatible custom key with user personalstats access.`);
        return values;
    }

    function parseGoalsLiveStats(popularData, battleStatsData) {
        const popular = popularData?.personalstats || {};
        const battle = battleStatsData?.personalstats || {};
        const values = {
            xantaken: Number(popular?.drugs?.xanax),
            refills: Number(popular?.other?.refills?.energy),
            timeplayed: Number(popular?.other?.activity?.time),
            totalstats: Number(battle?.battle_stats?.total)
        };
        const missing = Object.entries(values).filter(([, value]) => !Number.isFinite(value)).map(([name]) => name);
        if (missing.length) throw new Error(`Torn did not return live ${missing.join(', ')} values.`);
        return values;
    }

    function calculateGoalsDifference(end, start) {
        return {
            xanax: Math.max(0, Number(end.xantaken || 0) - Number(start.xantaken || 0)),
            refills: Math.max(0, Number(end.refills || 0) - Number(start.refills || 0)),
            battleStats: Math.max(0, Number(end.totalstats || 0) - Number(start.totalstats || 0)),
            activityHours: Math.max(0, Number(end.timeplayed || 0) - Number(start.timeplayed || 0)) / 3600
        };
    }

    function goalsCalendarMonth(periodKey) {
        const match = String(periodKey || '').match(/^(\d{4})-(\d{2})$/);
        if (!match) return null;
        const year = Number(match[1]);
        const month = Number(match[2]);
        const startMs = Date.UTC(year, month - 1, 1);
        return {
            year,
            month,
            startTimestamp: Math.floor(startMs / 1000),
            daysInMonth: new Date(Date.UTC(year, month, 0)).getUTCDate(),
            firstWeekday: new Date(startMs).getUTCDay()
        };
    }

    function calculateGoalsLogCalendar(periodKey, xanaxLogs, refillLogs, isCurrent, now = new Date()) {
        const month = goalsCalendarMonth(periodKey);
        if (!month) return null;
        const isDisplayedMonth = now.getUTCFullYear() === month.year && now.getUTCMonth() + 1 === month.month;
        const displayedDays = isCurrent && isDisplayedMonth ? Math.max(1, now.getUTCDate()) : month.daysInMonth;
        const days = Array.from({ length: displayedDays }, (_, index) => ({ day: index + 1, xanax: 0, refills: 0 }));
        const addLogs = (logs, field) => (Array.isArray(logs) ? logs : []).forEach(log => {
            const timestamp = Number(log?.timestamp || 0);
            if (!timestamp) return;
            const date = new Date(timestamp * 1000);
            if (date.getUTCFullYear() !== month.year || date.getUTCMonth() + 1 !== month.month) return;
            const day = date.getUTCDate();
            if (day >= 1 && day <= displayedDays) days[day - 1][field] += 1;
        });
        addLogs(xanaxLogs, 'xanax');
        addLogs(refillLogs, 'refills');
        return { source: 'logs-v1', key: periodKey, firstWeekday: month.firstWeekday, daysInMonth: month.daysInMonth, days };
    }

    function calculateRankedWarPercent(playerHits, factionHits) {
        const player = Math.max(0, Number(playerHits || 0));
        const faction = Math.max(0, Number(factionHits || 0));
        return faction > 0 ? player / faction * 100 : 0;
    }

    function calculateRankedWarAggregate(wars) {
        const totals = (Array.isArray(wars) ? wars : []).reduce((sum, war) => {
            const playerHits = Math.max(0, Number(war?.playerHits || 0));
            const factionHits = Math.max(0, Number(war?.factionHits || 0));
            if (!Number.isFinite(playerHits) || !Number.isFinite(factionHits)) return sum;
            sum.playerHits += playerHits;
            sum.factionHits += factionHits;
            return sum;
        }, { playerHits: 0, factionHits: 0 });
        return { ...totals, percent: calculateRankedWarPercent(totals.playerHits, totals.factionHits) };
    }

    function calculateLiveRankedWarHits(attacks, playerId, factionId, opponentFactionId) {
        const successfulResults = new Set(['Attacked', 'Mugged', 'Hospitalized', 'Arrested', 'Looted', 'Special', 'Bounty']);
        const qualifying = (Array.isArray(attacks) ? attacks : []).filter(attack => {
            const ownAttack = String(attack?.attacker?.faction_id) === String(factionId);
            const againstOpponent = String(attack?.defender?.faction_id) === String(opponentFactionId);
            const successful = Number(attack?.respect_gain || 0) > 0 || successfulResults.has(String(attack?.result || ''));
            return ownAttack && againstOpponent && successful;
        });
        const factionHits = qualifying.length;
        const playerHits = qualifying.filter(attack => String(attack?.attacker?.id) === String(playerId)).length;
        return {
            playerHits,
            factionHits,
            percent: calculateRankedWarPercent(playerHits, factionHits),
            capped: (Array.isArray(attacks) ? attacks.length : 0) >= 1000
        };
    }

    function calculateMonthlyGoalPace(value, target, periodKey, isCurrent, maxPerDay = 0, now = new Date()) {
        const match = String(periodKey || '').match(/^(\d{4})-(\d{2})$/);
        if (!match) return null;
        const year = Number(match[1]);
        const month = Number(match[2]);
        const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
        const isDisplayedMonth = now.getUTCFullYear() === year && now.getUTCMonth() + 1 === month;
        const elapsedDays = isCurrent && isDisplayedMonth ? Math.max(1, now.getUTCDate()) : daysInMonth;
        const safeValue = Math.max(0, Number(value || 0));
        const safeTarget = Math.max(0, Number(target || 0));
        const safeMaxPerDay = Math.max(0, Number(maxPerDay || 0));
        const dailyAverage = safeValue / elapsedDays;
        const remainingFullDays = Math.max(0, daysInMonth - elapsedDays);
        return {
            daysInMonth,
            elapsedDays,
            requiredDaily: daysInMonth > 0 ? safeTarget / daysInMonth : 0,
            dailyAverage,
            projectedTotal: isCurrent && isDisplayedMonth ? dailyAverage * daysInMonth : safeValue,
            maximumPossible: isCurrent && isDisplayedMonth ? safeValue + safeMaxPerDay * remainingFullDays : safeValue
        };
    }

    async function requestGoalsPath(path) {
        const key = goalsApiKey || apiKey;
        await acquireTornApiRequestSlot();
        goalsLastRequestCount += 1;
        const separator = path.includes('?') ? '&' : '?';
        const baseUrl = `https://api.torn.com/v2/${path}${separator}comment=BookieGoals`;
        const pdaUrl = `${baseUrl}&key=${encodeURIComponent(key)}`;
        const pdaBridge = window.flutter_inappwebview;
        if (pdaBridge && typeof pdaBridge.callHandler === 'function') {
            const response = await pdaBridge.callHandler('PDA_httpGet', pdaUrl, {});
            return validateTrainingApiResponse(decodeTrainingApiResponse(response));
        }
        if (typeof window.PDA_httpGet === 'function') {
            const response = await window.PDA_httpGet(pdaUrl, {});
            return validateTrainingApiResponse(decodeTrainingApiResponse(response));
        }
        return new Promise((resolve, reject) => {
            GM_xmlhttpRequest({
                method: 'GET',
                url: baseUrl,
                headers: { Authorization: `ApiKey ${key}` },
                timeout: 15000,
                onload: response => {
                    try { resolve(validateTrainingApiResponse(decodeTrainingApiResponse(response), Number(response.status || 200))); }
                    catch (error) { reject(error); }
                },
                onerror: () => reject(new Error('Could not reach the Torn API.')),
                ontimeout: () => reject(new Error('The Torn API request timed out.'))
            });
        });
    }

    async function requestGoalsPersonalStats(timestamp = null) {
        const query = new URLSearchParams({
            stat: 'xantaken,refills,totalstats,timeplayed'
        });
        if (timestamp) query.set('timestamp', String(timestamp));
        return requestGoalsPath(`user/personalstats?${query.toString()}`);
    }

    async function requestGoalsLogTypes(logTypes, from, to) {
        const key = goalsApiKey || apiKey;
        await acquireTornApiRequestSlot();
        goalsLastRequestCount += 1;
        const query = new URLSearchParams({
            selections: 'log',
            log: logTypes.join(','),
            from: String(from),
            to: String(to),
            comment: 'BookieGoals'
        });
        const baseUrl = `https://api.torn.com/user/?${query.toString()}`;
        const requestUrl = `${baseUrl}&key=${encodeURIComponent(key)}`;
        return new Promise((resolve, reject) => {
            GM_xmlhttpRequest({
                method: 'GET',
                url: requestUrl,
                timeout: 15000,
                onload: response => {
                    try {
                        const data = JSON.parse(response.responseText || '{}');
                        if (data?.error) throw new Error(data.error.error || data.error.message || 'Torn log request failed.');
                        const rows = data.log || data.logs || {};
                        resolve(Array.isArray(rows) ? rows : Object.values(rows));
                    } catch (error) {
                        reject(error);
                    }
                },
                onerror: () => reject(new Error('Could not reach the Torn log API.')),
                ontimeout: () => reject(new Error('The Torn log API request timed out.'))
            });
        });
    }

    async function fetchGoalsDailyCalendar(periodKey, isCurrent) {
        const month = goalsCalendarMonth(periodKey);
        if (!month) throw new Error('Could not identify the calendar month.');
        const nextMonthTimestamp = Math.floor(Date.UTC(month.year, month.month, 1) / 1000);
        const to = isCurrent ? Math.floor(Date.now() / 1000) : nextMonthTimestamp - 1;
        const [xanaxLogs, refillLogs] = await Promise.all([
            requestGoalsLogTypes([2290, 2291], month.startTimestamp, to),
            requestGoalsLogTypes([4900], month.startTimestamp, to)
        ]);
        return calculateGoalsLogCalendar(periodKey, xanaxLogs, refillLogs, isCurrent);
    }

    async function requestGoalsLiveStats() {
        const [popularData, battleStatsData] = await Promise.all([
            requestGoalsPath('user/personalstats?cat=popular'),
            requestGoalsPath('user/personalstats?cat=battle_stats')
        ]);
        return parseGoalsLiveStats(popularData, battleStatsData);
    }

    function extractRankedWarGoal(report, war, playerId, factionId) {
        const factions = Array.isArray(report?.factions) ? report.factions : [];
        const ownFaction = factions.find(faction => String(faction.id) === String(factionId))
            || factions.find(faction => (faction.members || []).some(member => String(member.id) === String(playerId)));
        const member = (ownFaction?.members || []).find(item => String(item.id) === String(playerId));
        if (!ownFaction) return null;
        const opponent = factions.find(faction => String(faction.id) !== String(ownFaction.id));
        const factionHits = Math.max(0, Number(ownFaction.attacks || 0));
        const playerHits = Math.max(0, Number(member?.attacks || 0));
        return {
            id: Number(report?.id || war?.id || 0),
            start: Number(report?.start || war?.start || 0),
            end: Number(report?.end || war?.end || 0),
            occurredAt: Number(report?.end || war?.end || report?.start || war?.start || 0),
            opponent: String(opponent?.name || 'Opponent'),
            playerHits,
            factionHits,
            percent: calculateRankedWarPercent(playerHits, factionHits),
            status: 'complete'
        };
    }

    function extractActiveRankedWar(war, factionId, currentMonthTimestamp) {
        const factions = Array.isArray(war?.factions) ? war.factions : [];
        const ownFaction = factions.find(faction => String(faction.id) === String(factionId));
        if (!ownFaction) return null;
        const opponent = factions.find(faction => String(faction.id) !== String(ownFaction.id));
        const warId = Number(war?.war_id || war?.id || 0);
        const start = Number(war?.start || 0);
        return {
            id: warId,
            start,
            end: 0,
            // An active war belongs on the current-month view even if it began
            // shortly before the calendar boundary.
            occurredAt: Math.max(start, Number(currentMonthTimestamp || 0)),
            opponent: String(opponent?.name || 'Opponent'),
            opponentFactionId: Number(opponent?.id || 0),
            ownScore: Math.max(0, Number(ownFaction.score || 0)),
            opponentScore: Math.max(0, Number(opponent?.score || 0)),
            target: Math.max(0, Number(war?.target || 0)),
            playerHits: null,
            factionHits: null,
            percent: null,
            status: 'active'
        };
    }

    async function fetchRankedWarGoals(playerId, factionId, earliestMonthTimestamp, currentMonthTimestamp) {
        const [historyData, currentWarData] = await Promise.all([
            requestGoalsPath('faction/rankedwars?limit=100'),
            requestGoalsPath('faction/wars')
        ]);
        const wars = (Array.isArray(historyData?.rankedwars) ? historyData.rankedwars : [])
            .filter(war => Number(war?.end || 0) >= earliestMonthTimestamp);
        const results = [];
        const skipped = [];
        const currentRankedWar = currentWarData?.wars?.ranked || null;
        const nowTimestamp = Math.floor(Date.now() / 1000);
        if (currentRankedWar && !Number(currentRankedWar.end || 0) && Number(currentRankedWar.start || 0) <= nowTimestamp) {
            const activeResult = extractActiveRankedWar(currentRankedWar, factionId, currentMonthTimestamp);
            if (activeResult) {
                try {
                    const query = new URLSearchParams({
                        filters: 'outgoing',
                        from: String(activeResult.start),
                        to: String(nowTimestamp),
                        limit: '1000'
                    });
                    const attackData = await requestGoalsPath(`faction/attacksfull?${query.toString()}`);
                    Object.assign(activeResult, calculateLiveRankedWarHits(attackData?.attacks, playerId, factionId, activeResult.opponentFactionId));
                } catch (error) {
                    const message = String(error?.message || error);
                    const factionPermissionMissing = /Incorrect ID-entity relation/i.test(message);
                    activeResult.liveHitsError = factionPermissionMissing
                        ? 'Faction API Access is disabled for your Torn faction role. Ask faction leadership to enable Use API / API Access for your role; changing to a stronger personal API key alone will not fix it.'
                        : message;
                    try {
                        const personalQuery = new URLSearchParams({
                            filters: 'outgoing',
                            from: String(activeResult.start),
                            to: String(nowTimestamp),
                            limit: '1000'
                        });
                        const personalAttackData = await requestGoalsPath(`user/attacksfull?${personalQuery.toString()}`);
                        const personalHits = calculateLiveRankedWarHits(personalAttackData?.attacks, playerId, factionId, activeResult.opponentFactionId);
                        activeResult.playerHits = personalHits.playerHits;
                        activeResult.personalHitsOnly = true;
                        activeResult.personalHitsCapped = personalHits.capped;
                    } catch (personalError) {
                        activeResult.personalHitsError = String(personalError?.message || personalError);
                    }
                }
                results.push(activeResult);
            }
        }
        for (const war of wars) {
            const warId = Number(war?.id || 0);
            if (!Number.isInteger(warId) || warId <= 0) {
                skipped.push({ id: String(war?.id || 'unknown'), occurredAt: Number(war?.end || 0), error: 'Invalid ranked-war ID in history.' });
                continue;
            }
            const cacheKey = `${playerId}:${factionId}:${warId}`;
            let result = goalsWarReportCache.entries[cacheKey]?.result || null;
            if (!result) {
                try {
                    const reportData = await requestGoalsPath(`faction/${encodeURIComponent(warId)}/rankedwarreport`);
                    const report = reportData?.rankedwarreport || null;
                    result = extractRankedWarGoal(report, war, playerId, factionId);
                    if (result) goalsWarReportCache.entries[cacheKey] = { result, cachedAt: Date.now() };
                } catch (error) {
                    skipped.push({ id: String(warId), occurredAt: Number(war?.end || 0), error: String(error?.message || error) });
                    continue;
                }
            }
            if (result) results.push(result);
        }
        Object.keys(goalsWarReportCache.entries).forEach(key => {
            if (Number(goalsWarReportCache.entries[key]?.result?.occurredAt || 0) < earliestMonthTimestamp) delete goalsWarReportCache.entries[key];
        });
        try {
            localStorage.setItem('tbp_goals_war_report_cache', JSON.stringify(goalsWarReportCache));
        } catch {
            localStorage.removeItem('tbp_goals_war_report_cache');
            goalsWarReportCache = { version: 2, entries: {} };
        }
        return { wars: results.sort((a, b) => b.start - a.start), skipped };
    }

    async function fetchGoalsData() {
        if (goalsLoading) return;
        if (!(goalsApiKey || apiKey)) {
            goalsError = 'Add a Goals API key, or configure a compatible key under Bookie API.';
            render();
            return;
        }
        goalsLoading = true;
        goalsError = '';
        goalsLastRequestCount = 0;
        render();
        try {
            const current = goalsMonthBoundary(0);
            const previous = goalsMonthBoundary(-1);
            const [latest, currentStartData, previousStartData, profileData] = await Promise.all([
                requestGoalsLiveStats(),
                requestGoalsPersonalStats(current.timestamp),
                requestGoalsPersonalStats(previous.timestamp),
                requestGoalsPath('user/profile')
            ]);
            const currentStart = parseGoalsPersonalStats(currentStartData);
            const previousStart = parseGoalsPersonalStats(previousStartData);
            const playerId = Number(profileData?.profile?.id || 0);
            const factionId = Number(profileData?.profile?.faction_id || 0);
            if (!playerId) throw new Error('Torn did not return your player ID.');
            if (!factionId) throw new Error('Torn did not return your faction ID.');
            const rankedWarResult = await fetchRankedWarGoals(playerId, factionId, previous.timestamp, current.timestamp);
            const currentWars = rankedWarResult.wars.filter(war => war.occurredAt >= current.timestamp);
            const previousWars = rankedWarResult.wars.filter(war => war.occurredAt >= previous.timestamp && war.occurredAt < current.timestamp);
            const currentWarWarnings = rankedWarResult.skipped.filter(war => war.occurredAt >= current.timestamp);
            const previousWarWarnings = rankedWarResult.skipped.filter(war => war.occurredAt >= previous.timestamp && war.occurredAt < current.timestamp);
            let currentCalendar = null;
            let currentCalendarError = '';
            try {
                currentCalendar = await fetchGoalsDailyCalendar(current.key, true);
            } catch (calendarError) {
                currentCalendarError = `Daily log calendar unavailable: ${String(calendarError?.message || calendarError)} Add user log access for Xanax use, Xanax overdose, and energy refill.`;
            }
            goalsCache = {
                updatedAt: Date.now(),
                requestCount: goalsLastRequestCount,
                current: {
                    key: current.key,
                    label: current.label,
                    values: calculateGoalsDifference(latest, currentStart),
                    audit: { xanaxEnd: latest.xantaken, xanaxStart: currentStart.xantaken, boundaryTimestamp: current.timestamp },
                    dailyCalendar: currentCalendar,
                    calendarError: currentCalendarError,
                    rankedWars: currentWars,
                    rankedWarWarnings: currentWarWarnings
                },
                previous: {
                    key: previous.key,
                    label: previous.label,
                    values: calculateGoalsDifference(currentStart, previousStart),
                    audit: { xanaxEnd: currentStart.xantaken, xanaxStart: previousStart.xantaken, boundaryTimestamp: previous.timestamp },
                    dailyCalendar: goalsCache?.previous?.key === previous.key && goalsCache.previous.dailyCalendar?.source === 'logs-v1' ? goalsCache.previous.dailyCalendar : null,
                    calendarError: '',
                    rankedWars: previousWars,
                    rankedWarWarnings: previousWarWarnings
                }
            };
            localStorage.setItem('tbp_goals_cache', JSON.stringify(goalsCache));
        } catch (error) {
            goalsError = String(error?.message || error);
        } finally {
            goalsLoading = false;
            render();
        }
    }

    async function ensureGoalsCalendar(view) {
        const period = view === 'previous' ? goalsCache?.previous : goalsCache?.current;
        if (!period || period.dailyCalendar || goalsLoading) return;
        goalsLoading = true;
        goalsError = '';
        goalsLastRequestCount = 0;
        render();
        try {
            period.dailyCalendar = await fetchGoalsDailyCalendar(period.key, view !== 'previous');
            period.calendarError = '';
            goalsCache.updatedAt = Date.now();
            goalsCache.requestCount = goalsLastRequestCount;
            localStorage.setItem('tbp_goals_cache', JSON.stringify(goalsCache));
        } catch (error) {
            period.calendarError = `Daily log calendar unavailable: ${String(error?.message || error)} Add user log access for Xanax use, Xanax overdose, and energy refill.`;
            goalsCache.updatedAt = Date.now();
            goalsCache.requestCount = goalsLastRequestCount;
            localStorage.setItem('tbp_goals_cache', JSON.stringify(goalsCache));
        } finally {
            goalsLoading = false;
            render();
        }
    }

    function formatGoalValue(value, compact = false, decimals = 0, suffix = '') {
        const number = Math.max(0, Number(value || 0));
        if (compact && number >= 1000000) return `${(number / 1000000).toFixed(number >= 100000000 ? 1 : 2)}m`;
        return `${number.toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}${suffix}`;
    }

    function renderGoalsCalendar(calendar, metric, label, dailyMaximum, error = '', expectedTotal = null) {
        if (!calendar) {
            return `<div class="tbp-card"><strong>${label} Calendar</strong><div class="tbp-muted" style="margin-top:5px; color:${error ? '#e57373' : 'inherit'};">${goalsLoading ? 'Loading exact daily logs…' : error ? escapeHtml(error) : 'Open this month or refresh Goals to load exact daily logs.'}</div></div>`;
        }
        const values = new Map((calendar.days || []).map(day => [Number(day.day), day[metric]]));
        const loggedTotal = [...values.values()].reduce((sum, value) => sum + Math.max(0, Number(value || 0)), 0);
        const hasExpectedTotal = Number.isFinite(Number(expectedTotal));
        const totalMismatch = hasExpectedTotal && loggedTotal !== Number(expectedTotal);
        const cells = [];
        for (let blank = 0; blank < Number(calendar.firstWeekday || 0); blank++) cells.push('<div></div>');
        for (let day = 1; day <= Number(calendar.daysInMonth || 0); day++) {
            const value = values.has(day) ? values.get(day) : null;
            const color = value === null ? '#242424' : value >= dailyMaximum ? '#245f37' : value > 0 ? '#24547a' : '#2b2b2b';
            cells.push(`<div style="min-height:39px; border:1px solid #3a3a3a; border-radius:4px; background:${color}; padding:3px; text-align:center;"><div class="tbp-muted" style="font-size:8px; line-height:10px; text-align:left;">${day}</div><strong style="font-size:13px; line-height:18px;">${value === null ? '' : Number(value).toLocaleString()}</strong></div>`);
        }
        return `<div class="tbp-card"><strong>${label} Calendar</strong><div class="tbp-muted" style="margin-top:3px;">Daily totals in TCT</div>${hasExpectedTotal ? `<div class="tbp-muted" style="margin-top:3px; color:${totalMismatch ? '#e57373' : '#67c77a'};">Log total ${loggedTotal} / monthly counter ${Number(expectedTotal).toLocaleString()}${totalMismatch ? ' — Torn logs are missing one or more events.' : ' — matched'}</div>` : ''}<div style="display:grid; grid-template-columns:repeat(7,1fr); gap:3px; margin-top:7px;">${['S','M','T','W','T','F','S'].map(day => `<strong class="tbp-muted" style="font-size:9px; text-align:center;">${day}</strong>`).join('')}${cells.join('')}</div></div>`;
    }

    function renderGoals(body) {
        const expectedCurrentKey = goalsMonthBoundary(0).key;
        const staleMonth = goalsCache?.current?.key !== expectedCurrentKey;
        const period = goalsMonthView === 'previous' ? goalsCache?.previous : goalsCache?.current;
        const goalRows = [
            { key: 'xanax', label: 'Xanax', target: Number(goalsTargets.xanax || 0), compact: false, pace: true, maxPerDay: 3 },
            { key: 'refills', label: 'Energy Refills', target: Number(goalsTargets.refills || 0), compact: false, pace: true, maxPerDay: 1 },
            { key: 'battleStats', label: 'Battle Stats Gained', target: Number(goalsTargets.battleStats || 0), compact: true },
            { key: 'activityHours', label: 'Activity', target: Number(goalsTargets.activityHours || 0), compact: false, decimals: 2, suffix: 'h' }
        ];
        const rankedWars = Array.isArray(period?.rankedWars) ? period.rankedWars : [];
        const rankedWarWarnings = Array.isArray(period?.rankedWarWarnings) ? period.rankedWarWarnings : [];
        const warTarget = Number(goalsTargets.warHitPercent || 0);
        const regularMet = period ? goalRows.filter(goal => goal.target > 0 && Number(period.values?.[goal.key] || 0) >= goal.target).length : 0;
        const completedWars = rankedWars.filter(war => war.status !== 'active');
        const activeWars = rankedWars.filter(war => war.status === 'active');
        const warAggregate = calculateRankedWarAggregate(completedWars);
        const warAggregateFinal = completedWars.length > 0 && rankedWarWarnings.length === 0 && warAggregate.factionHits > 0;
        const warsMet = warAggregateFinal && warAggregate.percent >= warTarget;
        const requirementsMet = regularMet + (warsMet ? 1 : 0);
        const periodReady = period && !(goalsMonthView === 'current' && staleMonth);
        body.innerHTML = `
            <div class="tbp-btn-row" style="margin-bottom:8px;">
                <button class="tbp-btn ${goalsMonthView === 'current' ? 'tbp-btn-primary' : ''}" data-goals-month="current">This Month</button>
                <button class="tbp-btn ${goalsMonthView === 'previous' ? 'tbp-btn-primary' : ''}" data-goals-month="previous">Last Month</button>
            </div>
            ${periodReady ? `
                <div class="tbp-row" style="margin:0 2px 9px;"><strong>${escapeHtml(period.label)}</strong><span class="tbp-muted">${goalsMonthView === 'previous' ? 'Final' : 'In progress'}</span></div>
                <div class="tbp-card" style="border-color:${requirementsMet >= 3 ? '#28a745' : '#d9534f'};"><div class="tbp-row" style="margin:0;"><strong>Requirements met</strong><strong class="${requirementsMet >= 3 ? 'tbp-win' : 'tbp-loss'}">${requirementsMet} / 5</strong></div><div class="tbp-muted" style="margin-top:5px;">At least 3 are required for this calendar month. Ranked Wars counts as one requirement when your combined hits across completed wars reach ${warTarget.toFixed(1)}% of your faction's combined hits. Active wars and unavailable reports remain pending.</div></div>
                ${goalRows.map(goal => {
                    const value = Number(period.values?.[goal.key] || 0);
                    const percent = goal.target > 0 ? Math.min(100, value / goal.target * 100) : 0;
                    const met = goal.target > 0 && value >= goal.target;
                    const pace = goal.pace ? calculateMonthlyGoalPace(value, goal.target, period.key, goalsMonthView === 'current', goal.maxPerDay) : null;
                    const projectedMet = pace && goal.target > 0 && pace.projectedTotal >= goal.target;
                    const xanaxAudit = goal.key === 'xanax' && period.audit
                        ? `<div class="tbp-muted" style="border-top:1px solid #3a3a3a; margin-top:7px; padding-top:6px;">API audit: ${Number(period.audit.xanaxEnd || 0).toLocaleString()} current − ${Number(period.audit.xanaxStart || 0).toLocaleString()} at ${new Date(Number(period.audit.boundaryTimestamp || 0) * 1000).toLocaleString(undefined, { timeZone: 'UTC' })} TCT = <strong>${value.toLocaleString()}</strong></div>`
                        : '';
                    return `
                        <div class="tbp-card" style="border-left:6px solid ${met ? '#28a745' : '#4da3ff'};">
                            <div class="tbp-row" style="margin-top:0;"><strong>${goal.label}</strong><strong class="${met ? 'tbp-win' : ''}">${formatGoalValue(value, goal.compact, goal.decimals, goal.suffix)} / ${formatGoalValue(goal.target, goal.compact, goal.decimals, goal.suffix)}</strong></div>
                            <div style="height:8px; background:#151515; border-radius:5px; overflow:hidden; margin-top:8px;"><div style="width:${percent.toFixed(1)}%; height:100%; background:${met ? '#28a745' : '#2980b9'};"></div></div>
                            <div class="tbp-muted" style="margin-top:5px; text-align:right;">${percent.toFixed(1)}%</div>
                            ${pace ? `<div style="border-top:1px solid #3a3a3a; margin-top:7px; padding-top:5px;"><div class="tbp-row"><span class="tbp-muted">Required average</span><span>${pace.requiredDaily.toFixed(2)} / day</span></div><div class="tbp-row"><span class="tbp-muted">Your average</span><span>${pace.dailyAverage.toFixed(2)} / day</span></div><div class="tbp-row"><span class="tbp-muted">${goalsMonthView === 'current' ? 'Projected month-end' : 'Final total'}</span><strong class="${projectedMet ? 'tbp-win' : goalsMonthView === 'current' ? 'tbp-loss' : ''}">${pace.projectedTotal.toFixed(1)}</strong></div>${goalsMonthView === 'current' ? `<div class="tbp-row"><span class="tbp-muted">Max possible now</span><strong class="${pace.maximumPossible >= goal.target ? 'tbp-win' : 'tbp-loss'}">${pace.maximumPossible.toFixed(0)} <span class="tbp-muted">(${goal.maxPerDay}/day)</span></strong></div>` : ''}</div>` : ''}
                            ${xanaxAudit}
                        </div>
                    `;
                }).join('')}
                <div class="tbp-card" style="border-left:6px solid ${warsMet ? '#28a745' : warAggregateFinal ? '#d9534f' : '#4da3ff'};">
                    <div class="tbp-row" style="margin-top:0;"><strong>Ranked Wars % Hits</strong>${activeWars.length ? `<strong>${activeWars.length} in progress</strong>` : !completedWars.length ? '<strong>No wars found</strong>' : ''}</div>
                    ${completedWars.length ? `<div class="tbp-row"><span>Combined completed hits</span><strong>${warAggregate.playerHits.toLocaleString()} / ${warAggregate.factionHits.toLocaleString()}</strong></div><div class="tbp-row"><span>Combined participation</span><strong class="${warsMet ? 'tbp-win' : warAggregateFinal ? 'tbp-loss' : ''}">${warAggregate.percent.toFixed(2)}% / ${warTarget.toFixed(1)}%</strong></div>` : ''}
                    <div class="tbp-muted" style="margin-top:5px;">The monthly requirement uses the combined completed-war totals. Individual percentages below are for reference.</div>
                </div>
                ${rankedWarWarnings.length ? `<div class="tbp-card" style="border-left:6px solid #d69a32;"><strong style="color:#f2bd61;">${rankedWarWarnings.length} war report${rankedWarWarnings.length === 1 ? '' : 's'} unavailable</strong><div class="tbp-muted" style="margin-top:5px;">The remaining monthly goals still loaded. War IDs: ${rankedWarWarnings.map(war => escapeHtml(war.id)).join(', ')}.</div></div>` : ''}
                ${rankedWars.map(war => {
                    if (war.status === 'active') {
                        const started = war.start ? new Date(war.start * 1000).toLocaleString() : 'Now';
                        const hasLiveHits = war.playerHits !== null && war.factionHits !== null
                            && Number.isFinite(Number(war.playerHits)) && Number.isFinite(Number(war.factionHits));
                        const hasPersonalHits = war.playerHits !== null && Number.isFinite(Number(war.playerHits));
                        const liveMet = hasLiveHits && Number(war.percent || 0) >= warTarget;
                        const hitDetails = hasLiveHits
                            ? `<div class="tbp-row"><span>Your hits / faction hits</span><strong>${Number(war.playerHits).toLocaleString()} / ${Number(war.factionHits).toLocaleString()}</strong></div><div class="tbp-row"><span>Live participation</span><strong class="${liveMet ? 'tbp-win' : 'tbp-loss'}">${Number(war.percent || 0).toFixed(2)}% / ${warTarget.toFixed(1)}%</strong></div>${war.capped ? '<div class="tbp-muted" style="color:#f2bd61; margin-top:4px;">The API returned its 1,000-attack maximum; this live estimate may be incomplete.</div>' : ''}`
                            : hasPersonalHits
                                ? `<div class="tbp-row"><span>Your live hits</span><strong>${Number(war.playerHits).toLocaleString()}</strong></div><div class="tbp-row"><span>Faction hits / percentage</span><strong style="color:#f2bd61;">Pending</strong></div><div class="tbp-muted" style="color:#f2bd61; margin-top:5px;">Faction API Access is unavailable. Your personal hits can still update live; the exact percentage will load from Torn's report after the war.${war.personalHitsCapped ? ' The personal API reached its 1,000-attack maximum.' : ''}</div>`
                                : `<div class="tbp-muted" style="color:#f2bd61; margin-top:6px;">Live hit tracking unavailable: ${escapeHtml(war.personalHitsError || war.liveHitsError || 'No attack data returned. The API key needs Limited access.')}</div>`;
                        return `<div class="tbp-card" style="border-left:6px solid #d69a32;"><div class="tbp-row" style="margin-top:0;"><strong>vs ${escapeHtml(war.opponent)}</strong><strong style="color:#f2bd61;">In progress</strong></div>${hitDetails}<div class="tbp-row"><span>Current score</span><strong>${Number(war.ownScore || 0).toLocaleString()} - ${Number(war.opponentScore || 0).toLocaleString()}</strong></div>${war.target ? `<div class="tbp-row"><span>Score target</span><strong>${Number(war.target).toLocaleString()}</strong></div>` : ''}<div class="tbp-muted" style="margin-top:5px;">Live hits are a provisional count of successful outgoing attacks against ${escapeHtml(war.opponent)} since ${escapeHtml(started)}. Torn's completed report supplies the final percentage.</div></div>`;
                    }
                    const met = Number(war.percent || 0) >= warTarget;
                    const date = war.end || war.start ? new Date((war.end || war.start) * 1000).toLocaleDateString() : 'In progress';
                    return `<div class="tbp-card" style="border-left:6px solid ${met ? '#28a745' : '#4da3ff'};"><div class="tbp-row" style="margin-top:0;"><strong>vs ${escapeHtml(war.opponent)}</strong><span class="tbp-muted">${escapeHtml(date)}</span></div><div class="tbp-row"><span>Your hits / faction hits</span><strong>${war.playerHits} / ${war.factionHits}</strong></div><div class="tbp-row"><span>War participation</span><strong class="${met ? 'tbp-win' : ''}">${Number(war.percent || 0).toFixed(2)}% / ${warTarget.toFixed(1)}%</strong></div></div>`;
                }).join('')}
                ${renderGoalsCalendar(period.dailyCalendar, 'xanax', 'Xanax', 3, period.calendarError, period.values?.xanax)}
                ${renderGoalsCalendar(period.dailyCalendar, 'refills', 'Energy Refill', 1, period.calendarError, period.values?.refills)}
            ` : `<div class="tbp-card tbp-muted">${goalsLoading ? 'Loading goals…' : staleMonth && goalsCache && goalsMonthView === 'current' ? 'A new month has started. Refresh to calculate the new period.' : 'Refresh to load goal progress.'}</div>`}
            ${goalsError ? `<div class="tbp-card tbp-loss">${escapeHtml(goalsError)}</div>` : ''}
            <button class="tbp-btn tbp-btn-primary" id="tbp-refresh-goals" style="width:100%;" ${goalsLoading ? 'disabled' : ''}>${goalsLoading ? 'Refreshing…' : 'Refresh Goals'}</button>
            ${goalsCache?.updatedAt ? `<div class="tbp-muted" style="margin-top:7px; text-align:center;">Updated ${new Date(goalsCache.updatedAt).toLocaleString()}</div>` : ''}
            <div class="tbp-muted" style="margin-top:5px; text-align:center;">Last refresh used ${Number(goalsCache?.requestCount || goalsLastRequestCount || 0)} Torn API requests. No repeating poll.</div>
        `;
        if ((!goalsCache || staleMonth) && !goalsLoading && !goalsError && (goalsApiKey || apiKey)) setTimeout(() => fetchGoalsData(), 0);
    }

    function renderOpen(body) {
        // Re-run local matching so fixtures reviewed after the API log was cached can
        // retroactively supply names without making another Torn API request.
        buildBookieData();
        const totalStake = openBets.reduce((s, b) => s + b.stake, 0);
        const totalProfit = openBets.reduce((s, b) => s + b.potentialProfit, 0);
        const totalReturn = openBets.reduce((s, b) => s + b.potentialReturn, 0);
        const pendingCaptures = getPendingFootballBetCaptures();
        const pendingManual = getPendingManualCapture();
        const footballScores = restoreFootballScoresForOpenBets(loadFootballScoreMatches());
        const pendingManualBet = pendingManual
            ? openBets.find(bet => String(bet.id) === String(pendingManual.betId))
            : null;
        const pendingManualDetails = pendingManualBet ? `
            <div class="tbp-card" style="border-color:#d69a32;">
                <div style="font-weight:bold; color:#f2bd61;">Manual capture armed</div>
                <div class="tbp-muted" style="margin-top:5px;">${money(pendingManualBet.stake)} at x${num(pendingManualBet.odds)} — open My Bets and let the matching game appear. Capture now runs automatically from the visible list; tap Armed below to cancel.</div>
            </div>
        ` : '';
        const pendingCaptureDetails = pendingCaptures.length ? `
            <div class="tbp-card" style="border-color:#3b82a8;">
                <div style="font-weight:bold; color:#7fc8f1; margin-bottom:6px;">Captured — awaiting API refresh</div>
                ${pendingCaptures.map(({ fixture, click }) => `
                    <div style="margin-top:6px; padding-top:6px; border-top:1px solid #3a3a3a;">
                        <div style="font-weight:bold; font-size:12px;">${escapeHtml(fixture.homeTeam)} v ${escapeHtml(fixture.awayTeam)}</div>
                        ${fixture.competition ? `<div class="tbp-muted">${escapeHtml(fixture.competition)}</div>` : ''}
                        <div class="tbp-row"><span>Pick</span><span>${escapeHtml(click.selection)} · x${num(click.odds)}</span></div>
                        <div class="tbp-row"><span>Captured</span><span>${escapeHtml(formatDate(Math.floor(Number(click.clickedAt || 0) / 1000)))}</span></div>
                    </div>
                `).join('')}
                <div class="tbp-muted" style="margin-top:7px;">After Torn confirms the bet, press Check for New Data to attach these names to its Open card.</div>
            </div>
        ` : '';

        body.innerHTML = `
            <div class="tbp-muted" style="margin-bottom:8px;">${lastLoadStatus}</div>
            <div class="tbp-summary-grid">
                <div class="tbp-summary-box"><div class="tbp-summary-label">Open Bets</div><div class="tbp-summary-value">${openBets.length}</div></div>
                <div class="tbp-summary-box"><div class="tbp-summary-label">Stake</div><div class="tbp-summary-value">${money(totalStake)}</div></div>
                <div class="tbp-summary-box"><div class="tbp-summary-label">Profit</div><div class="tbp-summary-value tbp-win">${money(totalProfit)}</div></div>
                <div class="tbp-summary-box"><div class="tbp-summary-label">Return</div><div class="tbp-summary-value tbp-blue">${money(totalReturn)}</div></div>
            </div>
            ${footballScoreEnabled ? `
                <button class="tbp-btn tbp-btn-primary" id="tbp-check-scores-btn" style="width:100%; margin-bottom:8px;">Check Scores (${footballScoreProvider === 'sportsdb' ? 'TheSportsDB' : 'API-Football'})</button>
                ${footballScoreProvider === 'api-football' && footballAutoScoreEnabled ? `<div class="tbp-muted" style="margin:-2px 0 8px;">Auto: ${escapeHtml(footballAutoScoreStatusText())}</div>` : ''}
            ` : ''}
            ${pendingCaptureDetails}
            ${pendingManualDetails}
            <div id="tbp-open-list"></div>
        `;

        const list = document.getElementById('tbp-open-list');

        if (openBets.length === 0) {
            list.innerHTML = `<div class="tbp-muted">No open bets found.</div>`;
            return;
        }

        openBets.forEach(b => {
            const row = document.createElement('div');
            row.className = 'tbp-card';
            const fixture = b.fixture;
            const footballScore = findFootballScoreForBet(b, footballScores);
            const footballScoreText = footballScore ? formatFootballScore(footballScore) : 'Not checked yet';
            const footballClock = footballDisplayClock(footballClockSourceForBet(b, footballScore));
            const displayedKickoff = Number(footballScore?.kickoff || fixture?.startTimestamp || 0);
            const footballScoreClass = footballScore?.unmatched
                ? 'tbp-loss'
                : footballScore && isFinalFootballStatus(footballScore.statusShort) ? 'tbp-win' : 'tbp-blue';
            const isCaptureArmed = pendingManual?.betId === String(b.id);
            const reviewedOdds = getReviewedOddsForFixtureSelection(fixture);
            const reviewedOddsDelta = reviewedOdds ? reviewedOdds - Number(b.odds || 0) : 0;
            const myBetsOdds = Number(fixture?.myBetsOdds || 0);
            const myBetsOddsDelta = myBetsOdds ? myBetsOdds - Number(b.odds || 0) : 0;
            const oddsComparison = reviewedOdds && Math.abs(reviewedOddsDelta) > 0.001 ? `
                <div class="tbp-row"><span>Last reviewed odds</span><span>x${num(reviewedOdds)} (${reviewedOddsDelta > 0 ? '+' : ''}${reviewedOddsDelta.toFixed(2)})</span></div>
            ` : myBetsOdds && Math.abs(myBetsOddsDelta) > 0.001 ? `
                <div class="tbp-row"><span>My Bets odds</span><span>x${num(myBetsOdds)} (${myBetsOddsDelta > 0 ? '+' : ''}${myBetsOddsDelta.toFixed(2)})</span></div>
            ` : '';
            const fixtureDetails = fixture ? `
                <div style="font-weight:bold; font-size:13px; margin-bottom:2px;">${escapeHtml(fixture.homeTeam)} v ${escapeHtml(fixture.awayTeam)}</div>
                ${fixture.competition ? `<div class="tbp-muted" style="margin-bottom:7px;">${escapeHtml(fixture.competition)}</div>` : ''}
                <div class="tbp-row"><span>Pick</span><span>${escapeHtml(fixture.placedSelection || fixture.recommendedSelection || 'Names captured manually')}</span></div>
                ${(fixture.market || fixture.recommendedMarket) ? `<div class="tbp-row"><span>Market</span><span>${escapeHtml(fixture.placedSelection ? fixture.market : fixture.recommendedMarket || fixture.market)}</span></div>` : ''}
                ${fixture.linkedBy === 'unique-reviewed-odds' ? '<div class="tbp-muted" style="margin-bottom:5px;">Auto-matched from uniquely matching reviewed odds</div>' : ''}
                ${displayedKickoff ? `<div class="tbp-row"><span>Kickoff</span><span>${escapeHtml(formatDate(Math.floor(displayedKickoff / 1000)))}</span></div>` : ''}
                ${footballScoreEnabled && (fixture.sport || 'football') === 'football' ? `<div style="margin:8px 0 3px; padding:7px 8px; background:#172633; border:1px solid #3b82a8; border-radius:4px;"><div class="tbp-row" style="margin-top:0;"><span style="font-weight:bold; color:#7fc8f1;">Score<span data-tbp-football-clock-bet-id="${escapeHtml(String(b.id))}" style="display:${footballClock.visible ? 'inline' : 'none'}; color:#f2f2f2; font-weight:normal;">${footballClock.visible ? ` ⚽ ${escapeHtml(footballClock.text)}` : ''}</span></span><span class="${footballScoreClass}" style="font-size:13px;">${escapeHtml(footballScoreText)}</span></div></div>` : ''}
            ` : `
                <div style="font-weight:bold; font-size:12px;">Selection</div>
                <div class="tbp-muted">${escapeHtml(b.selection)}</div>
            `;
            row.innerHTML = `
                ${fixtureDetails}
                <div class="tbp-row"><span>Date</span><span>${formatDate(b.timestamp)}</span></div>
                <div class="tbp-row"><span>Stake</span><span>${money(b.stake)}</span></div>
                <div class="tbp-row"><span>Odds</span><span>x${num(b.odds)}</span></div>
                ${oddsComparison}
                <div class="tbp-row"><span>Potential Profit</span><span class="tbp-win">${money(b.potentialProfit)}</span></div>
                <div class="tbp-row"><span>Potential Return</span><span class="tbp-blue">${money(b.potentialReturn)}</span></div>
                <div class="tbp-row"><span>Bet names</span><button class="tbp-btn ${isCaptureArmed ? 'tbp-btn-danger' : ''} tbp-capture-btn" data-tbp-capture-bet-id="${escapeHtml(String(b.id))}">${isCaptureArmed ? 'Armed' : fixture ? 'Recapture' : 'Capture'}</button></div>
            `;
            list.appendChild(row);
        });
        refreshFootballDisplayClocks();
    }

    function renderDaily(body) {
        const filteredDays = scanMode === 'pages'
            ? new Set(dailyTotals.map(day => day.dateKey)).size
            : inclusiveCalendarDayCount(scanStartDate);
        body.innerHTML = `
            <div class="tbp-muted" style="margin-bottom:8px;">${lastLoadStatus}</div>
            <div class="tbp-summary-grid" style="grid-template-columns:58px 118px minmax(0,1fr);">
                <div class="tbp-summary-box" style="padding-left:4px; padding-right:4px;"><div class="tbp-summary-label">Days</div><div class="tbp-summary-value" style="font-size:13px;">${filteredDays}</div></div>
                <div class="tbp-summary-box"><div class="tbp-summary-label">From</div><div class="tbp-summary-value" style="font-size:13px;">${scanMode === 'pages' ? 'Page Limit' : scanStartDate}</div></div>
                <div class="tbp-summary-box"><div class="tbp-summary-label">Overall Net</div><div class="tbp-summary-value ${overallBookieNet >= 0 ? 'tbp-win' : 'tbp-loss'}">${money(overallBookieNet)}</div></div>
            </div>

            <div class="tbp-daily-row tbp-daily-head">
                <div>Date</div>
                <div>Net</div>
                <div>Bets</div>
                <div>W/L</div>
            </div>

            <div id="tbp-daily-list"></div>
        `;

        const list = document.getElementById('tbp-daily-list');

        if (dailyTotals.length === 0) {
            list.innerHTML = `<div class="tbp-muted">No daily totals found.</div>`;
            return;
        }

        dailyTotals.forEach(d => {
            const row = document.createElement('div');
            row.className = 'tbp-daily-row';
            row.innerHTML = `
                <div>${d.dateKey.slice(5)}</div>
                <div class="${d.net >= 0 ? 'tbp-win' : 'tbp-loss'}">${money(d.net)}</div>
                <div>${d.bets}</div>
                <div>${d.wins}/${d.losses}</div>
            `;
            list.appendChild(row);
        });
    }

    function renderBatch(body) {
        const selected = batches.find(b => b.id === selectedBatchId) || batches[0] || null;

        if (selected && selectedBatchId !== selected.id) {
            selectedBatchId = selected.id;
            saveData();
        }

        const stats = selected ? getBatchStats(selected) : null;
        const selectedBatchDate = selected?.fromDate || defaultBatchStartDate();

        body.innerHTML = `
            <div class="tbp-muted" style="margin-bottom:8px;">${lastLoadStatus}</div>

            <div class="tbp-card">
                <label class="tbp-muted">SELECT BATCH</label>
                <select id="tbp-batch-select" class="tbp-select">
                    ${batches.length === 0 ? `<option value="">No batches yet</option>` : ''}
                    ${batches.map(b => `<option value="${b.id}" ${selected?.id === b.id ? 'selected' : ''}>${b.name}</option>`).join('')}
                </select>

                <label class="tbp-muted">BATCH NAME</label>
                <input id="tbp-batch-name" class="tbp-input" value="${selected?.name || ''}" placeholder="Example: 999 bets">

                <label class="tbp-muted">BATCH FROM DATE</label>
                <input id="tbp-batch-from-date" type="date" class="tbp-input" value="${selectedBatchDate}">

                <label class="tbp-muted">BET AMOUNT ENDS WITH</label>
                <input id="tbp-batch-suffix" class="tbp-input" value="${selected?.endsWith || ''}" placeholder="Example: 999">

                <div class="tbp-btn-row">
                    <button class="tbp-btn tbp-btn-success" id="tbp-create-batch">Create</button>
                    <button class="tbp-btn tbp-btn-primary" id="tbp-save-batch">Save</button>
                    <button class="tbp-btn tbp-btn-danger" id="tbp-delete-batch">Delete</button>
                </div>
            </div>

            ${stats ? `
                <div class="tbp-summary-grid">
                    <div class="tbp-summary-box"><div class="tbp-summary-label">Placed</div><div class="tbp-summary-value">${stats.placed}</div></div>
                    <div class="tbp-summary-box"><div class="tbp-summary-label">W / L</div><div class="tbp-summary-value">${stats.wins} / ${stats.losses}</div></div>
                    <div class="tbp-summary-box"><div class="tbp-summary-label">Stake</div><div class="tbp-summary-value">${money(stats.stake)}</div></div>
                    <div class="tbp-summary-box"><div class="tbp-summary-label">Net</div><div class="tbp-summary-value ${stats.net >= 0 ? 'tbp-win' : 'tbp-loss'}">${money(stats.net)}</div></div>
                </div>

                <div class="tbp-summary-grid">
                    <div class="tbp-summary-box"><div class="tbp-summary-label">Open</div><div class="tbp-summary-value">${stats.openCount}</div></div>
                    <div class="tbp-summary-box"><div class="tbp-summary-label">Open Stake</div><div class="tbp-summary-value">${money(stats.openStake)}</div></div>
                    <div class="tbp-summary-box"><div class="tbp-summary-label">Open Profit</div><div class="tbp-summary-value tbp-win">${money(stats.openProfit)}</div></div>
                    <div class="tbp-summary-box"><div class="tbp-summary-label">Open Return</div><div class="tbp-summary-value tbp-blue">${money(stats.openReturn)}</div></div>
                </div>
            ` : `<div class="tbp-muted">Create a batch to start tracking.</div>`}
        `;
    }

    function renderDebug(body) {
        body.innerHTML = `
            <div class="tbp-muted" style="margin-bottom:8px;">${lastLoadStatus}</div>
            <div class="tbp-card">
                <div style="font-weight:bold; margin-bottom:8px;">Debug Logs</div>
                <div class="tbp-muted">Showing first 30 loaded logs only.</div>
                ${rawLogs.slice(0, 30).map(log => `
                    <div class="tbp-debug">
TYPE: ${classifyLog(log)}
KEY: ${getSelectionKey(log)}
BET: ${getBetAmount(log)}
ODDS: ${getOdds(log)}
WINNINGS: ${getWinnings(log)}
DATE: ${formatDate(log.timestamp)}

RAW:
${safeJson(log.raw)}
                    </div>
                `).join('')}
            </div>
        `;
    }

    function bookieCacheGroups() {
        // Explicit allow-list only: never use localStorage.clear(), delete the
        // database, or remove records by a broad tbp_ prefix.
        return {
            odds: { label: 'Odds observations', keys: ['tbp_football_odds_history'], note: 'Deletes past observed odds movements. They cannot be recovered; new observations start when you view games again.' },
            scores: { label: 'Scores and API fixture matches', keys: ['tbp_football_score_date_cache', 'tbp_football_score_matches', 'tbp_football_auto_score_audit'], note: 'Clears cached scores and provider matches. Later score checks will need fresh API requests. Usage counters and the 10-minute cycle are preserved.' },
            goals: { label: 'Goals and ranked-war results', keys: ['tbp_goals_cache', 'tbp_goals_war_report_cache', 'tbp_goals_daily_boundaries'], note: 'Clears downloaded goal/calendar/war results, not your targets. Reopening Goals can make fresh API requests.' },
            assistants: { label: 'Training and Chain results', keys: ['tbp_training_assistant_cache', 'tbp_chain_assistant_report_cache'], note: 'Clears downloaded gym/perk and chain results. Assistant settings and API keys are retained.' },
            budget: { label: 'Daily budget snapshot', keys: ['tbp_budget_cache'], note: 'Clears the cached portfolio and allowance snapshot. Stock preference and Bookie logs remain. Reopening Budget recalculates the 10% allowance from fresh stock values.' },
            bookmarks: { label: 'Saved game bookmarks', keys: ['tbp_football_bookmarks'], note: 'Permanently removes all saved stars on this device, including the database copy. Does not remove captured bets or loan records.' }
        };
    }

    function cacheLocalSize(keys) {
        try {
            return keys.reduce((bytes, key) => bytes + (localStorage.getItem(key) || '').length * 2, 0);
        } catch { return 0; }
    }

    function renderBookieCacheSettings() {
        return `<details class="tbp-card"><summary style="font-weight:bold; cursor:pointer;">Cache and saved data</summary><div class="tbp-muted" style="margin-top:8px;">Clear only the category you need. Buttons clear and reload this page; save any Settings edits first. Sizes are approximate local-storage data only, not database usage.</div>${Object.entries(bookieCacheGroups()).map(([id, group]) => `<div style="border-top:1px solid #444; margin-top:10px; padding-top:8px;"><strong>${group.label}</strong><div class="tbp-muted" style="margin:5px 0;">${group.note}</div><div class="tbp-row"><span class="tbp-muted">${(cacheLocalSize(group.keys) / 1024).toFixed(1)} KB locally${id === 'bookmarks' ? ' + database copy' : ''}</span><button type="button" class="tbp-btn tbp-btn-danger" data-tbp-clear-cache="${id}">Clear and reload</button></div></div>`).join('')}<div class="tbp-muted" style="border-top:1px solid #444; margin-top:10px; padding-top:8px;">Protected: all loans, payments and skipped weeks; API keys/settings; captured bet details and links; Bookie API log history; rate limits. There is no wipe-everything button. Odds/bookmark deletions cannot be undone.</div></details>`;
    }

    async function clearBookieCacheGroup(id) {
        const group = bookieCacheGroups()[id];
        if (!group) throw new Error('Unknown cache category.');
        if (id === 'budget') {
            await initializeBudgetStorage();
            await persistBudgetSnapshot(null);
            budgetData = null;
            return;
        }
        if (id === 'bookmarks') {
            await initializeFootballBookmarkStorage();
            // Commit an empty snapshot, rather than removing only the local
            // copy and accidentally resurrecting old database-backed stars.
            if (!await saveFootballBookmarks({ version: 1, games: {} })) throw new Error('Could not persist cleared bookmarks.');
            return;
        }
        group.keys.forEach(key => localStorage.removeItem(key));
    }

    function renderSettings(body) {
        const scoreUsage = loadFootballScoreUsage();
        const sportsDbUsage = getSportsDbUsage();
        body.innerHTML = `
            <details class="tbp-card">
                <summary style="font-weight:bold; cursor:pointer;">Bookie API</summary>
                <label class="tbp-muted" style="display:block; margin-top:9px;">TORN API KEY</label>
                <input type="password" id="tbp-api-key" class="tbp-input" value="${escapeHtml(apiKey)}" placeholder="Torn API key">
                <div class="tbp-muted" style="margin-bottom:9px;">Privacy: Torn API keys and returned Bookie/Budget/Goals/Chain/Training data are stored only in this browser/PDA and are not shared. The key is used only for the features shown here. Limited or matching Custom selections are recommended; faction attack totals additionally require your Torn role's Faction API Access. This script caps its combined Torn API traffic at 60 requests per rolling minute, leaving headroom for the auction importer, Torn PDA, and other tools using your keys.</div>
                <label class="tbp-muted">SCAN MODE</label>
                <select id="tbp-scan-mode" class="tbp-select">
                    <option value="both" ${scanMode === 'both' ? 'selected' : ''}>Date + page limit</option>
                    <option value="date" ${scanMode === 'date' ? 'selected' : ''}>Date only</option>
                    <option value="pages" ${scanMode === 'pages' ? 'selected' : ''}>Page limit only</option>
                </select>
                <label class="tbp-muted">FROM DATE</label>
                <input type="date" id="tbp-scan-start-date" class="tbp-input" value="${scanStartDate}">
                <label class="tbp-muted">MAX PAGES</label>
                <input type="number" id="tbp-max-pages" class="tbp-input" value="${maxPages}" min="1" max="${MAX_API_PAGES_PER_SCAN}">
            </details>

            <details class="tbp-card" open>
                <summary style="font-weight:bold; cursor:pointer;">Game Review</summary>
                <div class="tbp-row"><span>Odds colors</span><input type="checkbox" id="tbp-football-scan-enabled" ${footballScanEnabled ? 'checked' : ''}></div>
                <div class="tbp-row"><span>Odds history</span><input type="checkbox" id="tbp-football-odds-history-enabled" ${footballOddsHistoryEnabled ? 'checked' : ''}></div>
                <div class="tbp-row"><span>Guided review</span><input type="checkbox" id="tbp-guided-football-review-enabled" ${guidedFootballReviewEnabled ? 'checked' : ''}></div>
            </details>

            <details class="tbp-card">
                <summary style="font-weight:bold; cursor:pointer;">Score API</summary>
                <div class="tbp-row" style="margin-top:9px;"><span>Enable scores</span><input type="checkbox" id="tbp-football-score-enabled" ${footballScoreEnabled ? 'checked' : ''}></div>
                <label class="tbp-muted">PROVIDER</label>
                <select id="tbp-football-score-provider" class="tbp-select">
                    <option value="sportsdb" ${footballScoreProvider === 'sportsdb' ? 'selected' : ''}>TheSportsDB</option>
                    <option value="api-football" ${footballScoreProvider === 'api-football' ? 'selected' : ''}>API-Football</option>
                </select>
                <label class="tbp-muted">API-FOOTBALL KEY</label>
                <input type="password" id="tbp-football-score-api-key" class="tbp-input" value="${escapeHtml(footballScoreApiKey)}">
                <div class="tbp-row"><span>Auto check every 10 min</span><input type="checkbox" id="tbp-football-auto-score-enabled" ${footballAutoScoreEnabled ? 'checked' : ''}></div>
                <label class="tbp-muted">DAY START HOUR</label>
                <input type="number" id="tbp-football-score-day-start-hour" class="tbp-input" value="${footballScoreDayStartHour}" min="0" max="23" step="1">
                <div class="tbp-row"><span>Usage</span><span>${footballScoreProvider === 'sportsdb' ? `${sportsDbUsage.used}/${sportsDbUsage.limit} this minute` : `${scoreUsage.used}/${scoreUsage.limit} today`}</span></div>
            </details>

            <details class="tbp-card" open>
                <summary style="font-weight:bold; cursor:pointer;">Tabs</summary>
                <div class="tbp-row"><span>Show Open tab</span><input type="checkbox" id="tbp-open-tab-enabled" ${openTabEnabled ? 'checked' : ''}></div>
                <div class="tbp-row"><span>Enable Goals tab</span><input type="checkbox" id="tbp-goals-feature-enabled" ${goalsFeatureEnabled ? 'checked' : ''}></div>
                <div class="tbp-row"><span>Enable Budget tab</span><input type="checkbox" id="tbp-budget-enabled" ${budgetFeatureEnabled ? 'checked' : ''}></div>
                <div class="tbp-row"><span>Budget activity auto-refresh · 5 min</span><input type="checkbox" id="tbp-budget-auto-refresh" ${budgetAutoRefresh ? 'checked' : ''}></div>
                <div class="tbp-muted">Budget uses the Bookie API key for user stocks, public torn stocks, and Bookie logs. Portfolio/budget data stay on this device. Limited or matching Custom access is required.</div>
                <div class="tbp-row"><span>Enable Loans tab</span><input type="checkbox" id="tbp-loan-feature-enabled" ${loanFeatureEnabled ? 'checked' : ''}></div>
                <div class="tbp-row"><span>Use Batch instead of Stats</span><input type="checkbox" id="tbp-batch-feature-enabled" ${batchFeatureEnabled ? 'checked' : ''}></div>
                <div class="tbp-row"><span>Show Debug</span><input type="checkbox" id="tbp-show-debug" ${showDebug ? 'checked' : ''}></div>
            </details>

            <details class="tbp-card" open>
                <summary style="font-weight:bold; cursor:pointer;">Monthly Goals</summary>
                <label class="tbp-muted" style="display:block; margin-top:9px;">GOALS API KEY (OPTIONAL)</label>
                <input type="password" id="tbp-goals-api-key" class="tbp-input" value="${escapeHtml(goalsApiKey)}" placeholder="Uses Bookie key when blank">
                <div class="tbp-muted" style="margin-bottom:8px;">Exact daily calendars require user log access for Item use Xanax (including overdose) and Energy refill. Only those three log types are requested.</div>
                <label class="tbp-muted" style="display:block; margin-top:9px;">XANAX TARGET</label>
                <input type="number" id="tbp-goal-xanax" class="tbp-input" value="${Number(goalsTargets.xanax || 72)}" min="0" step="1">
                <label class="tbp-muted">ENERGY REFILL TARGET</label>
                <input type="number" id="tbp-goal-refills" class="tbp-input" value="${Number(goalsTargets.refills || 27)}" min="0" step="1">
                <label class="tbp-muted">BATTLE STAT GAIN TARGET</label>
                <input type="number" id="tbp-goal-battle-stats" class="tbp-input" value="${Number(goalsTargets.battleStats || 110000000)}" min="0" step="1000000">
                <label class="tbp-muted">ACTIVITY TARGET (HOURS)</label>
                <input type="number" id="tbp-goal-activity-hours" class="tbp-input" value="${Number(goalsTargets.activityHours || 20)}" min="0" step="0.25">
                <label class="tbp-muted">RANKED WAR HITS TARGET (%)</label>
                <input type="number" id="tbp-goal-war-hit-percent" class="tbp-input" value="${Number(goalsTargets.warHitPercent || 0.5)}" min="0" max="100" step="0.1">
                <div class="tbp-muted" style="margin-top:7px;">Ranked Wars are measured separately: your attacks divided by your faction's attacks in each war completed during the calendar month.</div>
            </details>

            <details class="tbp-card">
                <summary style="font-weight:bold; cursor:pointer;">Assistants</summary>
                <div class="tbp-row" style="margin-top:9px;"><span>Chain Report (C)</span><input type="checkbox" id="tbp-chain-assistant-enabled" ${chainAssistantEnabled ? 'checked' : ''}></div>
                <div class="tbp-row"><span>Training (T)</span><input type="checkbox" id="tbp-training-assistant-enabled" ${trainingAssistantEnabled ? 'checked' : ''}></div>
            </details>

            <button class="tbp-btn tbp-btn-success" id="tbp-save-settings" style="width:100%;">Save Settings</button>
            ${renderBookieCacheSettings()}
        `;
    }

    function addDaysToDateKey(dateKey, days) {
        const date = new Date(`${dateKey}T12:00:00`);
        date.setDate(date.getDate() + days);
        return localDateKey(date);
    }

    function displayDateKey(dateKey) {
        return new Date(`${dateKey}T12:00:00`).toLocaleDateString(undefined, {
            month: 'numeric',
            day: 'numeric',
            year: 'numeric'
        });
    }

    function bookieNetForDateRange(startDate, endDate) {
        const from = dateToUnixStart(startDate);
        const to = dateToUnixStart(addDaysToDateKey(endDate, 1));
        return rawLogs.reduce((net, log) => {
            const timestamp = Number(log.timestamp || 0);
            if (timestamp < from || timestamp >= to) return net;
            const type = classifyLog(log);
            const bet = getBetAmount(log);
            if (type === 'win') return net + ((getWinnings(log) || bet) - bet);
            if (type === 'loss') return net - bet;
            return net;
        }, 0);
    }

    function defaultLegacyLoan() {
        return {
            id: LEGACY_LOAN_ID,
            name: 'Jeff Loan',
            originalBalance: LOAN_ORIGINAL_BALANCE,
            recipientId: LOAN_RECIPIENT_ID,
            paymentMode: 'bookie-net',
            regularAmount: 0,
            startDate: LOAN_FIRST_PERIOD_START,
            firstPeriodEnd: LOAN_FIRST_PERIOD_END,
            nextDueDate: '',
            paidThroughDate: localDateKey(new Date()),
            createdAt: Date.parse(`${LOAN_FIRST_PERIOD_START}T12:00:00`) || Date.now()
        };
    }

    function normalizeLoanLedger(ledger) {
        const source = ledger && typeof ledger === 'object' ? ledger : {};
        const oldPayments = Array.isArray(source.payments) ? source.payments : [];
        const sourceVersion = Number(source.version || 0);
        const normalizePayment = (payment, index) => ({
            ...payment,
            id: payment.id || `legacy-payment-${Number(payment.paidAt || 0)}-${index}`
        });
        const verifiedJeffPayments = () => JEFF_VERIFIED_PAYMENTS.map(payment => ({
            ...payment,
            loanId: LEGACY_LOAN_ID,
            type: 'verified'
        }));
        const reconcileJeffPayments = payments => [
            ...payments.filter(payment => String(payment.loanId || LEGACY_LOAN_ID) !== LEGACY_LOAN_ID),
            ...verifiedJeffPayments()
        ];
        if (sourceVersion >= 2 && Array.isArray(source.loans)) {
            const migratingToCaughtUpSchedule = sourceVersion < 3;
            const normalizedPayments = oldPayments.map(normalizePayment);
            const reconciledPayments = sourceVersion < 5
                ? reconcileJeffPayments(normalizedPayments)
                : normalizedPayments;
            if (sourceVersion < 5 || oldPayments.some(payment => !payment?.id)) loanLedgerNeedsMigration = true;
            return {
                version: 5,
                loans: source.loans.filter(loan => loan && loan.id).map(loan => ({
                    ...loan,
                    name: loan.id === LEGACY_LOAN_ID && (!loan.name || loan.name === 'Bookie Loan') ? 'Jeff Loan' : loan.name,
                    originalBalance: Math.max(0, Number(loan.originalBalance || 0)),
                    regularAmount: Math.max(0, Number(loan.regularAmount || 0)),
                    paidThroughDate: loan.id === LEGACY_LOAN_ID && migratingToCaughtUpSchedule
                        ? localDateKey(new Date())
                        : String(loan.paidThroughDate || '')
                })),
                payments: reconciledPayments
            };
        }
        loanLedgerNeedsMigration = true;
        const normalizedLegacyPayments = oldPayments.map((payment, index) => normalizePayment({
            ...payment,
            loanId: payment.loanId || LEGACY_LOAN_ID
        }, index));
        return {
            version: 5,
            loans: [defaultLegacyLoan()],
            payments: reconcileJeffPayments(normalizedLegacyPayments)
        };
    }

    function nextSundayAfter(dateKey) {
        const date = new Date(`${dateKey}T12:00:00`);
        const days = (7 - date.getDay()) % 7 || 7;
        return addDaysToDateKey(dateKey, days);
    }

    function selectedLoan() {
        const loans = Array.isArray(indexedLoanLedger?.loans) ? indexedLoanLedger.loans : [];
        const selected = (pendingLoanDraft?.id === selectedLoanId ? pendingLoanDraft : null)
            || loans.find(loan => loan.id === selectedLoanId)
            || loans[0]
            || null;
        if (selected && selectedLoanId !== selected.id) {
            selectedLoanId = selected.id;
            saveData();
        }
        return selected;
    }

    function loanPayments(loanId) {
        return (Array.isArray(indexedLoanLedger?.payments) ? indexedLoanLedger.payments : [])
            .filter(payment => String(payment.loanId || LEGACY_LOAN_ID) === String(loanId));
    }

    function getBookieLoanPeriods(loan) {
        const today = localDateKey(new Date());
        const firstEnd = loan.firstPeriodEnd || addDaysToDateKey(loan.startDate, 6);
        const periods = [{
            startDate: loan.startDate,
            endDate: firstEnd,
            dueDate: addDaysToDateKey(firstEnd, 1)
        }];
        let startDate = addDaysToDateKey(firstEnd, 1);
        while (startDate <= today) {
            const endDate = addDaysToDateKey(startDate, 6);
            periods.push({ startDate, endDate, dueDate: addDaysToDateKey(endDate, 1) });
            startDate = addDaysToDateKey(startDate, 7);
        }
        return periods.map(period => {
            const weeklyNet = bookieNetForDateRange(period.startDate, period.endDate);
            return {
                ...period,
                weeklyNet,
                calculatedPayment: Math.floor(Math.max(0, weeklyNet) * 0.5),
                closed: today >= period.dueDate
            };
        });
    }

    function getLoanState(loan) {
        if (!loan) return null;
        const payments = loanPayments(loan.id);
        const totalPaid = payments.reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
        const remainingBalance = Math.max(0, Number(loan.originalBalance || 0) - totalPaid);
        if (loan.paymentMode === 'bookie-net') {
            const paidPeriods = new Set(payments.filter(payment => payment.type === 'weekly').map(payment => `${payment.startDate}|${payment.endDate}`));
            const skippedPeriods = new Set(Array.isArray(loan.skippedPeriods) ? loan.skippedPeriods : []);
            const periods = getBookieLoanPeriods(loan);
            const paidThroughDate = String(loan.paidThroughDate || '');
            const duePeriod = periods.find(period => period.closed
                && period.calculatedPayment > 0
                && (!paidThroughDate || period.dueDate > paidThroughDate)
                && !skippedPeriods.has(`${period.startDate}|${period.endDate}`)
                && !paidPeriods.has(`${period.startDate}|${period.endDate}`)) || null;
            const currentPeriod = [...periods].reverse().find(period => !period.closed) || null;
            return { loan, payments, totalPaid, remainingBalance, paidThroughDate, duePeriod, currentPeriod, periods, paidPeriods, skippedPeriods, paymentDue: duePeriod ? Math.min(duePeriod.calculatedPayment, remainingBalance) : 0 };
        }
        const nextDueDate = loan.nextDueDate || nextSundayAfter(loan.startDate || localDateKey(new Date()));
        const isDue = remainingBalance > 0 && localDateKey(new Date()) >= nextDueDate;
        const paymentDue = loan.paymentMode === 'fixed' ? Math.min(Number(loan.regularAmount || 0), remainingBalance) : 0;
        return { loan, payments, totalPaid, remainingBalance, nextDueDate, isDue, paymentDue };
    }

    function renderLoanWeekReview(state) {
        if (!state?.periods) return '';
        return `<details class="tbp-card" open><summary style="font-weight:bold; cursor:pointer;">Weekly payment review</summary><div class="tbp-muted" style="margin-top:7px;">50% of each positive week. Loss weeks owe $0. Skip any unpaid week permanently; it will never be carried forward. Skipping does not change your loan balance.</div>${[...state.periods].reverse().filter(period => period.closed && (!state.paidThroughDate || period.dueDate > state.paidThroughDate)).map(period => {
            const key = `${period.startDate}|${period.endDate}`;
            const paid = state.paidPeriods.has(key);
            const skipped = state.skippedPeriods.has(key);
            const zero = period.calculatedPayment <= 0;
            const status = paid ? 'Recorded' : skipped ? 'Skipped - $0 owed' : zero ? '$0 owed' : 'Unpaid';
            return `<div style="border-top:1px solid #3a3a3a; margin-top:9px; padding-top:7px;"><div class="tbp-row"><span>${displayDateKey(period.startDate)}–${displayDateKey(period.endDate)}</span><strong>${paid || skipped || zero ? status : money(period.calculatedPayment)}</strong></div><div class="tbp-row"><span class="tbp-muted">Weekly net</span><span class="${period.weeklyNet >= 0 ? 'tbp-win' : 'tbp-loss'}">${money(period.weeklyNet)}</span></div>${!paid && !skipped && !zero && state.remainingBalance > 0 ? `<button class="tbp-btn" data-loan-skip-period="${escapeHtml(key)}" style="width:100%; margin-top:5px;">Skip this week · no payment owed</button>` : ''}</div>`;
        }).join('')}</details>`;
    }

    async function skipLoanWeek(loan, key) {
        const state = getLoanState(loan);
        const period = state?.periods?.find(item => `${item.startDate}|${item.endDate}` === key);
        if (!period?.closed || state.paidPeriods.has(key) || state.skippedPeriods.has(key) || period.calculatedPayment <= 0) return;
        if (!confirm(`Permanently skip ${displayDateKey(period.startDate)}–${displayDateKey(period.endDate)} for ${loan.name}? No payment will be recorded, no balance deducted, and this week's amount will not be carried forward.`)) return;
        const previous = JSON.parse(JSON.stringify(indexedLoanLedger));
        loan.skippedPeriods = [...state.skippedPeriods, key];
        try {
            await storeIndexedLoanLedger(indexedLoanLedger);
            lastLoadStatus = 'Week skipped permanently. No payment recorded or carried forward.';
        } catch (error) {
            indexedLoanLedger = previous;
            alert(`Could not save skipped week: ${String(error?.message || error)}`);
        }
        render();
    }

    function loanDueCount() {
        return (indexedLoanLedger.loans || []).filter(loan => {
            const state = getLoanState(loan);
            return state?.remainingBalance > 0 && (loan.paymentMode === 'bookie-net' ? Boolean(state.duePeriod) : state.isDue);
        }).length;
    }

    function recentLoanPayments(state) {
        return [...state.payments].sort((a, b) => {
            const bDate = b.paymentDate ? Date.parse(`${b.paymentDate}T12:00:00`) : Number(b.paidAt || 0);
            const aDate = a.paymentDate ? Date.parse(`${a.paymentDate}T12:00:00`) : Number(a.paidAt || 0);
            return Number(bDate || 0) - Number(aDate || 0);
        });
    }

    function loanPaymentDateLabel(payment) {
        if (payment.label) return String(payment.label);
        if (/^\d{4}-\d{2}-\d{2}$/.test(String(payment.paymentDate || ''))) {
            return displayDateKey(payment.paymentDate);
        }
        if (Number.isFinite(Number(payment.paidAt)) && Number(payment.paidAt) > 0) {
            return new Date(Number(payment.paidAt)).toLocaleDateString();
        }
        if (/^\d{4}-\d{2}-\d{2}$/.test(String(payment.startDate || ''))
            && /^\d{4}-\d{2}-\d{2}$/.test(String(payment.endDate || ''))) {
            return `${displayDateKey(payment.startDate)}–${displayDateKey(payment.endDate)}`;
        }
        return 'Legacy record';
    }

    function loanModeLabel(mode) {
        if (mode === 'fixed') return 'Regular fixed weekly';
        if (mode === 'manual') return 'Irregular / enter weekly';
        return '50% of positive Bookie net';
    }

    function loanUpcomingPayment(loan, state) {
        if (!state || state.remainingBalance <= 0) return { paid: true, amount: 0, dueDate: '', isDue: false, canRecord: false };
        if (loan.paymentMode === 'bookie-net') {
            const period = state.duePeriod || state.currentPeriod || null;
            return {
                paid: false,
                amount: Math.min(Number(period?.calculatedPayment || 0), state.remainingBalance),
                dueDate: period?.dueDate || '',
                isDue: Boolean(state.duePeriod),
                canRecord: Boolean(state.duePeriod),
                estimated: !state.duePeriod
            };
        }
        return {
            paid: false,
            amount: loan.paymentMode === 'fixed' ? Math.min(Number(loan.regularAmount || 0), state.remainingBalance) : 0,
            dueDate: state.nextDueDate || '',
            isDue: Boolean(state.isDue),
            canRecord: true,
            estimated: false
        };
    }

    function renderLoanSummary(body, loans) {
        body.innerHTML = `
            <div class="tbp-row" style="margin:0 0 8px; align-items:center;">
                <strong>Loan Summary</strong>
                <button class="tbp-btn tbp-btn-primary" id="tbp-new-loan">New Loan</button>
            </div>
            ${loans.length ? loans.map(loan => {
                const state = getLoanState(loan);
                const upcoming = loanUpcomingPayment(loan, state);
                const manualInputId = `tbp-summary-payment-${String(loan.id).replace(/[^a-z0-9_-]/gi, '-')}`;
                return `
                    <div class="tbp-card" style="border-left:6px solid ${upcoming.paid ? '#28a745' : upcoming.isDue ? '#d9534f' : '#4da3ff'};">
                        <div class="tbp-row" style="margin-top:0;"><strong>${escapeHtml(loan.name)}</strong><strong class="${upcoming.isDue ? 'tbp-loss' : upcoming.paid ? 'tbp-win' : 'tbp-blue'}">${upcoming.paid ? 'PAID' : upcoming.isDue ? 'DUE' : upcoming.dueDate ? displayDateKey(upcoming.dueDate) : 'Upcoming'}</strong></div>
                        <div class="tbp-row"><span>Remaining</span><strong>${money(state?.remainingBalance || 0)}</strong></div>
                        <div class="tbp-row"><span>${upcoming.estimated ? 'Current estimate' : 'Upcoming payment'}</span><strong>${loan.paymentMode === 'manual' ? 'Enter amount' : money(upcoming.amount)}</strong></div>
                        <div class="tbp-row"><span>Schedule</span><span>${escapeHtml(loanModeLabel(loan.paymentMode))}</span></div>
                        ${!upcoming.paid && loan.paymentMode === 'manual' ? `<input id="${manualInputId}" data-loan-id="${escapeHtml(loan.id)}" class="tbp-input tbp-summary-loan-amount" inputmode="numeric" placeholder="Payment amount" style="margin-top:8px;">` : ''}
                        <div class="tbp-btn-row" style="margin-top:8px;">
                            <button class="tbp-btn" data-loan-id="${escapeHtml(loan.id)}" data-loan-action="manage">Details</button>
                            ${!upcoming.paid && upcoming.canRecord ? `<button class="tbp-btn tbp-btn-success" data-loan-id="${escapeHtml(loan.id)}" data-loan-action="pay">${upcoming.isDue ? 'Record Payment' : 'Record Early'}</button>` : ''}
                        </div>
                        ${upcoming.estimated ? '<div class="tbp-muted" style="margin-top:7px;">Bookie-net payment becomes recordable after the week closes.</div>' : ''}
                    </div>
                `;
            }).join('') : '<div class="tbp-card tbp-muted">No loans yet. Create one to begin.</div>'}
        `;
    }

    function renderLoans(body) {
        const loans = [
            ...(indexedLoanLedger.loans || []),
            ...(pendingLoanDraft ? [pendingLoanDraft] : [])
        ];
        if (loanView === 'summary') {
            renderLoanSummary(body, loans);
            return;
        }
        const loan = selectedLoan();
        const state = getLoanState(loan);
        const today = localDateKey(new Date());
        const recent = state ? recentLoanPayments(state) : [];
        const period = state?.duePeriod || state?.currentPeriod || null;
        const isDue = state && state.remainingBalance > 0 && (loan.paymentMode === 'bookie-net' ? Boolean(state.duePeriod) : state.isDue);
        const dueDate = loan?.paymentMode === 'bookie-net' ? period?.dueDate : state?.nextDueDate;
        const scheduledAmount = loan?.paymentMode === 'bookie-net'
            ? Math.min(Number(period?.calculatedPayment || 0), Number(state?.remainingBalance || 0))
            : Number(state?.paymentDue || 0);

        body.innerHTML = `
            <button class="tbp-btn" id="tbp-loans-home" style="width:100%; margin-bottom:8px;">← All Loans</button>
            <div class="tbp-row" style="margin:0 0 8px; gap:7px;">
                <select id="tbp-loan-select" class="tbp-select" style="margin:0; flex:1;">
                    ${loans.length ? loans.map(item => `<option value="${escapeHtml(item.id)}" ${item.id === loan?.id ? 'selected' : ''}>${escapeHtml(item.name)}</option>`).join('') : '<option value="">No loans</option>'}
                </select>
                <button class="tbp-btn tbp-btn-primary" id="tbp-new-loan">New</button>
            </div>
            ${state ? `
                <div class="tbp-card" style="border-left:6px solid ${isDue ? '#d9534f' : state.remainingBalance ? '#4da3ff' : '#28a745'};">
                    <div class="tbp-row" style="margin-top:0;"><strong>${escapeHtml(loan.name)}</strong><strong class="${isDue ? 'tbp-loss' : 'tbp-muted'}">${state.remainingBalance <= 0 ? 'Paid' : isDue ? 'PAYMENT DUE' : `Due ${displayDateKey(dueDate)}`}</strong></div>
                    <div class="tbp-summary-grid" style="margin-top:8px;">
                        <div class="tbp-summary-box"><div class="tbp-summary-label">Original</div><div class="tbp-summary-value" style="font-size:13px;">${money(loan.originalBalance)}</div></div>
                        <div class="tbp-summary-box"><div class="tbp-summary-label">Remaining</div><div class="tbp-summary-value ${state.remainingBalance ? 'tbp-loss' : 'tbp-win'}" style="font-size:13px;">${money(state.remainingBalance)}</div></div>
                        <div class="tbp-summary-box"><div class="tbp-summary-label">Paid</div><div class="tbp-summary-value tbp-win" style="font-size:13px;">${money(state.totalPaid)}</div></div>
                        <div class="tbp-summary-box"><div class="tbp-summary-label">${loan.paymentMode === 'manual' ? 'Weekly Amount' : isDue ? 'Due Now' : 'Next Payment'}</div><div class="tbp-summary-value ${isDue ? 'tbp-loss' : 'tbp-blue'}" style="font-size:13px;">${loan.paymentMode === 'manual' ? 'Enter below' : money(scheduledAmount)}</div></div>
                    </div>
                    <div class="tbp-row"><span>Schedule</span><span>${escapeHtml(loanModeLabel(loan.paymentMode))}</span></div>
                    ${loan.recipientId ? `<div class="tbp-row"><span>Recipient</span><span>${escapeHtml(loan.recipientId)}</span></div>` : ''}
                    ${state.paidThroughDate ? `<div class="tbp-row"><span>Schedule caught up through</span><span>${displayDateKey(state.paidThroughDate)}</span></div>` : ''}
                    ${period ? `<div class="tbp-row"><span>Period</span><span>${displayDateKey(period.startDate)}–${displayDateKey(period.endDate)}</span></div>${loan.paymentMode === 'bookie-net' ? `<div class="tbp-row"><span>Weekly net</span><span class="${period.weeklyNet >= 0 ? 'tbp-win' : 'tbp-loss'}">${money(period.weeklyNet)}</span></div>` : ''}` : ''}
                    ${isDue ? `
                        ${loan.paymentMode === 'manual' ? `<input type="text" inputmode="numeric" id="tbp-weekly-loan-payment-amount" class="tbp-input" placeholder="Amount paid this week" style="margin-top:9px;">` : ''}
                        <button class="tbp-btn tbp-btn-success" id="tbp-mark-loan-paid" style="width:100%; margin-top:7px;">Record Weekly Payment${loan.paymentMode === 'manual' ? '' : ` · ${money(scheduledAmount)}`}</button>
                        ${loan.paymentMode === 'bookie-net' ? `<button class="tbp-btn" id="tbp-mark-loan-caught-up" style="width:100%; margin-top:7px;">Clear Old Weekly Reminders</button>` : ''}
                    ` : ''}
                </div>

                ${renderLoanWeekReview(state)}
                ${state.remainingBalance > 0 ? `
                    <details class="tbp-card">
                        <summary style="font-weight:bold; cursor:pointer;">Extra payment</summary>
                        <input type="date" id="tbp-manual-loan-payment-date" class="tbp-input" value="${today}" style="margin-top:9px;">
                        <input type="text" inputmode="numeric" id="tbp-manual-loan-payment-amount" class="tbp-input" placeholder="Amount">
                        <button class="tbp-btn tbp-btn-primary" id="tbp-record-manual-loan-payment" style="width:100%;">Record Extra Payment</button>
                    </details>
                ` : ''}

                <details class="tbp-card" ${Number(loan.originalBalance || 0) <= 0 ? 'open' : ''}>
                    <summary style="font-weight:bold; cursor:pointer;">Edit loan</summary>
                    <label class="tbp-muted" style="display:block; margin-top:9px;">NAME</label>
                    <input id="tbp-loan-name" class="tbp-input" value="${escapeHtml(loan.name)}">
                    <label class="tbp-muted">ORIGINAL AMOUNT OWED</label>
                    <input id="tbp-loan-balance" inputmode="numeric" class="tbp-input" value="${Number(loan.originalBalance || 0)}">
                    <label class="tbp-muted">RECIPIENT / NOTE</label>
                    <input id="tbp-loan-recipient" class="tbp-input" value="${escapeHtml(loan.recipientId || '')}">
                    <label class="tbp-muted">PAYMENT TYPE</label>
                    <select id="tbp-loan-mode" class="tbp-select">
                        <option value="fixed" ${loan.paymentMode === 'fixed' ? 'selected' : ''}>Regular fixed weekly</option>
                        <option value="manual" ${loan.paymentMode === 'manual' ? 'selected' : ''}>Irregular / enter weekly</option>
                        <option value="bookie-net" ${loan.paymentMode === 'bookie-net' ? 'selected' : ''}>50% positive Bookie net</option>
                    </select>
                    <label class="tbp-muted">FIXED WEEKLY AMOUNT</label>
                    <input id="tbp-loan-regular-amount" inputmode="numeric" class="tbp-input" value="${Number(loan.regularAmount || 0)}">
                    <label class="tbp-muted">START DATE</label>
                    <input id="tbp-loan-start-date" type="date" class="tbp-input" value="${escapeHtml(loan.startDate || today)}">
                    <label class="tbp-muted">NEXT WEEKLY DUE DATE</label>
                    <input id="tbp-loan-next-due-date" type="date" class="tbp-input" value="${escapeHtml(loan.nextDueDate || nextSundayAfter(loan.startDate || today))}">
                    <div class="tbp-btn-row">
                        <button class="tbp-btn tbp-btn-success" id="tbp-save-loan">Save</button>
                        <button class="tbp-btn tbp-btn-danger" id="tbp-delete-loan">Delete</button>
                    </div>
                </details>

                <div class="tbp-card">
                    <strong>Payment history</strong>
                    ${recent.length ? recent.map(item => `<div class="tbp-row"><span>${escapeHtml(loanPaymentDateLabel(item))} · ${item.type === 'weekly' ? 'Weekly' : item.type === 'verified' ? 'Verified' : 'Extra'}</span><span style="display:flex; align-items:center; gap:7px;"><span class="tbp-win">${money(item.amount)}</span><button class="tbp-btn tbp-btn-danger tbp-delete-loan-payment" data-payment-id="${escapeHtml(item.id)}" style="padding:2px 7px; min-width:0;">×</button></span></div>`).join('') : '<div class="tbp-muted" style="margin-top:7px;">No payments recorded.</div>'}
                </div>
            ` : '<div class="tbp-muted">Create a loan to begin tracking it.</div>'}
        `;
    }

    async function recordWeeklyLoanPayment(loan, amount, { allowEarly = false, button = null } = {}) {
        const state = getLoanState(loan);
        const period = state?.duePeriod || null;
        const canRecord = loan?.paymentMode === 'bookie-net'
            ? Boolean(period)
            : Boolean(state?.isDue || allowEarly);
        if (!loan || !state || !canRecord) {
            alert(loan?.paymentMode === 'bookie-net'
                ? 'The Bookie-net week has not closed yet.'
                : 'There is no weekly payment available to record.');
            return false;
        }
        const paymentAmount = Math.floor(Number(amount || 0));
        if (!Number.isFinite(paymentAmount) || paymentAmount <= 0) {
            alert('Enter the amount paid this week.');
            return false;
        }
        if (paymentAmount > state.remainingBalance) {
            alert(`That payment is larger than the remaining balance of ${money(state.remainingBalance)}.`);
            return false;
        }
        const earlyText = !state.isDue && loan.paymentMode !== 'bookie-net' ? ' early' : '';
        if (!confirm(`Record${earlyText} a weekly payment of ${money(paymentAmount)} for ${loan.name}?`)) return false;
        if (button) {
            button.disabled = true;
            button.textContent = 'Saving...';
        }
        const previous = JSON.parse(JSON.stringify(indexedLoanLedger));
        indexedLoanLedger.payments.push({
            id: `payment-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            loanId: loan.id,
            type: 'weekly',
            ...(period ? {
                startDate: period.startDate,
                endDate: period.endDate,
                dueDate: period.dueDate,
                weeklyNet: period.weeklyNet
            } : { dueDate: state.nextDueDate }),
            amount: paymentAmount,
            recipientId: loan.recipientId || '',
            paymentDate: localDateKey(new Date()),
            paidAt: Date.now()
        });
        if (loan.paymentMode !== 'bookie-net') loan.nextDueDate = addDaysToDateKey(state.nextDueDate, 7);
        try {
            await storeIndexedLoanLedger(indexedLoanLedger);
            lastLoadStatus = `Recorded ${money(paymentAmount)} paid toward ${loan.name}.`;
            render();
            return true;
        } catch (error) {
            indexedLoanLedger = previous;
            alert(`Could not save the payment record: ${String(error?.message || error)}`);
            render();
            return false;
        }
    }

    function renderStats(body) {
        const stats = getColorBetStats();
        const total = stats.total;
        const colorStyles = {
            hockeyYellow: 'border-left:6px solid #d4ad00;',
            hockeyGreen: 'border-left:6px solid #28a745;',
            hockeyMoss: 'border-left:6px solid #5f672c;',
            hockeyOtOrange: 'border-left:6px solid #f29b38;',
            hockeyOtOlive: 'border-left:6px solid #74852e;',
            slate: 'border-left:6px solid #546e7a;',
            green: 'border-left:6px solid #28a745;',
            yellow: 'border-left:6px solid #d4ad00;',
            lime: 'border-left:6px solid #7fb52c;',
            olive: 'border-left:6px solid #8a8f22;',
            orange: 'border-left:6px solid #e87800;',
            other: 'border-left:6px solid #777;',
            non3way: 'border-left:6px solid #4da3ff;'
        };
        const footballKeys = new Set(['slate', 'yellow', 'lime', 'green', 'olive', 'orange']);
        const hockeyKeys = new Set(['hockeyYellow', 'hockeyGreen', 'hockeyMoss', 'hockeyOtOrange', 'hockeyOtOlive']);
        const footballRows = stats.rows.filter(row => footballKeys.has(row.key));
        const hockeyRows = stats.rows.filter(row => hockeyKeys.has(row.key));
        const otherRows = stats.rows.filter(row => !footballKeys.has(row.key) && !hockeyKeys.has(row.key));
        const renderStatRows = rows => rows.map(row => `
            <div class="tbp-card" style="${colorStyles[row.key]}">
                <div style="font-weight:bold; font-size:13px;">${row.label}</div>
                <div class="tbp-muted" style="margin:2px 0 5px;">${escapeHtml(row.rule)}</div>
                <div class="tbp-row"><span>Record</span><span>${row.wins}-${row.losses}</span></div>
                <div class="tbp-row"><span>Win / Loss</span><span>${row.winPct.toFixed(1)}% / ${row.lossPct.toFixed(1)}%</span></div>
                <div class="tbp-row"><span>Net</span><span class="${row.net >= 0 ? 'tbp-win' : 'tbp-loss'}">${money(row.net)}</span></div>
            </div>
        `).join('');
        const renderStatSection = (key, title, expanded, rows) => {
            const summary = rows.reduce((result, row) => ({
                wins: result.wins + row.wins,
                losses: result.losses + row.losses,
                net: result.net + row.net
            }), { wins: 0, losses: 0, net: 0 });
            return `
                <button class="tbp-btn tbp-stats-section-toggle" data-tbp-stats-section="${key}" aria-expanded="${expanded ? 'true' : 'false'}" style="display:flex; align-items:center; justify-content:space-between; width:100%; margin:10px 0 8px; padding:9px 10px; background:#303030; border:1px solid #4a4a4a; color:#eee; text-align:left;">
                    <span style="font-weight:bold; font-size:13px;">${title}</span>
                    <span style="font-size:11px; color:#bbb;">${summary.wins}-${summary.losses} · <span class="${summary.net >= 0 ? 'tbp-win' : 'tbp-loss'}">${money(summary.net)}</span> · ${expanded ? '▼' : '▶'}</span>
                </button>
                <div class="tbp-stats-section" data-tbp-stats-body="${key}" style="display:${expanded ? 'block' : 'none'};">
                    ${renderStatRows(rows)}
                </div>
            `;
        };
        body.innerHTML = `
            <div class="tbp-muted" style="margin-bottom:8px;">${lastLoadStatus}</div>
            <div class="tbp-muted" style="margin-bottom:8px;">Stats group all cached Bookie outcomes logged from ${escapeHtml(stats.fromDate)} through today, matching Daily's date rule. Captured 3-Way Football bets use the colored rules; other straight-win and non-equivalent results remain in their separate boxes.</div>
            <button class="tbp-btn tbp-btn-primary" id="tbp-measure-stats-btn" style="width:100%; margin-bottom:8px;">Refresh Outcome Audit</button>
            <div class="tbp-row" style="margin:0 2px 4px;"><span>Captured with market details</span><span>${stats.trackedPlaced}</span></div>
            <div class="tbp-row" style="margin:0 2px 4px;"><span>Settled / Open / Refunded</span><span>${stats.total.settled} / ${stats.total.open} / ${stats.total.refunds}</span></div>
            <div class="tbp-row" style="margin:0 2px 9px;"><span>Other/unclassified Bookie bets</span><span>${stats.excludedUntracked}</span></div>
            ${stats.unmatchedResults ? `<div class="tbp-row" style="margin:0 2px 9px;"><span>Torn results without placement match</span><span>${stats.unmatchedResults} · included as non-equivalent</span></div>` : ''}
            ${Math.abs(stats.reconciliationDelta) >= 1 ? `<div class="tbp-row" style="margin:0 2px 9px;"><span>Provisional provider difference vs Daily</span><span class="${stats.reconciliationDelta >= 0 ? 'tbp-win' : 'tbp-loss'}">${money(stats.reconciliationDelta)}</span></div>` : ''}
            ${stats.excludedUntracked ? '<div class="tbp-muted" style="margin-bottom:9px;">Other/unclassified can include other sports, other markets, and older bets without captured fixture details. Their Torn outcomes are included under Other / Non-Equivalent so they are no longer dropped from the Stats record or net.</div>' : ''}
            <div class="tbp-summary-grid">
                <div class="tbp-summary-box"><div class="tbp-summary-label">Total Record</div><div class="tbp-summary-value">${total.wins}-${total.losses}</div></div>
                <div class="tbp-summary-box"><div class="tbp-summary-label">Win / Loss</div><div class="tbp-summary-value" style="font-size:13px;">${total.winPct.toFixed(1)}% / ${total.lossPct.toFixed(1)}%</div></div>
                <div class="tbp-summary-box" style="grid-column:1 / -1;"><div class="tbp-summary-label">Total Net</div><div class="tbp-summary-value ${total.net >= 0 ? 'tbp-win' : 'tbp-loss'}">${money(total.net)}</div></div>
            </div>
            ${renderStatSection('football', 'Football / Soccer Colors', footballStatsExpanded, footballRows)}
            ${renderStatSection('hockey', 'Hockey Colors', hockeyStatsExpanded, hockeyRows)}
            <div style="font-weight:bold; font-size:13px; margin:12px 2px 7px;">Other Bookie Bets</div>
            ${renderStatRows(otherRows)}
            ${(stats.before.classifiedPlaced || stats.before.missingFixture) ? `
                <div class="tbp-card" style="border-left:6px solid #4da3ff;">
                    <div style="font-weight:bold; font-size:13px;">Before ${escapeHtml(stats.fromDate)}</div>
                    <div class="tbp-muted" style="margin:2px 0 5px;">Cached history outside the selected Stats date range; kept separate from the totals above.</div>
                    <div class="tbp-row"><span>Captured with market details</span><span>${stats.before.classifiedPlaced}</span></div>
                    <div class="tbp-row"><span>Other/unclassified Bookie bets</span><span>${stats.before.missingFixture}</span></div>
                    <div class="tbp-row"><span>Record</span><span>${stats.before.total.wins}-${stats.before.total.losses}</span></div>
                    <div class="tbp-row"><span>Open / Refunded</span><span>${stats.before.total.open} / ${stats.before.total.refunds}</span></div>
                    <div class="tbp-row"><span>Net</span><span class="${stats.before.total.net >= 0 ? 'tbp-win' : 'tbp-loss'}">${money(stats.before.total.net)}</span></div>
                </div>
            ` : ''}
            ${total.settled === 0 ? '<div class="tbp-muted">No settled, tracked bets with captured home/away evidence were found in this date range yet.</div>' : ''}
        `;
    }

    function captureVisibleScanSettings() {
        const modeInput = document.getElementById('tbp-scan-mode');
        const dateInput = document.getElementById('tbp-scan-start-date');
        const pagesInput = document.getElementById('tbp-max-pages');
        if (!modeInput && !dateInput && !pagesInput) return;

        if (modeInput) scanMode = modeInput.value;
        if (dateInput) scanStartDate = dateInput.value || defaultScanStartDate();
        if (pagesInput) {
            maxPages = Math.max(1, Math.min(
                Number(pagesInput.value || 5),
                MAX_API_PAGES_PER_SCAN
            ));
        }
        saveData();
    }

    function attachEvents() {
        const budgetStock = document.getElementById('tbp-budget-stock');
        if (budgetStock) budgetStock.onchange = () => {
            budgetSelection = budgetStock.value;
            localStorage.setItem('tbp_budget_stock', budgetSelection);
            budgetError = '';
            recalculateBudget();
        };
        const budgetRefresh = document.getElementById('tbp-budget-recalculate');
        if (budgetRefresh) budgetRefresh.onclick = recalculateBudget;
        const budgetActivity = document.getElementById('tbp-budget-activity');
        if (budgetActivity) budgetActivity.onclick = () => refreshBudgetActivity(true);
        ['tbp-scan-mode', 'tbp-scan-start-date', 'tbp-max-pages'].forEach(id => {
            const input = document.getElementById(id);
            if (input) input.onchange = captureVisibleScanSettings;
        });

        document.querySelectorAll('.tbp-tab').forEach(tab => {
            tab.onclick = () => {
                captureVisibleScanSettings();
                activeTab = tab.dataset.tab;
                if (activeTab === 'loans') loanView = 'summary';
                saveData();
                render();
            };
        });

        document.querySelectorAll('[data-goals-month]').forEach(button => {
            button.onclick = () => {
                const view = button.dataset.goalsMonth;
                goalsMonthView = ['current', 'previous'].includes(view) ? view : 'current';
                render();
                ensureGoalsCalendar(goalsMonthView);
            };
        });

        const refreshGoalsBtn = document.getElementById('tbp-refresh-goals');
        if (refreshGoalsBtn) refreshGoalsBtn.onclick = () => fetchGoalsData();

        document.getElementById('tbp-hide-btn').onclick = e => {
            e.stopPropagation();
            captureVisibleScanSettings();
            isMinimized = true;
            saveData();
            render();
        };

        document.getElementById('tbp-refresh-btn').onclick = async () => {
            captureVisibleScanSettings();
            const btn = document.getElementById('tbp-refresh-btn');
            const fullBtn = document.getElementById('tbp-full-rescan-btn');
            btn.innerText = 'Checking...';
            btn.disabled = true;
            fullBtn.disabled = true;
            await fetchLogs();
            btn.disabled = false;
            fullBtn.disabled = false;
            btn.innerText = 'Check for New Data';
            render();
        };

        document.querySelectorAll('[data-tbp-capture-bet-id]').forEach(button => {
            let handled = false;
            const armCapture = event => {
                if (handled) return;
                handled = true;
                event?.preventDefault?.();
                event?.stopPropagation?.();
                button.textContent = 'Arming…';
                button.style.color = '#ffd166';
                try {
                    armManualCaptureFromButton(button);
                } catch (error) {
                    handled = false;
                    button.textContent = 'Error';
                    button.style.color = '#ff6b6b';
                    const reason = String(error?.message || error || 'unknown error');
                    lastLoadStatus = `Capture error: ${reason}`;
                    showManualCaptureNotice(`CAPTURE ERROR — ${reason}`);
                    console.error('Bookie Panel capture button failed.', error);
                }
            };
            button.addEventListener('touchstart', armCapture, { passive: false });
            button.addEventListener('pointerdown', armCapture);
            button.onclick = armCapture;
        });

        const checkScoresBtn = document.getElementById('tbp-check-scores-btn');
        if (checkScoresBtn) {
            checkScoresBtn.onclick = async () => {
                checkScoresBtn.disabled = true;
                checkScoresBtn.textContent = 'Checking...';
                await checkOpenBetScores();
                render();
            };
        }

        const measureStatsBtn = document.getElementById('tbp-measure-stats-btn');
        document.querySelectorAll('.tbp-stats-section-toggle').forEach(button => {
            button.onclick = () => {
                const section = button.dataset.tbpStatsSection;
                if (section === 'football') footballStatsExpanded = !footballStatsExpanded;
                if (section === 'hockey') hockeyStatsExpanded = !hockeyStatsExpanded;
                saveData();
                render();
            };
        });

        if (measureStatsBtn) {
            measureStatsBtn.onclick = async () => {
                measureStatsBtn.disabled = true;
                measureStatsBtn.textContent = 'Auditing...';
                await measureTrackedStatsDatabase();
                render();
            };
        }

        const markLoanPaidBtn = document.getElementById('tbp-mark-loan-paid');
        if (markLoanPaidBtn) {
            markLoanPaidBtn.onclick = async () => {
                const loan = selectedLoan();
                const state = getLoanState(loan);
                const manualInput = document.getElementById('tbp-weekly-loan-payment-amount');
                const amount = loan?.paymentMode === 'manual'
                    ? Math.floor(Number(String(manualInput?.value || '').replace(/[$,\s]/g, '')))
                    : Math.floor(Number(state?.paymentDue || 0));
                await recordWeeklyLoanPayment(loan, amount, { button: markLoanPaidBtn });
            };
        }

        const manualLoanPaymentBtn = document.getElementById('tbp-record-manual-loan-payment');
        if (manualLoanPaymentBtn) {
            manualLoanPaymentBtn.onclick = async () => {
                const dateInput = document.getElementById('tbp-manual-loan-payment-date');
                const amountInput = document.getElementById('tbp-manual-loan-payment-amount');
                const paymentDate = String(dateInput?.value || '').trim();
                const amountText = String(amountInput?.value || '').replace(/[$,\s]/g, '');
                const amount = Math.floor(Number(amountText));
                const loan = selectedLoan();
                const state = getLoanState(loan);
                if (!loan || !state) return;
                if (!/^\d{4}-\d{2}-\d{2}$/.test(paymentDate)) {
                    alert('Choose the date the manual payment was made.');
                    return;
                }
                if (!Number.isFinite(amount) || amount <= 0) {
                    alert('Enter a manual payment amount greater than $0.');
                    return;
                }
                if (amount > state.remainingBalance) {
                    alert(`That payment is larger than the remaining loan balance of ${money(state.remainingBalance)}.`);
                    return;
                }
                if (!confirm(`Record an extra payment of ${money(amount)} toward ${loan.name} on ${displayDateKey(paymentDate)}?`)) return;

                manualLoanPaymentBtn.disabled = true;
                manualLoanPaymentBtn.textContent = 'Saving payment...';
                const previous = JSON.parse(JSON.stringify(indexedLoanLedger));
                indexedLoanLedger.payments.push({
                    id: `payment-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                    loanId: loan.id,
                    type: 'extra',
                    paymentDate,
                    amount,
                    recipientId: loan.recipientId || '',
                    paidAt: Date.now()
                });
                try {
                    await storeIndexedLoanLedger(indexedLoanLedger);
                    lastLoadStatus = `Recorded extra payment of ${money(amount)} toward ${loan.name}.`;
                } catch (error) {
                    indexedLoanLedger = previous;
                    alert(`Could not save the manual payment: ${String(error?.message || error)}`);
                }
                render();
            };
        }

        document.querySelectorAll('[data-loan-skip-period]').forEach(button => {
            button.onclick = async () => {
                if (button.disabled) return;
                button.disabled = true;
                try { await skipLoanWeek(selectedLoan(), String(button.dataset.loanSkipPeriod || '')); }
                finally { button.disabled = false; }
            };
        });

        const markLoanCaughtUpBtn = document.getElementById('tbp-mark-loan-caught-up');
        if (markLoanCaughtUpBtn) markLoanCaughtUpBtn.onclick = async () => {
            const loan = selectedLoan();
            if (!loan || loan.paymentMode !== 'bookie-net') return;
            const throughDate = localDateKey(new Date());
            if (!confirm(`Clear overdue weekly reminders for ${loan.name} through ${displayDateKey(throughDate)}? This does not add or remove money paid.`)) return;
            const previous = JSON.parse(JSON.stringify(indexedLoanLedger));
            loan.paidThroughDate = throughDate;
            try {
                await storeIndexedLoanLedger(indexedLoanLedger);
                lastLoadStatus = `${loan.name} is caught up through ${displayDateKey(throughDate)}.`;
            } catch (error) {
                indexedLoanLedger = previous;
                alert(`Could not update the loan schedule: ${String(error?.message || error)}`);
            }
            render();
        };

        document.querySelectorAll('.tbp-delete-loan-payment').forEach(button => {
            button.onclick = async () => {
                const loan = selectedLoan();
                const paymentId = String(button.dataset.paymentId || '');
                const payment = indexedLoanLedger.payments.find(item => item.id === paymentId && String(item.loanId || LEGACY_LOAN_ID) === String(loan?.id || ''));
                if (!loan || !payment || !confirm(`Remove the ${money(payment.amount)} payment record from ${loan.name}?`)) return;
                const previous = JSON.parse(JSON.stringify(indexedLoanLedger));
                indexedLoanLedger.payments = indexedLoanLedger.payments.filter(item => item.id !== paymentId);
                try {
                    await storeIndexedLoanLedger(indexedLoanLedger);
                    lastLoadStatus = `Removed the ${money(payment.amount)} payment record from ${loan.name}.`;
                } catch (error) {
                    indexedLoanLedger = previous;
                    alert(`Could not remove the payment: ${String(error?.message || error)}`);
                }
                render();
            };
        });

        const loansHomeBtn = document.getElementById('tbp-loans-home');
        if (loansHomeBtn) loansHomeBtn.onclick = () => {
            loanView = 'summary';
            render();
        };

        document.querySelectorAll('[data-loan-action="manage"]').forEach(button => {
            button.onclick = () => {
                selectedLoanId = String(button.dataset.loanId || '');
                loanView = 'detail';
                saveData();
                render();
            };
        });

        document.querySelectorAll('[data-loan-action="pay"]').forEach(button => {
            button.onclick = async () => {
                const loanId = String(button.dataset.loanId || '');
                const loan = (indexedLoanLedger.loans || []).find(item => String(item.id) === loanId);
                const state = getLoanState(loan);
                const upcoming = loanUpcomingPayment(loan, state);
                const manualInput = Array.from(document.querySelectorAll('.tbp-summary-loan-amount'))
                    .find(input => String(input.dataset.loanId || '') === loanId);
                const amount = loan?.paymentMode === 'manual'
                    ? Math.floor(Number(String(manualInput?.value || '').replace(/[$,\s]/g, '')))
                    : Math.floor(Number(upcoming.amount || 0));
                await recordWeeklyLoanPayment(loan, amount, { allowEarly: loan?.paymentMode !== 'bookie-net', button });
            };
        });

        const loanSelect = document.getElementById('tbp-loan-select');
        if (loanSelect) loanSelect.onchange = () => {
            selectedLoanId = loanSelect.value;
            loanView = 'detail';
            saveData();
            render();
        };

        const newLoanBtn = document.getElementById('tbp-new-loan');
        if (newLoanBtn) newLoanBtn.onclick = () => {
            if (pendingLoanDraft) {
                selectedLoanId = pendingLoanDraft.id;
                loanView = 'detail';
                saveData();
                render();
                return;
            }
            const id = `loan-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
            const startDate = localDateKey(new Date());
            pendingLoanDraft = {
                id,
                name: `Loan ${indexedLoanLedger.loans.length + 1}`,
                originalBalance: 0,
                recipientId: '',
                paymentMode: 'fixed',
                regularAmount: 0,
                startDate,
                nextDueDate: nextSundayAfter(startDate),
                createdAt: Date.now()
            };
            selectedLoanId = id;
            loanView = 'detail';
            saveData();
            render();
        };

        const saveLoanBtn = document.getElementById('tbp-save-loan');
        if (saveLoanBtn) saveLoanBtn.onclick = async () => {
            const loan = selectedLoan();
            if (!loan) return;
            const name = String(document.getElementById('tbp-loan-name')?.value || '').trim();
            const balance = Math.floor(Number(String(document.getElementById('tbp-loan-balance')?.value || '').replace(/[$,\s]/g, '')));
            const regularAmount = Math.floor(Number(String(document.getElementById('tbp-loan-regular-amount')?.value || '').replace(/[$,\s]/g, '')));
            const recipientId = String(document.getElementById('tbp-loan-recipient')?.value || '').trim();
            const paymentMode = String(document.getElementById('tbp-loan-mode')?.value || 'manual');
            const startDate = String(document.getElementById('tbp-loan-start-date')?.value || '').trim();
            const nextDueDate = String(document.getElementById('tbp-loan-next-due-date')?.value || '').trim();
            const paid = loanPayments(loan.id).reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
            if (!name) return alert('Enter a loan name.');
            if (!Number.isFinite(balance) || balance <= 0) return alert('Enter an amount owed greater than $0.');
            if (balance < paid) return alert(`The amount owed cannot be below the ${money(paid)} already recorded as paid.`);
            if (paymentMode === 'fixed' && (!Number.isFinite(regularAmount) || regularAmount <= 0)) return alert('Enter the regular weekly payment amount.');
            if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) return alert('Choose a valid start date.');
            if (paymentMode !== 'bookie-net' && !/^\d{4}-\d{2}-\d{2}$/.test(nextDueDate)) return alert('Choose the next weekly due date.');
            const previous = JSON.parse(JSON.stringify(indexedLoanLedger));
            const wasDraft = pendingLoanDraft?.id === loan.id;
            Object.assign(loan, {
                name,
                originalBalance: balance,
                recipientId,
                paymentMode,
                regularAmount: Math.max(0, Number.isFinite(regularAmount) ? regularAmount : 0),
                startDate,
                nextDueDate: paymentMode === 'bookie-net' ? '' : nextDueDate
            });
            if (wasDraft) {
                indexedLoanLedger.loans.push(loan);
                pendingLoanDraft = null;
            }
            try {
                await storeIndexedLoanLedger(indexedLoanLedger);
                lastLoadStatus = `Saved ${name}.`;
            } catch (error) {
                indexedLoanLedger = previous;
                if (wasDraft) pendingLoanDraft = loan;
                alert(`Could not save the loan: ${String(error?.message || error)}`);
            }
            render();
        };

        const deleteLoanBtn = document.getElementById('tbp-delete-loan');
        if (deleteLoanBtn) deleteLoanBtn.onclick = async () => {
            const loan = selectedLoan();
            if (!loan || !confirm(`Delete ${loan.name} and its payment history?`)) return;
            if (pendingLoanDraft?.id === loan.id) {
                pendingLoanDraft = null;
                selectedLoanId = indexedLoanLedger.loans[0]?.id || '';
                saveData();
                render();
                return;
            }
            const previous = JSON.parse(JSON.stringify(indexedLoanLedger));
            indexedLoanLedger.loans = indexedLoanLedger.loans.filter(item => item.id !== loan.id);
            indexedLoanLedger.payments = indexedLoanLedger.payments.filter(payment => String(payment.loanId || LEGACY_LOAN_ID) !== String(loan.id));
            selectedLoanId = indexedLoanLedger.loans[0]?.id || '';
            saveData();
            try {
                await storeIndexedLoanLedger(indexedLoanLedger);
            } catch (error) {
                indexedLoanLedger = previous;
                alert(`Could not delete the loan: ${String(error?.message || error)}`);
            }
            render();
        };

        const footballScanBtn = document.getElementById('tbp-football-scan-btn');
        if (footballScanBtn) {
            footballScanBtn.onclick = () => {
                const result = scanLoadedFootballGames();
                if (result.error) {
                    alert(result.error);
                    return;
                }
                if (result.loading) {
                    updateGuidedFootballControls();
                    return;
                }

                footballScanBtn.textContent = `${result.matched} found`;
                const reviewSportLabel = getReviewSport() === 'hockey' ? 'Hockey Regular/OT' : '3-Way Football';
                footballScanBtn.title = result.scanned
                    ? `Scanned ${result.scanned} loaded ${reviewSportLabel} fixture${result.scanned === 1 ? '' : 's'}.`
                    : `No loaded ${reviewSportLabel} markets found. Manually expand games, then scan again.`;

                if (!result.scanned) alert(footballScanBtn.title);
            };
        }

        const footballGuideBtn = document.getElementById('tbp-football-guide-btn');
        if (footballGuideBtn) {
            footballGuideBtn.onclick = () => {
                const result = advanceGuidedFootballReview();
                if (result.error) {
                    alert(result.error);
                    return;
                }

                if (result.complete) {
                    updateGuidedFootballControls();
                    footballGuideBtn.title = `Reviewed ${result.total} games and found ${result.matched} qualifying straight-win odds. Press End to clear the review.`;
                    return;
                }

                if (result.started) render();
                else updateGuidedFootballControls();
            };
            updateGuidedFootballControls();
        }

        const footballEndGuideBtn = document.getElementById('tbp-football-end-guide-btn');
        if (footballEndGuideBtn) {
            footballEndGuideBtn.onclick = () => endGuidedFootballReview();
        }

        document.getElementById('tbp-full-rescan-btn').onclick = async () => {
            captureVisibleScanSettings();
            const rescanPageLimit = scanMode === 'date'
                ? MAX_API_PAGES_PER_SCAN
                : Math.min(maxPages, MAX_API_PAGES_PER_SCAN);
            const rescanScope = scanMode === 'date'
                ? `reach ${scanStartDate}`
                : `use up to ${rescanPageLimit} API pages`;
            if (!confirm(`Full rescan will ${rescanScope} (maximum ${rescanPageLimit} pages this run). Continue?`)) return;

            const btn = document.getElementById('tbp-full-rescan-btn');
            const refreshBtn = document.getElementById('tbp-refresh-btn');
            btn.innerText = 'Rescanning...';
            btn.disabled = true;
            refreshBtn.disabled = true;
            await fetchLogs(true);
            btn.disabled = false;
            refreshBtn.disabled = false;
            btn.innerText = 'Full Rescan';
            render();
        };

        document.querySelectorAll('[data-tbp-clear-cache]').forEach(button => {
            button.onclick = async event => {
                event.preventDefault();
                if (button.disabled) return;
                const id = button.dataset.tbpClearCache;
                const group = bookieCacheGroups()[id];
                if (!group || !confirm(`Clear ${group.label}? ${group.note}\n\nLoan/payment records, captured bets, API keys and rate limits are protected. The page will reload and unsaved Settings edits will be lost.`)) return;
                button.disabled = true;
                button.textContent = 'Clearing...';
                try {
                    await clearBookieCacheGroup(id);
                    location.reload();
                } catch (error) {
                    alert(`Could not completely clear this category: ${String(error?.message || error)}`);
                    button.disabled = false;
                    button.textContent = 'Clear and reload';
                }
            };
        });

        const saveSettingsBtn = document.getElementById('tbp-save-settings');
        if (saveSettingsBtn) {
            saveSettingsBtn.onclick = async () => {
                apiKey = document.getElementById('tbp-api-key').value.trim();
                scanMode = document.getElementById('tbp-scan-mode').value;
                scanStartDate = document.getElementById('tbp-scan-start-date').value || defaultScanStartDate();
                maxPages = Math.max(1, Math.min(
                    Number(document.getElementById('tbp-max-pages').value || 5),
                    MAX_API_PAGES_PER_SCAN
                ));
                showDebug = document.getElementById('tbp-show-debug').checked;
                footballScanEnabled = document.getElementById('tbp-football-scan-enabled').checked;
                footballOddsHistoryEnabled = document.getElementById('tbp-football-odds-history-enabled').checked;
                guidedFootballReviewEnabled = document.getElementById('tbp-guided-football-review-enabled').checked;
                footballScoreEnabled = document.getElementById('tbp-football-score-enabled').checked;
                footballScoreProvider = document.getElementById('tbp-football-score-provider').value;
                footballScoreApiKey = document.getElementById('tbp-football-score-api-key').value.trim();
                footballAutoScoreEnabled = document.getElementById('tbp-football-auto-score-enabled').checked;
                footballScoreDayStartHour = Math.max(0, Math.min(23, Math.floor(Number(document.getElementById('tbp-football-score-day-start-hour').value || 8))));
                batchFeatureEnabled = document.getElementById('tbp-batch-feature-enabled').checked;
                loanFeatureEnabled = document.getElementById('tbp-loan-feature-enabled').checked;
                openTabEnabled = document.getElementById('tbp-open-tab-enabled').checked;
                goalsFeatureEnabled = document.getElementById('tbp-goals-feature-enabled').checked;
                budgetFeatureEnabled = document.getElementById('tbp-budget-enabled').checked;
                budgetAutoRefresh = document.getElementById('tbp-budget-auto-refresh').checked;
                goalsApiKey = document.getElementById('tbp-goals-api-key').value.trim();
                goalsTargets = {
                    xanax: Math.max(0, Math.floor(Number(document.getElementById('tbp-goal-xanax').value || 0))),
                    refills: Math.max(0, Math.floor(Number(document.getElementById('tbp-goal-refills').value || 0))),
                    battleStats: Math.max(0, Math.floor(Number(document.getElementById('tbp-goal-battle-stats').value || 0))),
                    activityHours: Math.max(0, Number(document.getElementById('tbp-goal-activity-hours').value || 0)),
                    warHitPercent: Math.max(0, Math.min(100, Number(document.getElementById('tbp-goal-war-hit-percent').value || 0)))
                };
                chainAssistantEnabled = document.getElementById('tbp-chain-assistant-enabled').checked;
                trainingAssistantEnabled = document.getElementById('tbp-training-assistant-enabled').checked;
                saveData();
                syncChainAssistant();
                syncTrainingAssistant();
                scheduleFootballAutoScores();
                if (!footballScanEnabled) clearFootballHighlights();
                if (!footballOddsHistoryEnabled) {
                    pendingFootballOddsObserver?.disconnect();
                    pendingFootballOddsObserver = null;
                    if (pendingFootballOddsTimeout) clearTimeout(pendingFootballOddsTimeout);
                    pendingFootballOddsTimeout = null;
                    if (pendingFootballOddsSettleTimeout) clearTimeout(pendingFootballOddsSettleTimeout);
                    pendingFootballOddsSettleTimeout = null;
                    if (footballHistoryExpiryTimer) clearTimeout(footballHistoryExpiryTimer);
                    footballHistoryExpiryTimer = null;
                } else {
                    scheduleFootballHistoryExpiry(loadFootballOddsHistory());
                }
                if (!guidedFootballReviewEnabled) {
                    resetGuidedFootballSession();
                    clearFootballHighlights();
                }
                await hydrateFromCache();
            };
        }

        const batchSelect = document.getElementById('tbp-batch-select');
        if (batchSelect) {
            batchSelect.onchange = () => {
                selectedBatchId = batchSelect.value;
                saveData();
                render();
            };
        }

        const createBatchBtn = document.getElementById('tbp-create-batch');
        if (createBatchBtn) {
            createBatchBtn.onclick = () => {
                const name = document.getElementById('tbp-batch-name').value.trim() || 'New Batch';
                const endsWith = document.getElementById('tbp-batch-suffix').value.trim();
                const fromDate = document.getElementById('tbp-batch-from-date').value || defaultBatchStartDate();

                const batch = {
                    id: `batch_${Date.now()}`,
                    name,
                    endsWith,
                    fromDate,
                    createdAt: new Date().toISOString()
                };

                batches.push(batch);
                selectedBatchId = batch.id;
                saveData();
                render();
            };
        }

        const saveBatchBtn = document.getElementById('tbp-save-batch');
        if (saveBatchBtn) {
            saveBatchBtn.onclick = () => {
                const batch = batches.find(b => b.id === selectedBatchId);
                if (!batch) return;

                batch.name = document.getElementById('tbp-batch-name').value.trim() || batch.name;
                batch.endsWith = document.getElementById('tbp-batch-suffix').value.trim();
                batch.fromDate = document.getElementById('tbp-batch-from-date').value || defaultBatchStartDate();

                saveData();
                render();
            };
        }

        const deleteBatchBtn = document.getElementById('tbp-delete-batch');
        if (deleteBatchBtn) {
            deleteBatchBtn.onclick = () => {
                if (!selectedBatchId) return;
                if (!confirm('Delete this batch?')) return;

                batches = batches.filter(b => b.id !== selectedBatchId);
                selectedBatchId = batches[0]?.id || '';

                saveData();
                render();
            };
        }
    }
    
    // Also refresh panel when Torn/PDA refresh-style buttons are clicked.
document.addEventListener('click', event => {
    const target = event.target instanceof Element ? event.target : null;
    const toggle = target?.closest('.tbp-football-bookmark-toggle');
    if (!toggle) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    toggleFootballBookmark(toggle);
}, true);

document.addEventListener('click', async e => {
    const btn = e.target.closest('button, a, [role="button"], input[type="button"], input[type="submit"]');
    if (!btn) return;

    const txt = (btn.innerText || btn.value || btn.title || btn.getAttribute('aria-label') || '').toLowerCase();

    if (
        txt.includes('refresh') ||
        txt.includes('reload') ||
        btn.className?.toString().toLowerCase().includes('refresh') ||
        btn.id?.toLowerCase().includes('refresh')
    ) {
        // Ignore our own button because it already has its own handler
        if (btn.id === 'tbp-refresh-btn') return;

        captureVisibleScanSettings();

        setTimeout(async () => {
            if (!apiKey) return;
            lastLoadStatus = 'Refreshing after page button click...';
            render();
            await fetchLogs();
            render();
        }, 1500);
    }
}, true);

    document.addEventListener('click', event => {
        if (!getPendingManualCapture()) return;
        const target = event.target instanceof Element ? event.target : null;
        const link = findMyBetsLinkFromTarget(target);
        if (!link) return;

        const result = captureArmedBetFromMyBetsLink(link);
        if (result.captured) clearArmedMyBetsCaptureTimers();
        handleManualCaptureResult(result);
    }, true);

    document.addEventListener('click', event => {
        if (!guidedFootballSession.active || document.visibilityState !== 'visible' || !isReviewableBookiePage()) return;
        const target = event.target instanceof Element ? event.target : null;
        const button = target?.closest('button');
        const row = button?.closest('li.bets');
        const market = row?.closest('ul.bets-wrap');
        const item = row?.closest('li.c-pointer.active');
        if (!button || !row || !market || !item || button.disabled || button.classList.contains('disabled')) return;

        const marketName = String(market.querySelector('.market-name-cell .bold')?.textContent || '')
            .replace(/\s+/g, ' ')
            .trim();
        const isFootballMarket = /^3-Way Ordinary time$/i.test(marketName)
            || /^Asian Handicap 0(?:[.,]5) Ordinary time(?:\s+due to start.*)?$/i.test(marketName);
        const isHockeyMarket = getReviewSport() === 'hockey' && isHockeyReviewMarketName(marketName);
        if (!isFootballMarket && !isHockeyMarket) return;
        if (!row.querySelector('.bet-cell.result') || !row.querySelector('.bet-cell.odds.decimal')) return;
        const selection = String(row.querySelector('.bet-cell.result')?.textContent || '').replace(/\s+/g, ' ').trim();
        if (/^Asian Handicap 0(?:[.,]5) Ordinary time(?:\s+due to start.*)?$/i.test(marketName)
            && !/\(\s*-0(?:[.,]5)\s*\)\s*$/.test(selection)) return;
        const odds = parseDecimalMultiplier(row.querySelector('.bet-cell.odds.decimal')?.textContent);
        const captured = isHockeyMarket
            ? captureManualHockeyBet(item, row, market)
            : captureManualFootballBet(item, row, market);
        if (!captured) return;
        showFootballBetCaptureNotice(captured, selection, odds);
        if (activeTab === 'open') setTimeout(render, 0);
    }, true);

    document.addEventListener('click', event => {
        if ((!footballOddsHistoryEnabled && !footballScanEnabled && !guidedFootballSession.active) || document.visibilityState !== 'visible' || !isReviewableBookiePage()) return;
        const target = event.target instanceof Element ? event.target : null;
        const link = target?.closest('a[href*="#/football/"], a[href*="#/hockey/"]');
        const href = link?.getAttribute('href') || '';
        if (!/^#\/(?:football|hockey)\/\d+$/i.test(href)) return;
        watchManuallyOpenedFootballGame(href);
    }, true);

    function handleFootballReviewRouteChange() {
        if (!guidedFootballSession.active) return;
        if (!isReviewableBookiePage() || (guidedFootballSession.sport && guidedFootballSession.sport !== getReviewSport())) {
            endGuidedFootballReview({ leftFootball: true });
            return;
        }
        scheduleGuidedFootballHighlightRestore();
    }

    window.addEventListener('hashchange', handleFootballReviewRouteChange);
    window.addEventListener('hashchange', scheduleFootballBookmarkRestore);
    window.addEventListener('hashchange', captureArmedBetFromCurrentMyBetsRoute);
    window.addEventListener('hashchange', scheduleMyBetsSnapshotCapture);
    window.addEventListener('popstate', handleFootballReviewRouteChange);
    window.addEventListener('popstate', scheduleFootballBookmarkRestore);
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') scheduleFootballBookmarkRestore();
        if (!guidedFootballSession.active) return;
        if (document.visibilityState !== 'visible') {
            stopGuidedFootballHighlightKeeper();
            return;
        }
        if (isReviewableBookiePage()) startGuidedFootballHighlightKeeper();
    });

    let visibleFootballResultCaptureTimer = null;
    let visibleFootballResultObserver = null;

    function scheduleVisibleFootballResultCapture() {
        if (visibleFootballResultCaptureTimer) return;
        visibleFootballResultCaptureTimer = setTimeout(() => {
            visibleFootballResultCaptureTimer = null;
            if (document.visibilityState !== 'visible') return;
            scheduleFootballBookmarkRestore();
            if (/^#\/your-bets(?:\/|$)/i.test(location.hash)) {
                captureVisibleMyBetsSnapshot();
            }
            const result = captureVisibleFootballResultNames();
            if (result.captured && activeTab === 'batch' && !batchFeatureEnabled) render();
        }, 350);
    }

    function startVisibleFootballResultCapture() {
        if (visibleFootballResultObserver || !document.body) return;
        visibleFootballResultObserver = new MutationObserver(scheduleVisibleFootballResultCapture);
        visibleFootballResultObserver.observe(document.body, { childList: true, subtree: true, characterData: true });
        scheduleVisibleFootballResultCapture();
    }

    // Chain Assistant is intentionally isolated from Bookie data and scans. Torn's
    // API supplies the totals; the current Chain Report DOM is used only to highlight
    // the user's row. This avoids guessing unlabeled table columns.
    const CHAIN_SETTINGS_KEY = 'tbp_chain_assistant_settings';
    const CHAIN_MINIMIZED_KEY = 'tbp_chain_assistant_minimized';
    const CHAIN_TAB_KEY = 'tbp_chain_assistant_tab';
    const CHAIN_REPORT_CACHE_KEY = 'tbp_chain_assistant_report_cache';
    const CHAIN_REPORT_CACHE_MS = 2 * 60 * 1000;
    const chainContainer = document.createElement('div');
    chainContainer.id = 'tca-container';

    function loadChainSettings() {
        try {
            const saved = JSON.parse(localStorage.getItem(CHAIN_SETTINGS_KEY) || '{}');
            return {
                requiredHits: Math.max(0, Number(saved.requiredHits || 0)),
                requiredScore: Math.max(0, Number(saved.requiredScore || 0)),
                goalRule: saved.goalRule === 'either' ? 'either' : 'both',
                playerId: String(saved.playerId || '').replace(/\D/g, ''),
                playerName: String(saved.playerName || '').trim(),
                apiKey: String(saved.apiKey || '').trim()
            };
        } catch {
            return { requiredHits: 0, requiredScore: 0, goalRule: 'both', playerId: '', playerName: '', apiKey: '' };
        }
    }

    let chainSettings = loadChainSettings();
    let chainMinimized = JSON.parse(localStorage.getItem(CHAIN_MINIMIZED_KEY) ?? 'true');
    let chainActiveTab = localStorage.getItem(CHAIN_TAB_KEY) === 'settings' ? 'settings' : 'status';
    let chainReportStats = { found: false, loading: false, hits: 0, score: 0, name: '', chainId: '', fetchedAt: 0, error: 'Waiting for the Chain API.' };
    let chainObserver = null;
    let chainScanTimer = null;
    let chainIdentityAttempted = false;
    let chainIdentityPromise = null;
    let chainApiPromise = null;
    let chainApiRequestsThisPage = 0;
    let chainRowHighlighted = false;
    let chainLastUrl = location.href;

    function saveChainSettings() {
        localStorage.setItem(CHAIN_SETTINGS_KEY, JSON.stringify(chainSettings));
        localStorage.setItem(CHAIN_MINIMIZED_KEY, JSON.stringify(chainMinimized));
        localStorage.setItem(CHAIN_TAB_KEY, chainActiveTab);
    }

    function isChainReportPage() {
        const params = new URLSearchParams(location.search);
        return /\/war\.php$/i.test(location.pathname) && params.get('step') === 'chainreport' && Boolean(params.get('chainID'));
    }

    function ensureChainContainerMounted() {
        if (document.body && !chainContainer.isConnected) document.body.appendChild(chainContainer);
    }

    function clearChainHighlight() {
        document.querySelectorAll('.tca-self-row').forEach(row => row.classList.remove('tca-self-row'));
        document.querySelectorAll('.tca-self-cell').forEach(cell => cell.classList.remove('tca-self-cell'));
        document.querySelectorAll('.tca-self-link').forEach(link => link.classList.remove('tca-self-link'));
        chainRowHighlighted = false;
    }

    function normalizedChainLabel(value) {
        return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    }

    const CHAIN_PROFILE_SELECTOR = [
        'a[href*="profiles.php"]',
        'a[href*="XID="]',
        'a[href*="xid="]',
        '[data-user-id]',
        '[data-userid]',
        '[data-player-id]',
        '[data-playerid]'
    ].join(',');

    function chainElementPlayerId(element) {
        if (!(element instanceof Element)) return '';
        const attributes = [
            element.getAttribute('data-user-id'),
            element.getAttribute('data-userid'),
            element.getAttribute('data-player-id'),
            element.getAttribute('data-playerid')
        ];
        const href = element.getAttribute('href') || '';
        try { attributes.push(decodeURIComponent(href)); } catch { attributes.push(href); }
        for (const value of attributes) {
            const plain = String(value || '').trim();
            if (/^\d+$/.test(plain)) return plain;
            const match = plain.match(/(?:XID|userID|user2ID|playerID)=([0-9]+)/i);
            if (match) return match[1];
        }
        return '';
    }

    function chainElementLabel(element) {
        if (!(element instanceof Element)) return '';
        const image = element.matches('img') ? element : element.querySelector('img');
        return normalizedChainLabel([
            element.textContent,
            element.getAttribute('aria-label'),
            element.getAttribute('title'),
            image?.getAttribute('alt'),
            image?.getAttribute('title')
        ].filter(Boolean).join(' '));
    }

    function findChainProfileLink() {
        const candidates = Array.from(document.querySelectorAll(CHAIN_PROFILE_SELECTOR))
            .filter(element => !element.closest('#tbp-container, #tca-container'));
        if (chainSettings.playerId) {
            const exact = candidates.find(element => chainElementPlayerId(element) === chainSettings.playerId);
            if (exact) return exact;
        }

        const targetName = normalizedChainLabel(chainSettings.playerName || chainReportStats.name);
        if (!targetName) return null;
        const namedCandidate = candidates.find(element => {
            const label = chainElementLabel(element);
            return label === targetName || label.startsWith(`${targetName} `) || label.endsWith(` ${targetName}`);
        });
        if (namedCandidate) return namedCandidate;

        return Array.from(document.querySelectorAll('a, [title], [aria-label], img[alt]'))
            .filter(element => !element.closest('#tbp-container, #tca-container'))
            .find(element => chainElementLabel(element) === targetName) || null;
    }

    function findChainReportRow(profileLink) {
        if (!profileLink) return null;
        const tableRow = profileLink.closest('tr');
        if (tableRow) return tableRow;
        const candidates = [];
        let node = profileLink;
        for (let depth = 0; node && node !== document.body && depth < 12; depth += 1, node = node.parentElement) {
            const profileCount = node.matches(CHAIN_PROFILE_SELECTOR) ? 1 : node.querySelectorAll(CHAIN_PROFILE_SELECTOR).length;
            const text = String(node.textContent || '').replace(/\s+/g, ' ').trim();
            if (profileCount > 2 || text.length > 2000) continue;
            const className = String(node.className || '').toLowerCase();
            const siblingRows = node.parentElement
                ? Array.from(node.parentElement.children).filter(sibling => sibling.querySelector?.(CHAIN_PROFILE_SELECTOR)).length
                : 0;
            let score = 0;
            if (node.tagName === 'TR') score += 100;
            if (node.getAttribute('role') === 'row') score += 90;
            if (node.tagName === 'LI') score += 65;
            if (/(?:^|[-_ ])(?:row|member|user|participant|report)(?:$|[-_ ])/i.test(className)) score += 45;
            if (node.children.length >= 5) score += 35;
            else if (node.children.length >= 3) score += 20;
            if (profileCount === 1) score += 25;
            if (siblingRows >= 2) score += Math.min(100, 45 + siblingRows * 5);
            score -= depth * 2;
            candidates.push({ node, score });
        }
        candidates.sort((a, b) => b.score - a.score);
        return candidates[0]?.node || profileLink.closest('tr, li') || profileLink.parentElement;
    }

    function chainGoalState() {
        const hasHitsGoal = chainSettings.requiredHits > 0;
        const hasScoreGoal = chainSettings.requiredScore > 0;
        if (!hasHitsGoal && !hasScoreGoal) return { state: 'gray', met: false, configured: false };
        if (!chainReportStats.found) return { state: 'gray', met: false, configured: true };

        const results = [];
        if (hasHitsGoal) results.push(chainReportStats.hits >= chainSettings.requiredHits);
        if (hasScoreGoal) results.push(chainReportStats.score >= chainSettings.requiredScore);
        const met = chainSettings.goalRule === 'either' && results.length > 1
            ? results.some(Boolean)
            : results.every(Boolean);
        return { state: met ? 'green' : 'red', met, configured: true };
    }

    function scanChainReport() {
        if (!chainAssistantEnabled || document.visibilityState !== 'visible') return;
        const wasHighlighted = chainRowHighlighted;
        clearChainHighlight();
        if (!isChainReportPage()) {
            if (wasHighlighted && !chainMinimized) renderChainAssistant();
            return;
        }
        const profileLink = findChainProfileLink();
        const row = findChainReportRow(profileLink);
        if (!profileLink || !row) {
            if (wasHighlighted && !chainMinimized) renderChainAssistant();
            return;
        }
        profileLink.classList.add('tca-self-link');
        row.classList.add('tca-self-row');
        Array.from(row.children).forEach(cell => cell.classList.add('tca-self-cell'));
        row.querySelectorAll('td, [role="cell"], [class*="cell"]').forEach(cell => cell.classList.add('tca-self-cell'));
        chainRowHighlighted = true;
        if (!wasHighlighted && !chainMinimized) renderChainAssistant();
    }

    function scheduleChainReportScan() {
        if (chainScanTimer) clearTimeout(chainScanTimer);
        chainScanTimer = setTimeout(() => {
            chainScanTimer = null;
            scanChainReport();
        }, 300);
    }

    function chainApiKey() {
        return chainSettings.apiKey || apiKey;
    }

    function currentChainId() {
        if (!isChainReportPage()) return '';
        return String(new URLSearchParams(location.search).get('chainID') || '').replace(/\D/g, '');
    }

    function chainApiError(data, fallback) {
        const error = data?.error;
        if (!error) return fallback;
        if (typeof error === 'string') return error;
        return String(error.error || error.message || fallback);
    }

    async function requestTornV2(path, key) {
        await acquireTornApiRequestSlot();
        chainApiRequestsThisPage += 1;
        return new Promise((resolve, reject) => {
            GM_xmlhttpRequest({
                method: 'GET',
                url: `https://api.torn.com/v2/${path}${path.includes('?') ? '&' : '?'}comment=BookieChain`,
                headers: { Authorization: `ApiKey ${key}` },
                timeout: 15000,
                onload: response => {
                    let data;
                    try {
                        data = JSON.parse(response.responseText || '{}');
                    } catch {
                        reject(new Error('Torn returned an unreadable API response.'));
                        return;
                    }
                    if (response.status < 200 || response.status >= 300 || data.error) {
                        reject(new Error(chainApiError(data, `Torn API request failed (${response.status || 'unknown status'}).`)));
                        return;
                    }
                    resolve(data);
                },
                onerror: () => reject(new Error('Could not reach the Torn API.')),
                ontimeout: () => reject(new Error('The Torn API request timed out.'))
            });
        });
    }

    function readChainCache() {
        try {
            const cached = JSON.parse(localStorage.getItem(CHAIN_REPORT_CACHE_KEY) || 'null');
            if (!cached || String(cached.playerId || '') !== chainSettings.playerId) return null;
            const requestedChainId = currentChainId();
            if (requestedChainId && String(cached.chainId || '') !== requestedChainId) return null;
            return cached;
        } catch {
            return null;
        }
    }

    function applyChainCache(cached) {
        if (!cached) return false;
        chainReportStats = {
            found: true,
            loading: false,
            hits: Number(cached.hits || 0),
            score: Number(cached.score || 0),
            name: String(cached.name || chainSettings.playerName || ''),
            chainId: String(cached.chainId || ''),
            fetchedAt: Number(cached.fetchedAt || 0),
            error: '',
            warning: ''
        };
        return true;
    }

    async function ensureChainIdentity(force = false) {
        if (chainSettings.playerId) return true;
        if (chainIdentityPromise) return chainIdentityPromise;
        if (chainIdentityAttempted && !force) return false;
        const key = chainApiKey();
        if (!key) return false;

        chainIdentityAttempted = true;
        chainIdentityPromise = requestTornV2('user/basic', key)
            .then(data => {
                const profile = data?.profile;
                if (!profile?.id) throw new Error('Torn did not return your player identity.');
                chainSettings.playerId = String(profile.id);
                chainSettings.playerName = String(profile.name || '').trim();
                saveChainSettings();
                scheduleChainReportScan();
                return true;
            })
            .catch(error => {
                chainReportStats = {
                    ...chainReportStats,
                    loading: false,
                    error: `Identity lookup failed: ${String(error?.message || error)}`
                };
                return false;
            })
            .finally(() => {
                chainIdentityPromise = null;
            });
        return chainIdentityPromise;
    }

    async function fetchChainReport(force = false) {
        if (!chainAssistantEnabled || chainApiPromise) return chainApiPromise;
        const key = chainApiKey();
        if (!key) {
            chainReportStats = { ...chainReportStats, loading: false, error: 'Add a Chain API key in Chain Settings, or configure a compatible Torn key in Bookie Settings.' };
            renderChainAssistant();
            return null;
        }

        chainApiPromise = (async () => {
            const identified = await ensureChainIdentity(force);
            if (!identified || !chainSettings.playerId) {
                if (!chainReportStats.error) chainReportStats.error = 'Your Torn ID could not be identified. Enter it in Chain Settings.';
                renderChainAssistant();
                return;
            }

            const cached = readChainCache();
            if (cached) {
                applyChainCache(cached);
                if (!force && Date.now() - Number(cached.fetchedAt || 0) < CHAIN_REPORT_CACHE_MS) {
                    scanChainReport();
                    renderChainAssistant();
                    return;
                }
            }

            chainReportStats = { ...chainReportStats, loading: true, error: '' };
            renderChainAssistant();
            const requestedChainId = currentChainId();
            const path = requestedChainId
                ? `faction/${requestedChainId}/chainreport`
                : 'faction/chainreport';

            try {
                const data = await requestTornV2(path, key);
                const report = data?.chainreport;
                if (!report || !Array.isArray(report.attackers)) throw new Error('Torn returned no usable chain report.');
                const playerId = Number(chainSettings.playerId);
                const attacker = report.attackers.find(item => Number(item?.id) === playerId);
                const listedAsNonAttacker = Array.isArray(report.non_attackers)
                    && report.non_attackers.some(id => Number(id) === playerId);
                if (!attacker && !listedAsNonAttacker) throw new Error('Your player ID was not present in this chain report.');

                const next = {
                    found: true,
                    loading: false,
                    hits: Number(attacker?.attacks?.total || 0),
                    score: Number(attacker?.respect?.total || 0),
                    name: chainSettings.playerName,
                    chainId: String(report.id || requestedChainId || ''),
                    fetchedAt: Date.now(),
                    error: '',
                    warning: ''
                };
                chainReportStats = next;
                localStorage.setItem(CHAIN_REPORT_CACHE_KEY, JSON.stringify({
                    playerId: chainSettings.playerId,
                    chainId: next.chainId,
                    hits: next.hits,
                    score: next.score,
                    name: next.name,
                    fetchedAt: next.fetchedAt
                }));
                scanChainReport();
            } catch (error) {
                const message = String(error?.message || error);
                chainReportStats = chainReportStats.found
                    ? { ...chainReportStats, loading: false, warning: `Refresh failed: ${message}` }
                    : { ...chainReportStats, loading: false, error: `Chain API failed: ${message}` };
            }
            renderChainAssistant();
        })().finally(() => {
            chainApiPromise = null;
        });
        return chainApiPromise;
    }

    function chainGoalRow(label, current, target) {
        if (!(target > 0)) return `<div class="tbp-row"><span>${label}</span><span>${num(current)} · no goal</span></div>`;
        const remaining = Math.max(0, target - current);
        return `
            <div class="tbp-row"><span>${label}</span><span>${num(current)} / ${num(target)}</span></div>
            <div class="tbp-row"><span>${label} remaining</span><span class="${remaining ? 'tbp-loss' : 'tbp-win'}">${remaining ? num(remaining) : 'Met'}</span></div>
        `;
    }

    function renderChainStatus() {
        const goal = chainGoalState();
        const ruleText = chainSettings.requiredHits > 0 && chainSettings.requiredScore > 0
            ? (chainSettings.goalRule === 'either' ? 'Meet either goal' : 'Meet both goals')
            : 'Meet the configured goal';
        const updatedText = chainReportStats.fetchedAt
            ? new Date(chainReportStats.fetchedAt).toLocaleString()
            : 'Not loaded';
        return `
            <div class="tbp-card" style="border-left:6px solid ${goal.state === 'green' ? '#28a745' : goal.state === 'red' ? '#d9534f' : '#777'};">
                <div style="font-weight:bold; font-size:14px; margin-bottom:4px;">${goal.configured ? (chainReportStats.found ? (goal.met ? 'Quota met' : 'Quota still due') : 'Report data unavailable') : 'No quota configured'}</div>
                <div class="tbp-muted">${escapeHtml(chainReportStats.name || chainSettings.playerName || `Torn ID ${chainSettings.playerId || 'not set'}`)}</div>
            </div>
            ${chainReportStats.found ? `
                <div class="tbp-card">
                    ${chainGoalRow('Hits', chainReportStats.hits, chainSettings.requiredHits)}
                    ${chainGoalRow('Score (respect)', chainReportStats.score, chainSettings.requiredScore)}
                    <div class="tbp-muted" style="margin-top:8px;">${ruleText}</div>
                </div>
            ` : `<div class="tbp-card"><div class="tbp-muted">${escapeHtml(chainReportStats.error)}</div></div>`}
            ${chainReportStats.warning ? `<div class="tbp-card" style="border-left:5px solid #d4ad00;"><div class="tbp-muted">${escapeHtml(chainReportStats.warning)}</div></div>` : ''}
            <button class="tbp-btn tbp-btn-primary" id="tca-refresh" style="width:100%;" ${chainReportStats.loading ? 'disabled' : ''}>${chainReportStats.loading ? 'Checking Torn API…' : 'Refresh Chain API'}</button>
            <div class="tbp-muted" style="margin-top:8px;">
                Chain ${escapeHtml(chainReportStats.chainId || 'latest')} · updated ${escapeHtml(updatedText)} · ${chainApiRequestsThisPage} API request${chainApiRequestsThisPage === 1 ? '' : 's'} this page.<br>
                ${isChainReportPage()
                    ? (chainRowHighlighted ? 'Your row is highlighted in this report.' : 'Your row has not been located in the loaded report yet.')
                    : 'Open a Chain Report to highlight your row.'}
            </div>
        `;
    }

    function renderChainSettings() {
        return `
            <label class="tbp-muted">HITS REQUIRED</label>
            <input type="number" min="0" step="1" id="tca-required-hits" class="tbp-input" value="${chainSettings.requiredHits}">
            <label class="tbp-muted">SCORE REQUIRED</label>
            <input type="number" min="0" step="0.01" id="tca-required-score" class="tbp-input" value="${chainSettings.requiredScore}">
            <label class="tbp-muted">WHEN BOTH GOALS ARE SET</label>
            <select id="tca-goal-rule" class="tbp-select">
                <option value="both" ${chainSettings.goalRule === 'both' ? 'selected' : ''}>Both must be met</option>
                <option value="either" ${chainSettings.goalRule === 'either' ? 'selected' : ''}>Either may be met</option>
            </select>
            <label class="tbp-muted">YOUR TORN ID</label>
            <input type="text" inputmode="numeric" id="tca-player-id" class="tbp-input" value="${escapeHtml(chainSettings.playerId)}" placeholder="Auto-detected from your Torn API key">
            <label class="tbp-muted">CHAIN API KEY</label>
            <input type="password" id="tca-api-key" class="tbp-input" value="${escapeHtml(chainSettings.apiKey)}" placeholder="Leave blank to try the Bookie Torn key">
            <div class="tbp-muted" style="margin-bottom:10px;">The chain endpoint requires a Public key with Faction → chainreport permission. The key and returned totals stay only in this browser/PDA and are not shared. Your Bookie key is tried when this is blank, but a Bookie-only custom key may not have that permission. Totals are cached for two minutes and refresh only on load/navigation or when you press Refresh; there is no timer polling.</div>
            <button class="tbp-btn tbp-btn-success" id="tca-save-settings" style="width:100%;">Save Chain Settings</button>
        `;
    }

    function attachChainEvents() {
        document.querySelectorAll('.tca-tab').forEach(tab => {
            tab.onclick = () => {
                chainActiveTab = tab.dataset.tcaTab;
                saveChainSettings();
                renderChainAssistant();
            };
        });

        const hideButton = document.getElementById('tca-hide');
        if (hideButton) hideButton.onclick = event => {
            event.stopPropagation();
            chainMinimized = true;
            saveChainSettings();
            renderChainAssistant();
        };

        const refreshButton = document.getElementById('tca-refresh');
        if (refreshButton) refreshButton.onclick = () => fetchChainReport(true);

        const saveButton = document.getElementById('tca-save-settings');
        if (saveButton) saveButton.onclick = () => {
            const hits = Number(document.getElementById('tca-required-hits')?.value || 0);
            const score = Number(document.getElementById('tca-required-score')?.value || 0);
            if (!Number.isFinite(hits) || hits < 0 || !Number.isFinite(score) || score < 0) {
                alert('Hits and score goals must be 0 or greater. Use 0 to disable a goal.');
                return;
            }
            const priorId = chainSettings.playerId;
            const priorApiKey = chainSettings.apiKey;
            chainSettings.requiredHits = Math.floor(hits);
            chainSettings.requiredScore = score;
            chainSettings.goalRule = document.getElementById('tca-goal-rule')?.value === 'either' ? 'either' : 'both';
            chainSettings.playerId = String(document.getElementById('tca-player-id')?.value || '').replace(/\D/g, '');
            chainSettings.apiKey = String(document.getElementById('tca-api-key')?.value || '').trim();
            if (chainSettings.playerId !== priorId) chainSettings.playerName = '';
            if (chainSettings.playerId !== priorId || chainSettings.apiKey !== priorApiKey) {
                localStorage.removeItem(CHAIN_REPORT_CACHE_KEY);
                chainReportStats = { found: false, loading: false, hits: 0, score: 0, name: '', chainId: '', fetchedAt: 0, error: 'Waiting for the Chain API.' };
            }
            saveChainSettings();
            chainIdentityAttempted = false;
            renderChainAssistant();
            fetchChainReport(true);
        };
    }

    function renderChainAssistant() {
        if (!chainAssistantEnabled) {
            clearChainHighlight();
            chainContainer.remove();
            return;
        }
        ensureChainContainerMounted();
        const goal = chainGoalState();
        if (chainMinimized) {
            chainContainer.className = `tca-minimized tca-${goal.state}`;
            chainContainer.textContent = 'C';
            chainContainer.title = !goal.configured
                ? 'Chain Assistant: no goals configured'
                : chainReportStats.found
                    ? `Chain Assistant: ${goal.met ? 'goal met' : 'goal not met'}`
                    : 'Chain Assistant: report data unavailable';
            chainContainer.onclick = () => {
                minimizeTrainingAssistant();
                chainMinimized = false;
                if (!isMinimized) {
                    isMinimized = true;
                    saveData();
                    render();
                }
                saveChainSettings();
                renderChainAssistant();
            };
            return;
        }

        chainContainer.onclick = null;
        chainContainer.className = '';
        chainContainer.innerHTML = `
            <div class="tca-header">
                <div style="display:flex; align-items:center; gap:7px;"><strong>Chain Assistant</strong><span class="tbp-muted" style="font-size:9px;">v${SCRIPT_VERSION}</span></div>
                <button class="tbp-btn" id="tca-hide" style="background:transparent; color:#888;">_</button>
            </div>
            <div class="tca-tabs">
                <div class="tca-tab ${chainActiveTab === 'status' ? 'active' : ''}" data-tca-tab="status">Status</div>
                <div class="tca-tab ${chainActiveTab === 'settings' ? 'active' : ''}" data-tca-tab="settings">Settings</div>
            </div>
            <div class="tca-content">${chainActiveTab === 'settings' ? renderChainSettings() : renderChainStatus()}</div>
        `;
        attachChainEvents();
    }

    function startChainObserver() {
        if (chainObserver || !document.body) return;
        chainObserver = new MutationObserver(mutations => {
            if (!chainAssistantEnabled || !isChainReportPage()) return;
            const pageChanged = mutations.some(mutation => {
                const target = mutation.target instanceof Element ? mutation.target : mutation.target.parentElement;
                return target && !target.closest('#tbp-container, #tca-container');
            });
            if (pageChanged) scheduleChainReportScan();
        });
        chainObserver.observe(document.body, { childList: true, subtree: true, characterData: true });
    }

    function syncChainAssistant() {
        if (!chainAssistantEnabled) {
            clearChainHighlight();
            chainContainer.remove();
            return;
        }
        ensureChainContainerMounted();
        startChainObserver();
        if (isChainReportPage()) scheduleChainReportScan();
        else clearChainHighlight();
        renderChainAssistant();
        fetchChainReport(false);
    }

    function minimizeChainAssistant() {
        if (!chainContainer.isConnected || chainMinimized) return;
        chainMinimized = true;
        saveChainSettings();
        renderChainAssistant();
    }

    const TRAINING_SETTINGS_KEY = 'tbp_training_assistant_settings';
    const TRAINING_MINIMIZED_KEY = 'tbp_training_assistant_minimized';
    const TRAINING_TAB_KEY = 'tbp_training_assistant_tab';
    const TRAINING_CACHE_KEY = 'tbp_training_assistant_cache';
    const TRAINING_USER_CACHE_MS = 30 * 60 * 1000;
    const TRAINING_GYM_CATALOG_CACHE_MS = 7 * 24 * 60 * 60 * 1000;
    const TRAINING_STATS = ['strength', 'speed', 'defense', 'dexterity'];

    const trainingContainer = document.createElement('div');
    trainingContainer.id = 'tta-container';

    function loadTrainingSettings() {
        try {
            const saved = JSON.parse(localStorage.getItem(TRAINING_SETTINGS_KEY) || '{}');
            return { apiKey: String(saved.apiKey || '').trim() };
        } catch {
            return { apiKey: '' };
        }
    }

    function emptyTrainingData() {
        return {
            dataVersion: 5,
            bonuses: { strength: 0, speed: 0, defense: 0, dexterity: 0 },
            bonusSources: { strength: [], speed: [], defense: [], dexterity: [] },
            totalPerkCount: 0,
            factionPerkCount: 0,
            gymFactionPerkCount: 0,
            steadfastMatchCount: 0,
            unmatchedGymPerks: [],
            activeGym: null,
            gyms: [],
            accessibleGymIds: [],
            fetchedAt: 0,
            gymsFetchedAt: 0
        };
    }

    function loadTrainingCache() {
        try {
            const saved = JSON.parse(localStorage.getItem(TRAINING_CACHE_KEY) || 'null');
            if (!saved || typeof saved !== 'object') return emptyTrainingData();
            const loaded = {
                ...emptyTrainingData(),
                ...saved,
                bonuses: { ...emptyTrainingData().bonuses, ...(saved.bonuses || {}) },
                bonusSources: { ...emptyTrainingData().bonusSources, ...(saved.bonusSources || {}) },
                gyms: Array.isArray(saved.gyms) ? saved.gyms : [],
                accessibleGymIds: Array.isArray(saved.accessibleGymIds) ? saved.accessibleGymIds.map(Number).filter(Number.isFinite) : []
            };
            if (Number(saved.dataVersion || 0) < 5) {
                loaded.fetchedAt = 0;
                loaded.accessibleGymIds = [];
            }
            return loaded;
        } catch {
            return emptyTrainingData();
        }
    }

    let trainingSettings = loadTrainingSettings();
    let trainingData = loadTrainingCache();
    let trainingMinimized = JSON.parse(localStorage.getItem(TRAINING_MINIMIZED_KEY) ?? 'true');
    let trainingActiveTab = localStorage.getItem(TRAINING_TAB_KEY) === 'settings' ? 'settings' : 'status';
    let trainingLoading = false;
    let trainingError = '';
    let trainingWarning = '';
    let trainingApiPromise = null;
    let trainingApiRequestsThisPage = 0;
    let trainingObserver = null;
    let trainingCaptureTimer = null;

    function saveTrainingSettings() {
        localStorage.setItem(TRAINING_SETTINGS_KEY, JSON.stringify(trainingSettings));
        localStorage.setItem(TRAINING_MINIMIZED_KEY, JSON.stringify(trainingMinimized));
        localStorage.setItem(TRAINING_TAB_KEY, trainingActiveTab);
    }

    function saveTrainingCache() {
        localStorage.setItem(TRAINING_CACHE_KEY, JSON.stringify(trainingData));
    }

    function trainingApiKey() {
        return trainingSettings.apiKey || apiKey;
    }

    function ensureTrainingContainerMounted() {
        if (!document.body) return;
        if (!trainingContainer.isConnected) document.body.appendChild(trainingContainer);
        trainingContainer.style.top = chainAssistantEnabled ? '108px' : '64px';
    }

    function isGymPage() {
        const params = new URLSearchParams(location.search);
        return /\/gym\.php$/i.test(location.pathname)
            || params.get('sid') === 'gym'
            || /(?:^|[\/#])gym(?:[\/#]|$)/i.test(location.hash);
    }

    function normalizedTrainingText(value) {
        return String(value || '').toLowerCase().replace(/[^a-z0-9.]+/g, ' ').replace(/\s+/g, ' ').trim();
    }

    function trainingElementIsLocked(element) {
        let node = element;
        for (let depth = 0; node && node !== document.body && depth < 6; depth += 1, node = node.parentElement) {
            if (node.matches?.('[disabled], [aria-disabled="true"]')) return true;
            const className = String(node.className || '').toLowerCase();
            if (/(?:^|\s)locked(?:purchased)?(?:___|\s|$)/i.test(className)) return true;
        }
        return false;
    }

    function gymPageSearchText() {
        if (!document.body) return '';
        const pieces = [];
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        let textNode;
        while ((textNode = walker.nextNode())) {
            const parent = textNode.parentElement;
            if (!parent || parent.closest('#tbp-container, #tca-container, #tta-container, script, style, noscript')) continue;
            if (trainingElementIsLocked(parent)) continue;
            const value = normalizedTrainingText(textNode.nodeValue);
            if (value) pieces.push(value);
        }
        document.querySelectorAll('[title], [aria-label], img[alt]').forEach(element => {
            if (element.closest('#tbp-container, #tca-container, #tta-container') || trainingElementIsLocked(element)) return;
            const value = normalizedTrainingText([
                element.getAttribute('title'),
                element.getAttribute('aria-label'),
                element.getAttribute('alt')
            ].filter(Boolean).join(' '));
            if (value) pieces.push(value);
        });
        return ` ${pieces.join(' ')} `;
    }

    function captureAccessibleGymsFromPage() {
        if (!trainingAssistantEnabled || document.visibilityState !== 'visible' || !isGymPage() || !trainingData.gyms.length) return false;
        const pageText = gymPageSearchText();
        const buttonGymIds = [];
        document.querySelectorAll('[class*="gymButton"]').forEach(button => {
            const buttonClass = String(button.className || '');
            if (/(?:^|\s)(?:locked(?:purchased)?|inProgress)(?:___|\s|$)/i.test(buttonClass)) return;
            if (button.matches('[disabled], [aria-disabled="true"]') || button.querySelector('[disabled], [aria-disabled="true"], [class*="locked___"], [class*="lockedPurchased___"]')) return;
            const icon = button.querySelector('[class*="gymIcon"], [class*="gym-"]');
            const match = String(icon?.className || '').match(/(?:^|\s)gym-(\d+)(?:___|\s|$)/);
            if (match) buttonGymIds.push(Number(match[1]));
        });

        const accessible = new Set();
        if (buttonGymIds.length) buttonGymIds.forEach(id => accessible.add(id));
        else {
            const activeId = Number(trainingData.activeGym?.id || 0);
            trainingData.gyms.forEach(gym => {
                const id = Number(gym?.id);
                if (id > 0 && id <= Math.min(activeId, 24)) accessible.add(id);
            });
        }
        if (trainingData.activeGym?.id) accessible.add(Number(trainingData.activeGym.id));
        if (!buttonGymIds.length) {
            trainingData.gyms.forEach(gym => {
                const name = normalizedTrainingText(gym?.name);
                if (name && pageText.includes(` ${name} `)) accessible.add(Number(gym.id));
            });
        }
        const next = Array.from(accessible).filter(Number.isFinite).sort((a, b) => a - b);
        if (JSON.stringify(next) === JSON.stringify(trainingData.accessibleGymIds)) return false;
        trainingData.accessibleGymIds = next;
        saveTrainingCache();
        renderTrainingAssistant();
        return true;
    }

    function scheduleTrainingGymCapture() {
        if (trainingCaptureTimer) clearTimeout(trainingCaptureTimer);
        trainingCaptureTimer = setTimeout(() => {
            trainingCaptureTimer = null;
            captureAccessibleGymsFromPage();
        }, 400);
    }

    function startTrainingObserver() {
        if (trainingObserver || !document.body) return;
        trainingObserver = new MutationObserver(mutations => {
            if (!trainingAssistantEnabled || !isGymPage()) return;
            const pageChanged = mutations.some(mutation => {
                const target = mutation.target instanceof Element ? mutation.target : mutation.target.parentElement;
                return target && !target.closest('#tbp-container, #tca-container, #tta-container');
            });
            if (pageChanged) scheduleTrainingGymCapture();
        });
        trainingObserver.observe(document.body, { childList: true, subtree: true, characterData: true });
    }

    function readableTrainingPerk(perk) {
        const raw = typeof perk === 'string'
            ? perk
            : String(perk?.ability || perk?.description || perk?.name || '');
        const decoder = document.createElement('textarea');
        decoder.innerHTML = raw.replace(/<[^>]*>/g, ' ');
        return String(decoder.value || decoder.textContent || raw)
            .replace(/[−–—]/g, '-')
            .replace(/\s+/g, ' ')
            .trim();
    }

    function extractTrainingBonuses(perksByCategory) {
        const factors = Object.fromEntries(TRAINING_STATS.map(stat => [stat, 1]));
        const sourceFactors = Object.fromEntries(TRAINING_STATS.map(stat => [stat, {}]));
        let matched = 0;
        let gymRelated = 0;
        const unmatchedGymPerks = [];
        let totalPerkCount = 0;
        let factionPerkCount = 0;
        const categoryLabels = {
            faction: 'Faction', job: 'Job', property: 'Property', education: 'Education',
            enhancer: 'Enhancer', book: 'Book', stock: 'Stock', merit: 'Merit'
        };

        Object.entries(perksByCategory && typeof perksByCategory === 'object' ? perksByCategory : {}).forEach(([category, perks]) => {
            if (!Array.isArray(perks)) return;
            totalPerkCount += perks.length;
            if (category === 'faction') factionPerkCount = perks.length;
            perks.forEach(perk => {
                const text = readableTrainingPerk(perk);
                const gymGainRelated = /\bgym\b/i.test(text) && /\b(?:gain|gains|training|train)\b/i.test(text);
                if (!gymGainRelated) return;
                gymRelated += 1;
                const rawStat = String(text.match(/\b(strength|speed|dexterity|defen[sc]e)\b/i)?.[1] || '').toLowerCase();
                const stat = rawStat === 'defence' ? 'defense' : rawStat;
                const affectedStats = TRAINING_STATS.includes(stat) ? [stat] : [...TRAINING_STATS];
                const percentMatch = text.match(/([0-9]+(?:\.[0-9]+)?)\s*%|%\s*([0-9]+(?:\.[0-9]+)?)/);
                const percent = Number(percentMatch?.[1] || percentMatch?.[2]);
                if (!Number.isFinite(percent)) {
                    if (unmatchedGymPerks.length < 6) unmatchedGymPerks.push(text.slice(0, 160));
                    return;
                }
                const label = categoryLabels[category] || category.charAt(0).toUpperCase() + category.slice(1);
                affectedStats.forEach(affectedStat => {
                    factors[affectedStat] *= 1 + percent / 100;
                    sourceFactors[affectedStat][label] = (sourceFactors[affectedStat][label] || 1) * (1 + percent / 100);
                });
                matched += 1;
            });
        });

        const bonuses = Object.fromEntries(TRAINING_STATS.map(stat => [stat, (factors[stat] - 1) * 100]));
        const bonusSources = Object.fromEntries(TRAINING_STATS.map(stat => [stat,
            Object.entries(sourceFactors[stat]).map(([label, factor]) => ({ label, percent: (factor - 1) * 100 }))
        ]));
        return {
            bonuses,
            bonusSources,
            totalPerkCount,
            factionPerkCount,
            gymFactionPerkCount: gymRelated,
            steadfastMatchCount: matched,
            unmatchedGymPerks
        };
    }

    function decodeTrainingApiResponse(response) {
        const candidates = [
            response?.responseText,
            response?.response,
            response?.body,
            response?.data,
            response?.result,
            response
        ];
        for (let candidate of candidates) {
            if (candidate instanceof ArrayBuffer) {
                try { candidate = new TextDecoder().decode(candidate); } catch { continue; }
            }
            for (let depth = 0; depth < 2; depth += 1) {
                if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
                    const looksLikeApiData = candidate.error || candidate.stocks || candidate.gym || candidate.perks || candidate.gyms || candidate.personalstats || candidate.profile || candidate.rankedwars || candidate.rankedwarreport || candidate.wars || candidate.attacks;
                    if (looksLikeApiData) return candidate;
                    break;
                }
                if (typeof candidate !== 'string' || !candidate.trim()) break;
                try { candidate = JSON.parse(candidate); }
                catch { break; }
            }
        }
        throw new Error('Torn returned an unreadable API response.');
    }

    function validateTrainingApiResponse(data, status = 200) {
        if ((status && (status < 200 || status >= 300)) || data?.error) {
            throw new Error(chainApiError(data, `Torn API request failed (${status || 'unknown status'}).`));
        }
        return data;
    }

    async function requestTrainingTornV2(path, key) {
        await acquireTornApiRequestSlot();
        const separator = path.includes('?') ? '&' : '?';
        const baseUrl = `https://api.torn.com/v2/${path}${separator}comment=TrainingAssist`;
        const pdaUrl = `${baseUrl}&key=${encodeURIComponent(key)}`;
        const pdaBridge = window.flutter_inappwebview;
        if (pdaBridge && typeof pdaBridge.callHandler === 'function') {
            trainingApiRequestsThisPage += 1;
            try {
                const response = await pdaBridge.callHandler('PDA_httpGet', pdaUrl, {});
                return validateTrainingApiResponse(decodeTrainingApiResponse(response));
            } catch (error) {
                throw new Error(`Torn PDA API request failed: ${String(error?.message || error)}`);
            }
        }
        if (typeof window.PDA_httpGet === 'function') {
            trainingApiRequestsThisPage += 1;
            try {
                const response = await window.PDA_httpGet(pdaUrl, {});
                return validateTrainingApiResponse(decodeTrainingApiResponse(response));
            } catch (error) {
                throw new Error(`Torn PDA API request failed: ${String(error?.message || error)}`);
            }
        }

        trainingApiRequestsThisPage += 1;
        return new Promise((resolve, reject) => {
            GM_xmlhttpRequest({
                method: 'GET',
                url: baseUrl,
                headers: { Authorization: `ApiKey ${key}` },
                timeout: 15000,
                onload: response => {
                    try { resolve(validateTrainingApiResponse(decodeTrainingApiResponse(response), Number(response.status || 200))); }
                    catch (error) { reject(error); }
                },
                onerror: () => reject(new Error('Could not reach the Torn API.')),
                ontimeout: () => reject(new Error('The Torn API request timed out.'))
            });
        });
    }

    async function fetchTrainingData(force = false) {
        if (!trainingAssistantEnabled || trainingApiPromise) return trainingApiPromise;
        const key = trainingApiKey();
        if (!key) {
            trainingError = 'Add a Training API key in T Settings, or configure a compatible Torn key in Bookie Settings.';
            renderTrainingAssistant();
            return null;
        }
        const userFresh = trainingData.fetchedAt && Date.now() - trainingData.fetchedAt < TRAINING_USER_CACHE_MS;
        const gymsFresh = trainingData.gyms.length && trainingData.gymsFetchedAt && Date.now() - trainingData.gymsFetchedAt < TRAINING_GYM_CATALOG_CACHE_MS;
        if (!force && userFresh && gymsFresh) {
            captureAccessibleGymsFromPage();
            renderTrainingAssistant();
            return trainingData;
        }

        trainingApiPromise = (async () => {
            trainingLoading = true;
            trainingError = '';
            trainingWarning = '';
            renderTrainingAssistant();
            try {
                const userData = await requestTrainingTornV2('user?selections=perks,gym', key);
                if (!userData?.gym?.id) throw new Error('Torn returned no active gym information.');
                const trainingBonuses = extractTrainingBonuses(userData?.perks);
                trainingData.dataVersion = 5;
                trainingData.bonuses = trainingBonuses.bonuses;
                trainingData.bonusSources = trainingBonuses.bonusSources;
                trainingData.totalPerkCount = trainingBonuses.totalPerkCount;
                trainingData.factionPerkCount = trainingBonuses.factionPerkCount;
                trainingData.gymFactionPerkCount = trainingBonuses.gymFactionPerkCount;
                trainingData.steadfastMatchCount = trainingBonuses.steadfastMatchCount;
                trainingData.unmatchedGymPerks = trainingBonuses.unmatchedGymPerks;
                trainingData.activeGym = userData?.gym?.id ? { id: Number(userData.gym.id), name: String(userData.gym.name || '') } : null;
                trainingData.fetchedAt = Date.now();
                if (trainingData.activeGym?.id) {
                    trainingData.accessibleGymIds = Array.from(new Set([
                        ...trainingData.accessibleGymIds.map(Number),
                        Number(trainingData.activeGym.id)
                    ])).filter(Number.isFinite).sort((a, b) => a - b);
                }
                if (!gymsFresh || force && !trainingData.gyms.length) {
                    try {
                        const gymData = await requestTrainingTornV2('torn/gyms', key);
                        trainingData.gyms = Array.isArray(gymData?.gyms) ? gymData.gyms : [];
                        trainingData.gymsFetchedAt = Date.now();
                    } catch (error) {
                        if (!trainingData.gyms.length) throw error;
                        trainingWarning = `Gym catalog refresh failed; using the saved catalog. ${String(error?.message || error)}`;
                    }
                }
                saveTrainingCache();
                captureAccessibleGymsFromPage();
            } catch (error) {
                const message = String(error?.message || error);
                if (trainingData.activeGym && trainingData.gyms.length) {
                    trainingError = '';
                    trainingWarning = `Refresh failed; showing saved training data. ${message}`;
                } else trainingError = message;
            } finally {
                trainingLoading = false;
                renderTrainingAssistant();
            }
            return trainingData;
        })().finally(() => {
            trainingApiPromise = null;
        });
        return trainingApiPromise;
    }

    function trainingGymModifier(gym, stat) {
        const value = Number(gym?.modifiers?.[stat]);
        return Number.isFinite(value) ? value : -Infinity;
    }

    function bestConfirmedGym(stat) {
        const accessible = new Set(trainingData.accessibleGymIds.map(Number));
        return trainingData.gyms
            .filter(gym => accessible.has(Number(gym?.id)) && Number.isFinite(Number(gym?.modifiers?.[stat])))
            .sort((a, b) => trainingGymModifier(b, stat) - trainingGymModifier(a, stat))[0] || null;
    }

    function trainingStatCard(stat) {
        const label = stat.charAt(0).toUpperCase() + stat.slice(1);
        const bonus = Number(trainingData.bonuses?.[stat] || 0);
        const sources = trainingData.bonusSources?.[stat] || [];
        const hasBonus = sources.length > 0;
        const bonusValue = hasBonus ? `+${num(bonus)}%` : 'No active bonus';
        const sourceText = sources
            .map(source => `${source.label} +${num(source.percent)}%`)
            .join(' · ');
        const gym = bestConfirmedGym(stat);
        const modifier = gym ? trainingGymModifier(gym, stat) : null;
        return `
            <div class="tbp-card tta-stat-card">
                <div class="tbp-row" style="margin-top:0;"><strong>${label}</strong><strong class="${hasBonus ? 'tbp-win' : 'tbp-muted'}">${bonusValue}</strong></div>
                <div class="tbp-muted" style="margin-top:4px;">${sourceText ? escapeHtml(sourceText) : 'No active gym-gain perks returned'}</div>
                <div class="tbp-row"><span>Best confirmed gym</span><span style="text-align:right;">${gym ? escapeHtml(gym.name) : 'Not learned yet'}</span></div>
                <div class="tbp-row"><span>Gym rating</span><span>${gym ? `${num(modifier)} dots` : '—'}</span></div>
            </div>
        `;
    }

    function renderTrainingStatus() {
        const updated = trainingData.fetchedAt ? new Date(trainingData.fetchedAt).toLocaleString() : 'Not loaded';
        const confirmedCount = trainingData.accessibleGymIds.length;
        return `
            ${trainingError ? `<div class="tbp-card" style="border-left:5px solid #d9534f;"><strong>Training data unavailable</strong><div class="tbp-muted" style="margin-top:5px;">${escapeHtml(trainingError)}</div></div>` : ''}
            ${trainingWarning ? `<div class="tbp-card" style="border-left:5px solid #d4ad00;"><div class="tbp-muted">${escapeHtml(trainingWarning)}</div></div>` : ''}
            <div class="tbp-card">
                <div class="tbp-row" style="margin-top:0;"><span>Current gym</span><strong>${escapeHtml(trainingData.activeGym?.name || 'Unknown')}</strong></div>
                <div class="tbp-row"><span>Confirmed available gyms</span><span>${confirmedCount}</span></div>
                <div class="tbp-row"><span>Personal perks returned</span><span>${trainingData.totalPerkCount}</span></div>
                <div class="tbp-row"><span>Faction perks included</span><span>${trainingData.factionPerkCount}</span></div>
                <div class="tbp-row"><span>Gym-gain / parsed</span><span>${trainingData.gymFactionPerkCount} / ${trainingData.steadfastMatchCount}</span></div>
                <div class="tbp-muted" style="margin-top:7px;">Totals combine all active gym-gain perks returned by Torn (Faction, Education, Property, Job, Enhancer, and Book). Passive battle-stat modifiers such as merits are kept out because they do not increase gym gains. Recommendations use only confirmed gyms.</div>
            </div>
            ${trainingData.unmatchedGymPerks?.length ? `<div class="tbp-card" style="border-left:5px solid #d4ad00;"><strong>Unrecognized gym perk wording</strong>${trainingData.unmatchedGymPerks.map(perk => `<div class="tbp-muted" style="margin-top:5px;">${escapeHtml(perk)}</div>`).join('')}</div>` : ''}
            ${TRAINING_STATS.map(trainingStatCard).join('')}
            <button class="tbp-btn tbp-btn-primary" id="tta-refresh" style="width:100%;" ${trainingLoading ? 'disabled' : ''}>${trainingLoading ? 'Refreshing Torn API…' : 'Refresh Training Data'}</button>
            <div class="tbp-muted" style="margin-top:8px;">
                Updated ${escapeHtml(updated)} · ${trainingApiRequestsThisPage} API request${trainingApiRequestsThisPage === 1 ? '' : 's'} this page.<br>
                ${isGymPage() ? 'Gym-page access capture is active. Open the gym selector/list once if more gyms need to be learned.' : 'Visit the Gym page and open its gym selector/list to confirm all available gyms.'}
            </div>
        `;
    }

    function renderTrainingSettings() {
        return `
            <label class="tbp-muted">TRAINING API KEY</label>
            <input type="password" id="tta-api-key" class="tbp-input" value="${escapeHtml(trainingSettings.apiKey)}" placeholder="Leave blank to try the Bookie Torn key">
            <div class="tbp-muted" style="margin-bottom:10px;">Use a Minimal Access key that permits user → perks and user → gym. The key and returned training data stay only in this browser/PDA and are not shared. All active personal gym-gain perk categories are included. The public Torn gym catalog is cached for seven days; personal training data is cached for 30 minutes. No timer polling is used.</div>
            <button class="tbp-btn tbp-btn-success" id="tta-save-settings" style="width:100%;">Save Training Settings</button>
        `;
    }

    function attachTrainingEvents() {
        document.querySelectorAll('.tta-tab').forEach(tab => {
            tab.onclick = () => {
                trainingActiveTab = tab.dataset.ttaTab;
                saveTrainingSettings();
                renderTrainingAssistant();
            };
        });
        const hideButton = document.getElementById('tta-hide');
        if (hideButton) hideButton.onclick = event => {
            event.stopPropagation();
            trainingMinimized = true;
            saveTrainingSettings();
            renderTrainingAssistant();
        };
        const refreshButton = document.getElementById('tta-refresh');
        if (refreshButton) refreshButton.onclick = () => fetchTrainingData(true);
        const saveButton = document.getElementById('tta-save-settings');
        if (saveButton) saveButton.onclick = () => {
            const priorKey = trainingSettings.apiKey;
            trainingSettings.apiKey = String(document.getElementById('tta-api-key')?.value || '').trim();
            if (trainingSettings.apiKey !== priorKey) trainingData.fetchedAt = 0;
            trainingActiveTab = 'status';
            saveTrainingSettings();
            saveTrainingCache();
            renderTrainingAssistant();
            fetchTrainingData(true);
        };
    }

    function renderTrainingAssistant() {
        if (!trainingAssistantEnabled) {
            trainingContainer.remove();
            return;
        }
        ensureTrainingContainerMounted();
        if (trainingMinimized) {
            trainingContainer.className = 'tta-minimized';
            trainingContainer.textContent = 'T';
            trainingContainer.title = trainingError ? `Training Assistant: ${trainingError}` : 'Training Assistant';
            trainingContainer.onclick = () => {
                minimizeChainAssistant();
                if (!isMinimized) {
                    isMinimized = true;
                    saveData();
                    render();
                }
                trainingMinimized = false;
                saveTrainingSettings();
                renderTrainingAssistant();
            };
            return;
        }
        trainingContainer.onclick = null;
        trainingContainer.className = '';
        trainingContainer.innerHTML = `
            <div class="tta-header">
                <div style="display:flex; align-items:center; gap:7px;"><strong>Training Assistant</strong><span class="tbp-muted" style="font-size:9px;">v${SCRIPT_VERSION}</span></div>
                <button class="tbp-btn" id="tta-hide" style="background:transparent; color:#aaa;">_</button>
            </div>
            <div class="tta-tabs">
                <div class="tta-tab ${trainingActiveTab === 'status' ? 'active' : ''}" data-tta-tab="status">Status</div>
                <div class="tta-tab ${trainingActiveTab === 'settings' ? 'active' : ''}" data-tta-tab="settings">Settings</div>
            </div>
            <div class="tta-content">${trainingActiveTab === 'settings' ? renderTrainingSettings() : renderTrainingStatus()}</div>
        `;
        attachTrainingEvents();
    }

    function syncTrainingAssistant() {
        if (!trainingAssistantEnabled) {
            trainingContainer.remove();
            return;
        }
        ensureTrainingContainerMounted();
        startTrainingObserver();
        renderTrainingAssistant();
        if (isGymPage()) scheduleTrainingGymCapture();
        fetchTrainingData(false);
    }

    function minimizeTrainingAssistant() {
        if (!trainingContainer.isConnected || trainingMinimized) return;
        trainingMinimized = true;
        saveTrainingSettings();
        renderTrainingAssistant();
    }

    window.addEventListener('popstate', syncChainAssistant);
    window.addEventListener('hashchange', syncChainAssistant);
    window.addEventListener('popstate', syncTrainingAssistant);
    window.addEventListener('hashchange', syncTrainingAssistant);
    setInterval(() => {
        if (location.href === chainLastUrl) return;
        chainLastUrl = location.href;
        syncChainAssistant();
        syncTrainingAssistant();
    }, 1000);

    function calculateStockCashSale(cash, price) {
        const targetCents = Math.ceil(Number(cash) * 100);
        const priceCents = Math.round(Number(price) * 100);
        if (!Number.isSafeInteger(targetCents) || !Number.isSafeInteger(priceCents) || targetCents <= 0 || priceCents <= 0) return null;
        // Integer arithmetic avoids rounding below the requested net cash.
        const numerator = BigInt(targetCents) * 1000n;
        const denominator = BigInt(priceCents) * 999n;
        const shares = Number((numerator + denominator - 1n) / denominator);
        if (!Number.isSafeInteger(shares)) return null;
        const gross = shares * priceCents / 100;
        return { shares, gross, net: gross * 0.999, fee: gross * 0.001 };
    }

    function stockCashNumber(value) {
        const text = String(value || '').replace(/[$,\s]/g, '');
        return /^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(text) ? Number(text) : NaN;
    }

    function formatStockCashEntry(value) {
        const cleaned = String(value || '').replace(/[$,\s]/g, '');
        if (!/^\d*(?:\.\d{0,2})?$/.test(cleaned)) return value;
        const [whole, fraction] = cleaned.split('.');
        return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (fraction === undefined ? '' : `.${fraction}`);
    }

    function stockCashPresetAmount(preset, shares, price) {
        if (preset !== '10%') return stockCashNumber(preset);
        if (!Number.isSafeInteger(shares) || shares <= 0 || !Number.isFinite(price) || price <= 0) return NaN;
        return Math.floor(shares * price * 0.999 * 0.1 * 100) / 100;
    }

    function findStockSellControls(prompt) {
        const sellBlock = prompt.closest('[class*="sellBlock"]');
        const sellInput = sellBlock?.querySelector('input.input-money:not([type="hidden"]):not(.tm-input-cash)');
        if (sellInput) return { scope: sellBlock, input: sellInput };
        let scope = prompt.parentElement;
        for (let depth = 0; scope && depth < 7; depth++, scope = scope.parentElement) {
            const buttons = [...scope.querySelectorAll('button, input[type="submit"], a')].filter(element => /^sell$/i.test((element.textContent || element.value || '').trim()));
            const fields = [...scope.querySelectorAll('input')].filter(element => !element.closest('.tbp-stock-cash') && !/^(hidden|button|submit|checkbox|radio)$/i.test(element.type));
            if (buttons.length === 1 && fields.length === 1) return { scope, input: fields[0] };
            if (buttons.length > 1) return null;
        }
        return null;
    }

    function readStockCashPrice(scope) {
        // DOM relationship verified against leonissenbaum's Stock Cash Buy/Sell
        // (MIT): the stock header precedes its expanded details and owns price*.
        // Reference: https://greasyfork.org/en/scripts/541515-stock-cash-buy-sell/code
        for (let node = scope, depth = 0; node && depth < 10; node = node.parentElement, depth++) {
            const header = node.previousElementSibling;
            const price = header?.querySelector?.('[class^="price"]');
            const value = price ? stockCashNumber(price.textContent.trim()) : NaN;
            if (Number.isFinite(value) && value > 0) return value;
        }
        for (let depth = 0; scope && depth < 9; depth++, scope = scope.parentElement) {
            const text = (scope.innerText || scope.textContent || '').replace(/[\u200b-\u200f\ufeff]/g, '');
            // Read the labelled table row rather than assuming the label and
            // its cells are contiguous in the entire stock container's text.
            if (typeof scope.querySelectorAll === 'function') {
                const labels = [...scope.querySelectorAll('th, td, div, span, strong, b, dt')].filter(element =>
                    /^Current$/i.test(element.textContent.trim()) && element.children.length === 0);
                const prices = new Set();
                labels.forEach(label => {
                    let row = label.closest('tr, [role="row"]') || label.parentElement;
                    for (let level = 0; row && level < 3; level++, row = row.parentElement) {
                        const rowText = (row.innerText || row.textContent || '').replace(/[\u200b-\u200f\ufeff]/g, '');
                        const currentText = rowText.split(/Current/i)[1] || '';
                        const amounts = currentText.split(/Change|Profit|Sell|Merge/i)[0].match(/\$\s*[\d,]+\.\d{2}/g) || [];
                        if (amounts.length) {
                            amounts.forEach(amount => prices.add(stockCashNumber(amount)));
                            break;
                        }
                    }
                });
                if (prices.size === 1) return [...prices][0];
                if (prices.size > 1) return NaN;
            }
            if ((text.match(/How many shares would you like to sell/gi) || []).length > 1) continue;
            // Torn's purchase-history table labels the current per-share price.
            // Table cells concatenate without spaces: "...663.64Current$661.04".
            const match = text.match(/Current\s*\$\s*([\d,]+\.\d{2})/i);
            if (match) return stockCashNumber(match[1]);
        }
        return NaN;
    }

    function readStockOwnedShares(controls) {
        const nativeShares = stockCashNumber(controls.input.getAttribute('data-money'));
        if (Number.isSafeInteger(nativeShares) && nativeShares >= 0) return nativeShares;
        const max = stockCashNumber(controls.input.getAttribute('max'));
        if (Number.isSafeInteger(max) && max > 0) return max;
        for (let scope = controls.scope, depth = 0; scope && depth < 9; depth++, scope = scope.parentElement) {
            const text = scope.textContent || '';
            if ((text.match(/How many shares would you like to sell/gi) || []).length > 1) break;
            const match = text.match(/Your\s*([\d,]+)\s*shares are worth/i);
            const shares = match ? stockCashNumber(match[1]) : NaN;
            if (Number.isSafeInteger(shares) && shares >= 0) return shares;
        }
        return NaN;
    }

    let stockCashWindow = null;
    let stockCashSellInput = null;
    let stockCashRestoreLayout = null;

    function stockCashWindowIsAttached(input, window) {
        return Boolean(input?.isConnected && window?.isConnected);
    }

    function installStockCashFields() {
        if (document.visibilityState !== 'visible' || !/stock/i.test(location.pathname + location.search + location.hash)) return;
        const prompts = [...document.querySelectorAll('p, div, span, h4, h5')].filter(element =>
            /^How many shares would you like to sell\?$/i.test(element.textContent.trim())
            && ![...element.children].some(child => /How many shares would you like to sell/i.test(child.textContent))
            && element.getClientRects().length > 0);
        if (stockCashWindow && !stockCashSellInput?.isConnected) {
            stockCashWindow.remove();
            stockCashRestoreLayout?.();
            stockCashWindow = null;
            stockCashSellInput = null;
        }
        prompts.slice(-1).forEach(prompt => {
            const controls = findStockSellControls(prompt);
            if (!controls || (stockCashSellInput === controls.input && stockCashWindowIsAttached(controls.input, stockCashWindow))) return;
            stockCashWindow?.remove();
            stockCashRestoreLayout?.();
            const box = document.createElement('div');
            box.className = 'tbp-stock-cash';
            box.style.cssText = 'display:block!important; position:relative!important; float:none!important; height:auto!important; box-sizing:border-box; width:calc(100% - 16px); padding:12px; margin:10px 8px; border:1px solid #4285a5; border-radius:7px; background:#202b30; color:#eee; font:12px Arial,sans-serif; clear:both; overflow:hidden;';
            box.innerHTML = '<div style="display:flex; align-items:center; justify-content:space-between; gap:8px;"><strong>Cash withdrawal calculator</strong><button type="button" data-cash-close aria-label="Close cash calculator" style="background:transparent; border:0; color:white; font-size:22px; padding:4px 10px;">×</button></div><div data-cash-body><label style="display:block; margin:6px 0;">Cash to receive (after 0.1% fee)</label><input class="tbp-stock-cash-input" type="text" inputmode="decimal" placeholder="10,000,000" style="box-sizing:border-box; width:100%; padding:9px; color:#fff; background:#161616; border:1px solid #777; border-radius:4px;"><div class="tbp-stock-cash-preview" style="display:block; position:static; margin:7px 0; line-height:1.5; white-space:normal;">Enter cash, then use the calculated shares. You still sell manually.</div><button type="button" data-cash-apply style="display:block; width:100%; padding:10px; border:0; border-radius:4px; background:#287db2; color:white;">Use this share amount</button><button type="button" data-cash-all style="display:block; width:100%; margin-top:7px; padding:10px; border:1px solid #888; border-radius:4px; background:#343c42; color:white;">Withdraw all · fill shares only</button></div>';
            const cashInput = box.querySelector('input');
            const presets = document.createElement('div');
            presets.style.cssText = 'display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:6px; margin:8px 0;';
            [['5m', '5000000'], ['7.5m', '7500000'], ['10m', '10000000'], ['25m', '25000000'], ['50m', '50000000'], ['100m', '100000000'], ['10%', '10%']].forEach(([label, amount]) => {
                const button = document.createElement('button');
                button.type = 'button';
                button.textContent = label;
                button.dataset.cashPreset = amount;
                button.style.cssText = 'display:block; min-width:0; min-height:34px; padding:6px 2px; border:1px solid #648293; border-radius:4px; background:#304552; color:#fff; font:inherit; cursor:pointer;';
                if (amount === '10%') button.title = '10% of this stock holding after the sale fee';
                button.addEventListener('click', event => {
                    event.preventDefault();
                    event.stopPropagation();
                    const value = stockCashPresetAmount(amount, readStockOwnedShares(controls), readStockCashPrice(controls.scope));
                    if (!Number.isFinite(value) || value <= 0) {
                        box.querySelector('.tbp-stock-cash-preview').textContent = 'Could not read this stock holding. Reopen its dropdown.';
                        return;
                    }
                    cashInput.value = formatStockCashEntry(String(value));
                    cashInput.dispatchEvent(new Event('input', { bubbles: true }));
                });
                presets.appendChild(button);
            });
            cashInput.insertAdjacentElement('afterend', presets);
            const preview = box.querySelector('.tbp-stock-cash-preview');
            const apply = box.querySelector('[data-cash-apply]');
            const currentPrice = () => readStockCashPrice(controls.scope);
            const quote = () => calculateStockCashSale(stockCashNumber(cashInput.value), currentPrice());
            cashInput.addEventListener('input', () => {
                const caret = cashInput.selectionStart;
                const digitOffset = cashInput.value.slice(0, caret ?? cashInput.value.length).replace(/,/g, '').length;
                cashInput.value = formatStockCashEntry(cashInput.value);
                let position = 0, count = 0;
                while (position < cashInput.value.length && count < digitOffset) {
                    if (cashInput.value[position] !== ',') count++;
                    position++;
                }
                cashInput.setSelectionRange(position, position);
                const result = quote();
                preview.textContent = result ? `${result.shares.toLocaleString()} shares at $${currentPrice().toFixed(2)} · estimated cash ${money(result.net)} · fee ${money(result.fee)}. Live price may change; selling can affect benefits.` : 'Waiting for a valid cash amount and the stock header price.';
            });
            apply.addEventListener('click', event => {
                event.preventDefault();
                event.stopPropagation();
                const result = quote();
                if (!result || !controls.input.isConnected || document.visibilityState !== 'visible') {
                    preview.textContent = 'Could not read this stock\'s header price. Close and reopen the stock dropdown, then try again.';
                    return;
                }
                const max = readStockOwnedShares(controls);
                if (Number.isFinite(max) && result.shares > max) {
                    preview.textContent = `That cash amount needs ${result.shares.toLocaleString()} shares, above the available ${max.toLocaleString()}. No quantity changed.`;
                    return;
                }
                const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
                if (setter) setter.call(controls.input, String(result.shares));
                else controls.input.value = String(result.shares);
                controls.input.dispatchEvent(new Event('input', { bubbles: true }));
                controls.input.dispatchEvent(new Event('change', { bubbles: true }));
                preview.textContent = `Filled ${result.shares.toLocaleString()} shares · estimated cash ${money(result.net)} after fee. Review Torn's amount and benefits warning, then sell manually.`;
            });
            box.querySelector('[data-cash-all]').addEventListener('click', event => {
                event.preventDefault();
                event.stopPropagation();
                const shares = readStockOwnedShares(controls);
                if (!Number.isSafeInteger(shares) || shares <= 0 || !controls.input.isConnected || document.visibilityState !== 'visible') {
                    preview.textContent = 'Could not read owned shares, or none are owned. No quantity changed.';
                    return;
                }
                const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
                if (setter) setter.call(controls.input, String(shares));
                else controls.input.value = String(shares);
                controls.input.dispatchEvent(new Event('input', { bubbles: true }));
                controls.input.dispatchEvent(new Event('change', { bubbles: true }));
                const price = currentPrice();
                preview.textContent = `Filled all ${shares.toLocaleString()} owned shares${Number.isFinite(price) ? ` · estimated cash ${money(shares * price * 0.999)} after fee` : ''}. Review benefit losses and press Torn's Sell manually.`;
            });
            const close = box.querySelector('[data-cash-close]');
            close.addEventListener('click', event => {
                event.preventDefault();
                event.stopPropagation();
                const body = box.querySelector('[data-cash-body]');
                body.hidden = !body.hidden;
                close.textContent = body.hidden ? '+' : '×';
                close.setAttribute('aria-label', body.hidden ? 'Open cash calculator' : 'Close cash calculator');
            });
            // Mount within the expanded stock subtree, after the trade controls.
            // Expanding the wrapper's normal flow prevents table overlap; closing
            // Torn's dropdown hides/removes this box with the dropdown itself.
            const sellBlock = controls.input.closest('[class*="sellBlock"]') || controls.scope;
            const tradeWrapper = sellBlock.parentElement?.querySelector('[class*="buyBlock"]')
                ? sellBlock.parentElement : sellBlock;
            const layout = [tradeWrapper, tradeWrapper.parentElement].filter(Boolean);
            const originals = layout.map(element => ({ element, height: element.style.getPropertyValue('height'), priority: element.style.getPropertyPriority('height') }));
            layout.forEach(element => element.style.setProperty('height', 'auto', 'important'));
            stockCashRestoreLayout = () => originals.forEach(({ element, height, priority }) => {
                if (height) element.style.setProperty('height', height, priority);
                else element.style.removeProperty('height');
            });
            tradeWrapper.insertAdjacentElement('afterend', box);
            stockCashWindow = box;
            stockCashSellInput = controls.input;
        });
    }

    function startStockCashAssistant() {
        if (!/stock/i.test(location.pathname + location.search + location.hash)) return;
        let scheduled = false;
        const schedule = () => {
            if (scheduled) return;
            scheduled = true;
            setTimeout(() => { scheduled = false; installStockCashFields(); }, 250);
        };
        new MutationObserver(mutations => {
            if (mutations.some(mutation => !mutation.target.parentElement?.closest('.tbp-stock-cash') && !mutation.target.closest?.('.tbp-stock-cash'))) schedule();
        }).observe(document.body, { childList: true, subtree: true });
        window.addEventListener('hashchange', schedule);
        document.addEventListener('visibilitychange', schedule);
        schedule();
    }

    let panelStarted = false;

    function startBookiePanel() {
        if (panelStarted) return;
        panelStarted = true;
        ensurePanelMounted();
        startPanelMountObserver();

        try {
            render();
            hydrateFromCache();
            initializeFootballBookmarkStorage();
            startStockCashAssistant();
            startBudgetDayRollover();
            scheduleMyBetsSnapshotCapture();
            startVisibleFootballResultCapture();
            startFootballDisplayClock();
            loadFootballBookmarks();
            scheduleFootballBookmarkRestore();
            if (footballOddsHistoryEnabled) scheduleFootballHistoryExpiry(loadFootballOddsHistory());
            syncChainAssistant();
            syncTrainingAssistant();
        } catch (error) {
            console.error('Bookie Panel failed to start.', error);
            isMinimized = true;
            container.className = 'minimized';
            container.innerHTML = 'B';
            container.title = 'Bookie Panel encountered a startup error. Tap to retry.';
            container.onclick = () => {
                try {
                    render();
                    hydrateFromCache();
                } catch (retryError) {
                    console.error('Bookie Panel retry failed.', retryError);
                }
            };
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', startBookiePanel, { once: true });
    } else {
        startBookiePanel();
    }

})();
