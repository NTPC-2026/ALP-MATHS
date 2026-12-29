/**
 * ============================================================================
 * NTPC 2026 — SHARED UNIVERSAL CBT TRACKER & MISTAKE BANK ENGINE (tracker.js v1.3)
 * ============================================================================
 * Host once at: https://ntpc-2026.github.io/ALP-MATHS/tracker.js
 *
 * Automatically supports ALL 3 modes with ZERO changes to your test logic:
 *   1. Master HTML Template (e.g. Madter_Maths_rrb_ntpc_2026_mock_test.html):
 *        Hooks submitTest(), reads questions + qState[i].selected + TEST_META,
 *        parses { settings, records } in sk_attarul_cbt_master_tracker_v1,
 *        and preserves HTML fractions/roots cleanly for Mistake_Bank.
 *   2. Standalone / Computer CBT Tests (e.g. computer-16.html):
 *        Hooks finalizeSubmit(), reads QUESTIONS + answers + TEST_NAME,
 *        parses [...] array in sk_attarul_cbt_master_tracker_v1.
 *   3. Direct API (future tests & mistake-bank.html):
 *        CBTTracker.submitAttempt({ ... }), CBTTracker.fetchMistakes(...),
 *        CBTTracker.submitMistakeResults(...)
 * ============================================================================
 */
(function (global) {
  'use strict';

  if (global.__CBT_TRACKER_LOADED__) return;
  global.__CBT_TRACKER_LOADED__ = true;

  var CONFIG = {
    EXEC_URL: 'https://script.google.com/macros/s/AKfycbySLe6f8SOc4Zt5wbbSr9H_6dqx9xgF5e2D3wDfSE6ANHJHt8xC7bxnoHpuGEqzJMXy/exec',
    PIN: '2026',
    LOCAL_TRACKER_KEY: 'sk_attarul_cbt_master_tracker_v1',
    QUEUE_KEY: 'cbt_tracker_sync_queue_v1',
    SYNCED_IDS_KEY: 'cbt_tracker_synced_ids_v1'
  };

  function getExecUrl() {
    try {
      if (global.__CBT_HOST_CONFIG && global.__CBT_HOST_CONFIG.url) return global.__CBT_HOST_CONFIG.url;
      return localStorage.getItem('cbt_cloud_url') || CONFIG.EXEC_URL;
    } catch (e) { return CONFIG.EXEC_URL; }
  }
  function getPin() {
    try {
      if (global.__CBT_HOST_CONFIG && global.__CBT_HOST_CONFIG.pin) return global.__CBT_HOST_CONFIG.pin;
      return localStorage.getItem('cbt_cloud_pin') || CONFIG.PIN;
    } catch (e) { return CONFIG.PIN; }
  }

  var LETTERS = ['A', 'B', 'C', 'D'];
  var lastDirectSubmitAt = 0;

  /* ---------- Utilities ---------- */
  function todayIST() {
    try {
      var now = new Date();
      var ist = new Date(now.getTime() + (now.getTimezoneOffset() + 330) * 60000);
      return ist.getFullYear() + '-' +
        String(ist.getMonth() + 1).padStart(2, '0') + '-' +
        String(ist.getDate()).padStart(2, '0');
    } catch (e) {
      return new Date().toISOString().slice(0, 10);
    }
  }

  function decodeHtmlEntities(str) {
    return String(str || '')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&nbsp;/g, ' ');
  }

  /**
   * Preserves Master Template offline math (<span class="frac"> & <span class="sqrt">)
   * as clean human-readable math (e.g., 3/4, (1 − cos A)/(1 − sin A), √3) before stripping HTML.
   */
  function cleanRichText(str) {
    var s = String(str || '');
    // Convert nested/simple .sqrt spans first
    s = s.replace(/<span\s+class=["']sqrt["']>\s*√\s*<span\s+class=["']sqrt-rad["']>([\s\S]*?)<\/span>\s*<\/span>/gi, function (_, inner) {
      var cleanIn = inner.replace(/<[^>]+>/g, '').trim();
      return /^[a-z0-9.]+$/i.test(cleanIn) ? ('√' + cleanIn) : ('√(' + cleanIn + ')');
    });
    // Convert .frac spans cleanly into N/D or (N)/(D)
    s = s.replace(/<span\s+class=["']frac["']>\s*<span\s+class=["']num["']>([\s\S]*?)<\/span>\s*<span\s+class=["']den["']>([\s\S]*?)<\/span>\s*<\/span>/gi, function (_, num, den) {
      var n = num.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
      var d = den.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
      var nFmt = /\s|[+\-−]/.test(n) ? ('(' + n + ')') : n;
      var dFmt = /\s|[+\-−]/.test(d) ? ('(' + d + ')') : d;
      return nFmt + '/' + dFmt;
    });
    s = s
      .replace(/<br\s*\/?>/gi, ' | ')
      .replace(/\[b\](.*?)\[\/b\]/gi, '$1')
      .replace(/\[c\](.*?)\[\/c\]/gi, '$1')
      .replace(/<[^>]+>/g, ' ');
    return decodeHtmlEntities(s).replace(/\s+/g, ' ').replace(/\s*\|\s*/g, ' | ').trim();
  }

  function normForKey(str) {
    return cleanRichText(str).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  }

  function makeQKey(qEn, optAEn) {
    var base = normForKey(qEn) + '|' + normForKey(optAEn);
    var h1 = 2166136261, h2 = 5381;
    for (var i = 0; i < base.length; i++) {
      var c = base.charCodeAt(i);
      h1 ^= c;
      h1 = (h1 + (h1 << 1) + (h1 << 4) + (h1 << 7) + (h1 << 8) + (h1 << 24)) >>> 0;
      h2 = (((h2 << 5) + h2) ^ c) >>> 0;
    }
    return 'q_' + h1.toString(36) + '_' + h2.toString(36);
  }

  function detectSubject(hints) {
    var raw = normForKey((hints || []).join(' '));
    if (/full[\s-]*length|full[\s-]*mock|100\s*qs|90\s*min/.test(raw)) return 'FULL LENGTH';
    if (/\bcalc\b|calculation|fast add|option scanning|magic numbers?|squares?.*cubes?|tables?/.test(raw)) return 'CALCULATION';
    if (/\bcomputer\b|ms office|ms word|ms excel|powerpoint|\bcpu\b|\bram\b|\brom\b|software|hardware|networking|cyber|operating system|internet/.test(raw)) return 'COMPUTER';
    if (/\bchemistry\b|periodic table|acid|base|salt|organic|inorganic|polymer|alloy|metallurgy|chemical/.test(raw)) return 'CHEMISTRY';
    if (/\bbiology\b|botany|zoology|cell|vitamin|disease|human body|blood|nervous|genetics|photosynthesis|plant/.test(raw)) return 'BIOLOGY';
    if (/\bphysics\b|optics|mechanics|electricity|magnetism|thermodynamics|kinematics|gravitation|si unit|waves/.test(raw)) return 'PHYSICS';
    if (/\beconomics?\b|\beconomy\b|\bgdp\b|\brbi\b|\bgst\b|inflation|fiscal|monetary|banking|five year plan|niti aayog|budget/.test(raw)) return 'ECONOMICS';
    if (/\bpolity\b|constitution|article|amend|parliament|president|supreme court|high court|governor|panchayat|citizenship|fundamental rights|dpsp|preamble|schedule/.test(raw)) return 'POLITY';
    if (/\bgeo\b|geography|river|soil|mountain|climate|census|monsoon|national park|plateau|continent|latitude|longitude/.test(raw)) return 'GEOGRAPHY';
    if (/\breasoning\b|\blogic\b|coding|decoding|syllog|series|analogy|seating arrangement|alphabet|digit manipulation|blood relation|direction|calendar|clock|venn diagram|mirror image|dice|puzzle/.test(raw)) return 'REASONING';
    if (/\bmaths?\b|\bquant\b|algebra|geometr|trigonometr|\btrig\b|height.*distance|\bh d\b|mensuration|\bratio\b|percent|profit|loss|simple interest|compound interest|time and work|time speed|average|mixture|partnership|number system|\blcm\b|\bhcf\b|simplification|pipe|cistern|boat|stream/.test(raw)) return 'MATHS';
    if (/general awareness|\bga\b|current affairs|awards|books and authors|sports|schemes|yojana/.test(raw)) return 'GENERAL AWARENESS';
    if (/static gk|dance|folk|festival|music|art culture|\bgk\b|\bgs\b|history|temple|unesco|headquarters|currency|capital/.test(raw)) return 'STATIC GK';
    return 'GENERAL';
  }

  function showSyncBadge(msg, isError) {
    try {
      var id = 'cbtTrackerSyncToast';
      var el = document.getElementById(id);
      if (!el) {
        el = document.createElement('div');
        el.id = id;
        el.style.cssText = [
          'position:fixed', 'bottom:18px', 'right:18px', 'z-index:2147483646',
          'padding:10px 15px', 'border-radius:12px', 'font-family:system-ui,sans-serif',
          'font-size:12.5px', 'font-weight:700', 'color:#fff',
          'box-shadow:0 10px 26px rgba(15,23,42,0.34)', 'transition:opacity .25s ease',
          'max-width:340px', 'line-height:1.35', 'pointer-events:none'
        ].join(';');
        document.body.appendChild(el);
      }
      el.style.background = isError ? 'linear-gradient(135deg,#b91c1c,#dc2626)' : 'linear-gradient(135deg,#0f172a,#1e3a8a)';
      el.style.border = isError ? '1px solid #fca5a5' : '1px solid #38bdf8';
      el.textContent = msg;
      el.style.opacity = '1';
      clearTimeout(el._t);
      el._t = setTimeout(function () { el.style.opacity = '0'; }, 4200);
    } catch (e) {}
  }

  function notifyParentBlogger(payload) {
    var msg = {
      type: 'cbt_test_submitted',
      id: payload.record ? payload.record.id : '',
      testName: payload.record ? payload.record.chapter : '',
      scorePct: payload.record ? payload.record.scorePct : null,
      mistakesCount: payload.mistakes ? payload.mistakes.length : 0,
      syncedByTracker: true
    };
    try {
      if (global.parent && global.parent !== global) global.parent.postMessage(msg, '*');
    } catch (e) {}
    try {
      if (global.top && global.top !== global && global.top !== global.parent) global.top.postMessage(msg, '*');
    } catch (e) {}
  }

  /* ---------- Question Normalizer (Master Template + Computer Template + Custom) ---------- */
  function toLetter(ans) {
    if (typeof ans === 'number' && ans >= 0 && ans <= 3) return LETTERS[ans];
    var s = String(ans === undefined || ans === null ? '' : ans).trim().toUpperCase();
    if (s === '0' || s === '1' || s === '2' || s === '3') return LETTERS[parseInt(s, 10)];
    if (LETTERS.indexOf(s) !== -1) return s;
    return 'A';
  }

  function toIndex(ans) {
    if (typeof ans === 'number' && ans >= 0 && ans <= 3) return ans;
    var s = String(ans === undefined || ans === null ? '' : ans).trim().toUpperCase();
    var idx = LETTERS.indexOf(s);
    if (idx !== -1) return idx;
    var n = parseInt(s, 10);
    return (!isNaN(n) && n >= 0 && n <= 3) ? n : -1;
  }

  function buildSolutionText(q) {
    var parts = [];
    if (q.solution) parts.push(cleanRichText(q.solution));
    else if (q.sol_en || q.sol_hi) {
      if (q.sol_en) parts.push(cleanRichText(q.sol_en));
      if (q.sol_hi && !q.sol_en) parts.push(cleanRichText(q.sol_hi));
    } else if (q.explanation) parts.push(cleanRichText(q.explanation));
    else if (q.exp) parts.push(cleanRichText(q.exp));
    else {
      if (q.kw) parts.push(cleanRichText(q.kw));
      if (Array.isArray(q.facts) && q.facts.length) {
        parts.push(q.facts.map(cleanRichText).join(' | '));
      }
    }
    if (q.trick) parts.push('Trick: ' + cleanRichText(q.trick));
    if (q.note) parts.push('Note: ' + cleanRichText(q.note));
    return parts.join(' — ');
  }

  function normalizeMistakeObject(q, defaultSubject, sourceTest) {
    if (!q) return null;
    var qEn = cleanRichText(q.q_en || q.en || q.Q_EN || q.question || q.q || '');
    var qHi = cleanRichText(q.q_hi || q.hi || q.Q_HI || q.questionHi || '');
    if (!qEn && !qHi) return null;

    var oEn = q.opts_en || q.optsEN || q.optionsEN || q.options || q.opts || [];
    var oHi = q.opts_hi || q.optsHI || q.optionsHI || [];
    var optAEn = cleanRichText(q.optA_en || q.OptA_EN || oEn[0] || '');
    var optBEn = cleanRichText(q.optB_en || q.OptB_EN || oEn[1] || '');
    var optCEn = cleanRichText(q.optC_en || q.OptC_EN || oEn[2] || '');
    var optDEn = cleanRichText(q.optD_en || q.OptD_EN || oEn[3] || '');
    var optAHi = cleanRichText(q.optA_hi || q.OptA_HI || oHi[0] || '');
    var optBHi = cleanRichText(q.optB_hi || q.OptB_HI || oHi[1] || '');
    var optCHi = cleanRichText(q.optC_hi || q.OptC_HI || oHi[2] || '');
    var optDHi = cleanRichText(q.optD_hi || q.OptD_HI || oHi[3] || '');

    var corrLetter = toLetter(q.correctOpt !== undefined ? q.correctOpt : (q.ans !== undefined ? q.ans : q.correct));
    var subj = defaultSubject || detectSubject([q.sec || '', q.chapter || '', q.subject || '', sourceTest || '', global.location ? global.location.pathname : '']);

    return {
      qKey: q.qKey || makeQKey(qEn || qHi, optAEn || optAHi),
      subject: subj,
      sourceTest: sourceTest || document.title || 'CBT Mock',
      q_en: qEn,
      q_hi: qHi,
      optA_en: optAEn,
      optB_en: optBEn,
      optC_en: optCEn,
      optD_en: optDEn,
      optA_hi: optAHi,
      optB_hi: optBHi,
      optC_hi: optCHi,
      optD_hi: optDHi,
      correctOpt: corrLetter,
      solution: buildSolutionText(q)
    };
  }

  /* ---------- Safe Offline Queue & Network Sync ---------- */
  function readQueue() {
    try {
      var arr = JSON.parse(localStorage.getItem(CONFIG.QUEUE_KEY) || '[]');
      return Array.isArray(arr) ? arr : [];
    } catch (e) { return []; }
  }
  function saveQueue(arr) {
    try { localStorage.setItem(CONFIG.QUEUE_KEY, JSON.stringify(arr.slice(-25))); } catch (e) {}
  }

  function hasSyncedRecordId(id) {
    if (!id) return false;
    try {
      var list = JSON.parse(localStorage.getItem(CONFIG.SYNCED_IDS_KEY) || '[]');
      return list.indexOf(String(id)) !== -1;
    } catch (e) { return false; }
  }
  function markSyncedRecordId(id) {
    if (!id) return;
    try {
      var list = JSON.parse(localStorage.getItem(CONFIG.SYNCED_IDS_KEY) || '[]');
      if (list.indexOf(String(id)) === -1) {
        list.push(String(id));
        localStorage.setItem(CONFIG.SYNCED_IDS_KEY, JSON.stringify(list.slice(-150)));
      }
    } catch (e) {}
  }

  function postToAppsScript(payload, onResult) {
    var bodyObj = Object.assign({ pin: getPin() }, payload);
    var bodyStr = JSON.stringify(bodyObj);

    fetch(getExecUrl(), {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: bodyStr
    }).then(function (r) { return r.text(); }).then(function (txt) {
      var parsed = null;
      try { parsed = JSON.parse(txt); } catch (e) {}
      if (parsed && parsed.ok === false) {
        if (onResult) onResult(false, parsed);
      } else {
        if (onResult) onResult(true, parsed || { ok: true });
      }
    }).catch(function () {
      fetch(getExecUrl(), {
        method: 'POST',
        mode: 'no-cors',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: bodyStr
      }).then(function () {
        if (onResult) onResult(true, { ok: true, mode: 'no-cors' });
      }).catch(function () {
        if (onResult) onResult(false, null);
      });
    });
  }

  var flushing = false;
  function flushQueue(silent) {
    if (flushing) return;
    var q = readQueue();
    if (!q.length) return;
    flushing = true;
    var item = q[0];
    postToAppsScript(item, function (ok, res) {
      flushing = false;
      if (ok) {
        var cur = readQueue();
        cur.shift();
        saveQueue(cur);
        if (!silent) {
          var mCnt = (item.mistakes && item.mistakes.length) ? item.mistakes.length : 0;
          if (item.action === 'logMistakeAttempt') {
            var mast = (res && res.masteredNow) ? (' • 🏆 ' + res.masteredNow + ' Mastered!') : '';
            showSyncBadge('☁️ Mistake Bank updated!' + mast, false);
          } else {
            showSyncBadge('☁️ Score synced to Sheet!' + (mCnt ? (' (+' + mCnt + ' to Mistake Bank)') : ''), false);
          }
        }
        if (cur.length) setTimeout(function () { flushQueue(true); }, 600);
      } else if (!silent) {
        showSyncBadge('⚠️ Offline — saved locally, will auto-sync next time!', true);
      }
    });
  }

  /* ---------- Public API ---------- */
  function submitAttempt(opts) {
    if (!opts) return;
    lastDirectSubmitAt = Date.now();
    var testName = String(opts.testName || opts.chapter || document.title || 'CBT Mock').trim();
    var pathHint = (global.location && global.location.pathname) ? global.location.pathname : '';
    var rawSubj = String(opts.subject || opts.platform || '').trim();
    var isGenericPlat = !rawSubj || /^(self cbt|blogger|auto|external)$/i.test(rawSubj);
    var subject = isGenericPlat
      ? detectSubject([pathHint, testName, document.title])
      : rawSubj.toUpperCase();

    var right = Number(opts.right !== undefined ? opts.right : (opts.correct || 0));
    var wrong = Number(opts.wrong || 0);
    var unatt = Number(opts.unattempted !== undefined ? opts.unattempted : (opts.skipped || 0));
    var attempted = Number(opts.attempted !== undefined ? opts.attempted : (right + wrong));
    var totalMarks = Number(opts.totalMarks || opts.maxScore || (right + wrong + unatt) || 0);
    var score = Number(opts.score || 0);
    var scorePct = (opts.scorePct !== undefined && opts.scorePct !== null)
      ? Number(opts.scorePct)
      : (totalMarks > 0 ? Math.max(0, Math.round((score / totalMarks) * 1000) / 10) : 0);
    var accuracy = (opts.accuracy !== undefined && opts.accuracy !== null)
      ? Number(opts.accuracy)
      : (attempted > 0 ? Math.round((right / attempted) * 1000) / 10 : 0);
    var timeSec = Number(opts.timeSec || 0);
    var recId = String(opts.id || ('cbt_' + Date.now() + '_' + Math.floor(Math.random() * 10000)));

    var normMistakes = [];
    if (Array.isArray(opts.mistakes)) {
      opts.mistakes.forEach(function (m) {
        var nm = normalizeMistakeObject(m, subject, testName);
        if (nm) normMistakes.push(nm);
      });
    }

    var record = {
      id: recId,
      attemptNo: opts.attemptNo || '',
      chapterAttempt: opts.chapterAttempt || 1,
      dayLabel: opts.dayLabel || 'Auto',
      platform: subject,
      chapter: testName,
      right: right,
      wrong: wrong,
      attempted: attempted,
      unattempted: unatt,
      score: score,
      totalMarks: totalMarks,
      accuracy: accuracy,
      scorePct: scorePct,
      analysed: 'No',
      date: opts.date || todayIST(),
      timeSec: timeSec,
      notes: opts.notes || ('Auto-synced via tracker.js (' + normMistakes.length + ' mistakes)')
    };

    var payload = {
      action: 'syncTestWithMistakes',
      record: record,
      mistakes: normMistakes
    };

    markSyncedRecordId(recId);
    var q = readQueue();
    q.push(payload);
    saveQueue(q);
    notifyParentBlogger(payload);
    showSyncBadge('☁️ Syncing score' + (normMistakes.length ? (' + ' + normMistakes.length + ' mistakes') : '') + '...', false);
    flushQueue(false);
  }

  function submitMistakeResults(results, onDone) {
    if (!Array.isArray(results) || !results.length) {
      if (onDone) onDone(false, null);
      return;
    }
    var payload = { action: 'logMistakeAttempt', results: results };
    postToAppsScript(payload, function (ok, res) {
      if (ok) {
        var mast = (res && res.masteredNow) ? (' • 🏆 ' + res.masteredNow + ' Mastered!') : '';
        showSyncBadge('☁️ Mistake Bank updated!' + mast, false);
        if (onDone) onDone(true, res);
      } else {
        var q = readQueue();
        q.push(payload);
        saveQueue(q);
        showSyncBadge('⚠️ Offline — Mistake Bank update queued!', true);
        if (onDone) onDone(false, null);
      }
    });
  }

  function fetchMistakes(subject, callback) {
    var url = getExecUrl() + '?action=getMistakes&pin=' + encodeURIComponent(getPin())
      + (subject ? ('&subject=' + encodeURIComponent(subject)) : '')
      + '&_t=' + Date.now();
    fetch(url).then(function (r) { return r.json(); }).then(function (j) {
      if (callback) callback(j && j.ok, j || {});
    }).catch(function () {
      if (callback) callback(false, {});
    });
  }

  /* ---------- Universal Auto-Bridge (Master HTML Template + Computer Template) ---------- */
  function readPageQuestionsAndAnswers() {
    var qArr = null, ansArr = null, tName = '';

    // 1. Active question array (Master Template uses `questions` / `ALL_QUESTIONS`; Computer uses `QUESTIONS`)
    try { if (typeof questions !== 'undefined' && Array.isArray(questions) && questions.length) qArr = questions; } catch (e) {}
    if (!qArr) { try { if (typeof QUESTIONS !== 'undefined' && Array.isArray(QUESTIONS) && QUESTIONS.length) qArr = QUESTIONS; } catch (e) {} }
    if (!qArr) { try { if (typeof ALL_QUESTIONS !== 'undefined' && Array.isArray(ALL_QUESTIONS) && ALL_QUESTIONS.length) qArr = ALL_QUESTIONS; } catch (e) {} }
    if (!qArr) { try { if (typeof QUIZ !== 'undefined' && Array.isArray(QUIZ)) qArr = QUIZ; } catch (e) {} }
    if (!qArr) { try { if (typeof quizData !== 'undefined' && Array.isArray(quizData)) qArr = quizData; } catch (e) {} }
    if (!qArr) { try { if (typeof MCQS !== 'undefined' && Array.isArray(MCQS)) qArr = MCQS; } catch (e) {} }

    // 2. Answers array (Master Template uses `qState[i].selected`; Computer uses `answers[i]`)
    try {
      if (typeof qState !== 'undefined' && Array.isArray(qState) && qState.length) {
        ansArr = qState.map(function (st) { return (st && st.selected !== undefined) ? st.selected : null; });
      }
    } catch (e) {}
    if (!ansArr) { try { if (typeof answers !== 'undefined' && Array.isArray(answers)) ansArr = answers; } catch (e) {} }
    if (!ansArr) { try { if (typeof userAnswers !== 'undefined' && Array.isArray(userAnswers)) ansArr = userAnswers; } catch (e) {} }
    if (!ansArr) { try { if (typeof userAns !== 'undefined' && Array.isArray(userAns)) ansArr = userAns; } catch (e) {} }
    if (!ansArr) { try { if (typeof responses !== 'undefined' && Array.isArray(responses)) ansArr = responses; } catch (e) {} }

    // 3. Test title metadata
    try { if (typeof TEST_META !== 'undefined' && TEST_META && TEST_META.examTitle) tName = String(TEST_META.examTitle); } catch (e) {}
    if (!tName) { try { if (typeof TEST_NAME !== 'undefined' && TEST_NAME) tName = String(TEST_NAME); } catch (e) {} }
    if (!tName) { try { if (typeof EXAM_TITLE !== 'undefined' && EXAM_TITLE) tName = String(EXAM_TITLE); } catch (e) {} }

    return { questions: qArr, answers: ansArr, testName: tName };
  }

  function extractMistakesFromScope(defaultSubject, testName) {
    var scope = readPageQuestionsAndAnswers();
    if (!scope.questions || !scope.answers) return [];
    var out = [];
    for (var i = 0; i < scope.questions.length; i++) {
      var q = scope.questions[i];
      if (!q) continue;
      var userPick = scope.answers[i];
      var correctIdx = toIndex(q.ans !== undefined ? q.ans : (q.correct !== undefined ? q.correct : q.correctOpt));
      var userIdx = (userPick === null || userPick === undefined || userPick === '') ? -1 : toIndex(userPick);
      // Save both WRONG and SKIPPED questions to Mistake_Bank
      if (userIdx === -1 || userIdx !== correctIdx) {
        var nm = normalizeMistakeObject(q, defaultSubject, testName);
        if (nm) out.push(nm);
      }
    }
    return out;
  }

  function readLocalTrackerRecords() {
    try {
      var parsed = JSON.parse(localStorage.getItem(CONFIG.LOCAL_TRACKER_KEY) || 'null');
      if (Array.isArray(parsed)) return parsed;
      if (parsed && Array.isArray(parsed.records)) return parsed.records;
    } catch (e) {}
    return [];
  }

  function extractRecordTimestamp(rec) {
    if (rec && rec.timestamp) return Number(rec.timestamp) || 0;
    var m = String((rec && rec.id) || '').match(/^(?:att|rec)_(\d{10,})/i);
    return m ? parseInt(m[1], 10) : 0;
  }

  function syncLatestLocalAttempt(forceCheck) {
    if (Date.now() - lastDirectSubmitAt < 4000) return;
    try {
      var list = readLocalTrackerRecords();
      if (!list.length) return;
      var rec = list[list.length - 1];
      if (!rec || !rec.id) return;
      if (hasSyncedRecordId(rec.id)) return;

      var recTs = extractRecordTimestamp(rec);
      if (!forceCheck) {
        if (!/^(?:att|rec)_/i.test(String(rec.id))) return;
        if (recTs && (Date.now() - recTs > 20000)) return;
      }

      var scope = readPageQuestionsAndAnswers();
      var hostCfg = global.__CBT_HOST_CONFIG || {};
      var hostTitle = String(hostCfg.hostTitle || '').trim();
      var hostSubj = String(hostCfg.hostSubject || '').trim();
      var recChap = String(rec.chapter || '').trim();
      var testName = '';
      if (hostTitle) {
        testName = hostTitle;
      } else if (rec.testName || rec.testTitle) {
        testName = String(rec.testName || rec.testTitle).trim();
      } else if (scope.testName && (!recChap || /^all chapters/i.test(recChap))) {
        testName = scope.testName;
      } else if (scope.testName && recChap) {
        testName = scope.testName + ' — ' + recChap;
      } else {
        testName = recChap || document.title || 'CBT Mock';
      }

      var pathHint = (global.location && global.location.pathname) ? global.location.pathname : '';
      var subject = hostSubj
        ? (detectSubject([hostSubj]) !== 'GENERAL' ? detectSubject([hostSubj]) : hostSubj.toUpperCase())
        : detectSubject([pathHint, scope.testName || '', recChap, testName, document.title]);
      var mistakes = extractMistakesFromScope(subject, testName);

      submitAttempt({
        id: rec.id,
        attemptNo: rec.attemptNo || list.length,
        chapterAttempt: rec.chapterAttempt || 1,
        dayLabel: rec.dayLabel || 'Auto',
        testName: testName,
        subject: subject,
        right: rec.right !== undefined ? rec.right : (rec.correct || 0),
        wrong: rec.wrong || 0,
        attempted: rec.attempted,
        unattempted: rec.unattempted !== undefined ? rec.unattempted : (rec.skipped || 0),
        score: rec.score || 0,
        totalMarks: rec.totalMarks || rec.maxScore || rec.maxMarks || rec.totalQs || (scope.questions ? scope.questions.length : 0),
        accuracy: rec.accuracy,
        scorePct: rec.scorePct,
        timeSec: rec.timeSec || rec.timeTakenSec || 0,
        date: rec.date || todayIST(),
        mistakes: mistakes
      });
    } catch (e) {}
  }

  function patchLegacyArrayTracker() {
    // Prevents computer-16.html-style tests from crashing when shared localStorage holds { settings, records }
    try {
      if (typeof global.getAttempts === 'function' && !global.getAttempts.__cbtPatched) {
        var safeGet = function () {
          try {
            var raw = localStorage.getItem(CONFIG.LOCAL_TRACKER_KEY);
            if (!raw) return [];
            var p = JSON.parse(raw);
            if (Array.isArray(p)) return p;
            if (p && Array.isArray(p.records)) return p.records;
          } catch (e) {}
          return [];
        };
        safeGet.__cbtPatched = true;
        global.getAttempts = safeGet;
      }
      if (typeof global.saveAttempts === 'function' && !global.saveAttempts.__cbtPatched) {
        var safeSave = function (arr) {
          try {
            var raw = localStorage.getItem(CONFIG.LOCAL_TRACKER_KEY);
            var existing = raw ? JSON.parse(raw) : null;
            if (existing && !Array.isArray(existing) && typeof existing === 'object') {
              existing.records = Array.isArray(arr) ? arr : [];
              localStorage.setItem(CONFIG.LOCAL_TRACKER_KEY, JSON.stringify(existing));
            } else {
              localStorage.setItem(CONFIG.LOCAL_TRACKER_KEY, JSON.stringify({
                settings: { targetPct: 60, negMark: 1 / 3 },
                records: Array.isArray(arr) ? arr : []
              }));
            }
          } catch (e) {}
        };
        safeSave.__cbtPatched = true;
        global.saveAttempts = safeSave;
        if (typeof global.refreshStartBadge === 'function') {
          try { global.refreshStartBadge(); } catch (e) {}
        }
      }
    } catch (e) {}
  }

  function installAutoBridge() {
    patchLegacyArrayTracker();
    // 1. Wrap Master Template's submitTest() AND Computer Template's finalizeSubmit()
    ['submitTest', 'finalizeSubmit', 'finishTest'].forEach(function (fnName) {
      if (typeof global[fnName] === 'function' && !global[fnName].__cbtWrapped) {
        var orig = global[fnName];
        var wrapped = function () {
          var ret = orig.apply(this, arguments);
          setTimeout(function () { syncLatestLocalAttempt(true); }, 120);
          return ret;
        };
        wrapped.__cbtWrapped = true;
        global[fnName] = wrapped;
      }
    });

    // 2. Fallback: watch localStorage.setItem for sk_attarul_cbt_master_tracker_v1
    try {
      if (global.Storage && global.Storage.prototype && !global.Storage.prototype.setItem.__cbtWrapped) {
        var origSetItem = global.Storage.prototype.setItem;
        var wrappedSetItem = function (k, v) {
          var res = origSetItem.apply(this, arguments);
          if (k === CONFIG.LOCAL_TRACKER_KEY) {
            setTimeout(function () { syncLatestLocalAttempt(false); }, 150);
          }
          return res;
        };
        wrappedSetItem.__cbtWrapped = true;
        global.Storage.prototype.setItem = wrappedSetItem;
      }
    } catch (e) {}
  }

  global.CBTTracker = {
    version: '1.3',
    submitAttempt: submitAttempt,
    submitMistakeResults: submitMistakeResults,
    fetchMistakes: fetchMistakes,
    flushQueue: flushQueue,
    makeQKey: makeQKey,
    detectSubject: detectSubject,
    cleanRichText: cleanRichText
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      installAutoBridge();
      setTimeout(function () { flushQueue(true); }, 1500);
    });
  } else {
    installAutoBridge();
    setTimeout(function () { flushQueue(true); }, 1500);
  }
  global.addEventListener('load', installAutoBridge);
})(window);
