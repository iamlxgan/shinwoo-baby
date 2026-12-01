/* ============================================================
   차신우 · 육아 기록
   실시간 동기화: textdb.dev (부부 두 대가 같은 키를 봅니다)
   ============================================================ */
(function () {
  'use strict';

  var STORE_URL = 'https://textdb.dev/api/data/518109a3-c59b-4252-8891-e99d7e786b3a';
  var LS_KEY = 'shinwoo-baby-v1';
  var DAY = 86400000;
  var BIRTH_Y = 2026, BIRTH_M = 5, BIRTH_D = 22;

  /* ---------------- helpers ---------------- */
  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function startOfDay(ms) { var d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); }
  function ymd(ms) { var d = new Date(ms); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function parseYmd(s) { var p = String(s).split('-'); var d = new Date(+p[0], +p[1] - 1, +p[2]); d.setHours(0, 0, 0, 0); return d.getTime(); }
  function hhmm(ms) { var d = new Date(ms); return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function num(v) { var n = parseFloat(v); return isFinite(n) ? n : 0; }
  function trimNum(n) { return (Math.round(n * 10) / 10).toString(); }
  var WD = ['일', '월', '화', '수', '목', '금', '토'];

  function durText(ms) {
    var m = Math.max(0, Math.round(ms / 60000));
    var h = Math.floor(m / 60); m = m % 60;
    if (h > 0 && m > 0) return h + '시간 ' + m + '분';
    if (h > 0) return h + '시간';
    return m + '분';
  }
  function agoText(ms) {
    var diff = Date.now() - ms;
    if (diff < 45000) return '방금';
    var m = Math.floor(diff / 60000);
    if (m < 60) return m + '분 전';
    var h = Math.floor(m / 60), rm = m % 60;
    if (h < 24) return rm ? h + '시간 ' + rm + '분 전' : h + '시간 전';
    var d = Math.floor(h / 24);
    return d + '일 전';
  }
  function shortElapsed(ms) {
    var diff = Math.max(0, Date.now() - ms);
    var m = Math.floor(diff / 60000);
    if (m < 1) return '방금';
    if (m < 60) return m + '분';
    var h = Math.floor(m / 60), rm = m % 60;
    if (h < 24) return rm ? h + '시간 ' + rm + '분' : h + '시간';
    return Math.floor(h / 24) + '일';
  }

  /* ---------------- baby age ---------------- */
  function addMonths(y, m, d, add) {
    var t = new Date(y, m - 1 + add, d);
    return t.getTime();
  }
  function ageInfo() {
    var today = startOfDay(Date.now());
    var birth = new Date(BIRTH_Y, BIRTH_M - 1, BIRTH_D).getTime();
    var elapsed = Math.floor((today - birth) / DAY);
    var dday = elapsed + 1;
    var mo = 0;
    while (addMonths(BIRTH_Y, BIRTH_M, BIRTH_D, mo + 1) <= today) mo++;
    var days = Math.floor((today - addMonths(BIRTH_Y, BIRTH_M, BIRTH_D, mo)) / DAY) + 1;
    var weeks = Math.floor(dday / 7), wd = dday % 7;
    return {
      months: mo + '개월 ' + days + '일',
      dday: 'D+' + dday,
      weeks: weeks + '주 ' + wd + '일',
      elapsed: elapsed
    };
  }

  /* ---------------- state ---------------- */
  var state = { v: 1, records: [], growth: [], checks: {}, memo: { text: '', by: '', t: 0 }, seeded: false };

  var SEED_GROWTH = [
    { id: 'g20260731', date: '2026-07-31', weight: 6.0, height: 57.0, head: 41.0, t: 1700000000001 },
    { id: 'g20260808', date: '2026-08-08', weight: 6.6, height: 60.0, head: null, t: 1700000000002 },
    { id: 'g20260825', date: '2026-08-25', weight: 7.2, height: null, head: null, t: 1700000000003 }
  ];

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function loadLocal() {
    try {
      var raw = localStorage.getItem(LS_KEY);
      if (raw) {
        var s = JSON.parse(raw);
        if (s && typeof s === 'object') state = Object.assign(state, s);
      }
    } catch (e) { }
    if (!state.seeded) {
      state.seeded = true;
      SEED_GROWTH.forEach(function (g) {
        if (!state.growth.some(function (x) { return x.id === g.id; })) state.growth.push(Object.assign({}, g));
      });
    }
    if (!Array.isArray(state.records)) state.records = [];
    if (!Array.isArray(state.growth)) state.growth = [];
    if (!state.checks) state.checks = {};
    if (!state.memo) state.memo = { text: '', by: '', t: 0 };
  }
  function saveLocal() {
    try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch (e) { }
  }

  /* ---------------- sync ---------------- */
  var syncEl = null, syncLabel = null, syncDot = null;
  var pushing = false, dirty = false, pushTimer = null, pollTimer = null, lastOk = 0;

  function setSync(mode) {
    if (!syncEl) return;
    syncEl.classList.remove('ok', 'syncing', 'off');
    if (mode === 'ok') { syncEl.classList.add('ok'); syncLabel.textContent = '동기화됨'; }
    else if (mode === 'syncing') { syncEl.classList.add('syncing'); syncLabel.textContent = '동기화 중'; }
    else { syncEl.classList.add('off'); syncLabel.textContent = '오프라인'; }
  }

  function mergeState(remote) {
    if (!remote || typeof remote !== 'object' || Array.isArray(remote)) return { changed: false, remoteLacks: false };
    var changed = false, remoteLacks = false;

    ['records', 'growth'].forEach(function (key) {
      var remoteArr = Array.isArray(remote[key]) ? remote[key] : null;
      if (!remoteArr) return;
      var map = {}, order = [];
      (state[key] || []).forEach(function (r) { if (r && r.id) { map[r.id] = r; order.push(r.id); } });
      var next = [];
      var seen = {};
      remoteArr.forEach(function (r) {
        if (!r || !r.id) return;
        seen[r.id] = true;
        var cur = map[r.id];
        if (!cur) { next.push(r); changed = true; }
        else if ((r.t || 0) > (cur.t || 0)) { next.push(r); changed = true; }
        else { next.push(cur); if ((cur.t || 0) > (r.t || 0)) remoteLacks = true; }
      });
      order.forEach(function (id) {
        if (!seen[id]) { next.push(map[id]); remoteLacks = true; }
      });
      if (changed) state[key] = next;
    });

    if (remote.checks && typeof remote.checks === 'object') {
      Object.keys(remote.checks).forEach(function (k) {
        var rc = remote.checks[k] || {};
        var lc = state.checks[k] || { on: false, t: 0 };
        if ((rc.t || 0) > (lc.t || 0)) { state.checks[k] = rc; changed = true; }
        else if ((lc.t || 0) > (rc.t || 0)) remoteLacks = true;
      });
      Object.keys(state.checks).forEach(function (k) {
        if (!remote.checks[k]) remoteLacks = true;
      });
    } else {
      remoteLacks = true;
    }

    if (remote.memo && typeof remote.memo === 'object') {
      if ((remote.memo.t || 0) > (state.memo.t || 0)) { state.memo = remote.memo; changed = true; }
      else if ((state.memo.t || 0) > (remote.memo.t || 0)) remoteLacks = true;
    } else if (state.memo.t) remoteLacks = true;

    if (remote.seeded && !state.seeded) { state.seeded = true; changed = true; }

    return { changed: changed, remoteLacks: remoteLacks };
  }

  function pushRemote(attempt) {
    attempt = attempt || 0;
    if (pushing) return Promise.resolve();
    pushing = true;
    setSync('syncing');
    state.updatedAt = Date.now();
    return fetch(STORE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify(state),
      cache: 'no-store'
    }).then(function (r) {
      if (!r.ok) throw new Error('push ' + r.status);
      dirty = false; lastOk = Date.now(); setSync('ok');
      pushing = false;
    }).catch(function () {
      pushing = false;
      if (attempt < 3) {
        return new Promise(function (res) { setTimeout(res, 1400 * (attempt + 1)); })
          .then(function () { return pushRemote(attempt + 1); });
      }
      setSync('off');
    });
  }

  function schedulePush(delay) {
    clearTimeout(pushTimer);
    pushTimer = setTimeout(pushRemote, delay === undefined ? 500 : delay);
  }

  function markDirty(render) {
    dirty = true;
    saveLocal();
    if (render !== false) renderAll();
    schedulePush(450);
  }

  function pullRemote() {
    if (pushing) return Promise.resolve();
    return fetch(STORE_URL, { cache: 'no-store' }).then(function (r) {
      return r.text();
    }).then(function (txt) {
      var data = null;
      try { data = JSON.parse(txt); } catch (e) { data = null; }
      if (!data || (data && !Array.isArray(data.records) && data.test !== undefined)) {
        // 빈 저장소 → 지금 상태로 초기화
        schedulePush(200);
        setSync('syncing');
        return;
      }
      var res = mergeState(data);
      if (res.changed) { saveLocal(); renderAll(); }
      if (res.remoteLacks || dirty) schedulePush(400);
      else { lastOk = Date.now(); setSync('ok'); }
    }).catch(function () {
      setSync('off');
    });
  }

  /* ---------------- data selectors ---------------- */
  function live() { return state.records.filter(function (r) { return !r.del; }); }
  function latestOf(types) {
    var best = null;
    live().forEach(function (r) {
      if (types.indexOf(r.type) < 0) return;
      var at = r.type === 'sleep' ? r.at : r.at;
      if (!best || at > best.at) best = r;
    });
    return best;
  }
  function openSleep() {
    var best = null;
    live().forEach(function (r) {
      if (r.type !== 'sleep' || r.end) return;
      if (!best || r.at > best.at) best = r;
    });
    return best;
  }
  function upsert(rec) {
    var found = false;
    state.records = state.records.map(function (r) {
      if (r.id === rec.id) { found = true; return rec; }
      return r;
    });
    if (!found) state.records.push(rec);
    return rec;
  }
  function removeRecord(id) {
    state.records = state.records.map(function (r) {
      if (r.id === id) return Object.assign({}, r, { del: 1, t: Date.now() });
      return r;
    });
  }

  /* ---------------- character ---------------- */
  var charImgs = {}, heroBubble = null, heroFootText = null;
  var curChar = '';
  var feedLock = 0;

  function setChar(mode, bubble, foot) {
    if (heroBubble) {
      if (heroBubble.textContent !== bubble) heroBubble.textContent = bubble;
    }
    if (heroFootText && heroFootText.textContent !== foot) heroFootText.textContent = foot;
    if (curChar === mode) return;
    curChar = mode;
    Object.keys(charImgs).forEach(function (k) {
      var img = charImgs[k];
      if (!img) return;
      if (k === mode) {
        img.classList.add('on');
        img.classList.remove('pop');
        void img.offsetWidth;
        img.classList.add('pop');
      } else {
        img.classList.remove('on', 'pop');
      }
    });
  }

  function charRefresh() {
    var now = Date.now();
    if (now < feedLock) return;
    var sheet = currentSheet;
    if (sheet === 'feed' || sheet === 'bf' || sheet === 'formula' || sheet === 'food') {
      setChar('feed', '냠냠 맛있다!', '수유 기록 중');
      return;
    }
    var s = openSleep();
    if (s) {
      setChar('sleep', '코오 자는 중...', '잠든 지 ' + shortElapsed(s.at));
      return;
    }
    setChar('idle', '오늘도 기분 최고!', '평소 모습');
  }

  function flashFeed() {
    feedLock = Date.now() + 15000;
    setChar('feed', '냠냠 맛있다!', '방금 수유했어요');
    setTimeout(function () { charRefresh(); }, 15200);
  }

  /* ---------------- render: header ---------------- */
  function renderHeader() {
    var a = ageInfo();
    $('#ageMonths').textContent = a.months;
    $('#dday').textContent = a.dday;
    $('#ageWeeks').textContent = a.weeks;

    var m = state.memo || {};
    var t = $('#memoText'), meta = $('#memoMeta');
    if (m.text) {
      t.textContent = m.text;
      t.classList.remove('empty');
      meta.textContent = (m.by ? m.by + ' · ' : '') + agoText(m.t);
    } else {
      t.textContent = '탭해서 인수인계 메모를 남겨보세요';
      t.classList.add('empty');
      meta.textContent = '남기기';
    }
  }

  function calcAvgFeedGap() {
    var cutoff = Date.now() - 7 * DAY;
    var feeds = state.records.filter(function (r) {
      return !r.del && (r.type === 'bf' || r.type === 'formula' || r.type === 'food') && r.at >= cutoff;
    }).sort(function (a, b) { return a.at - b.at; });
    var gaps = [];
    for (var i = 1; i < feeds.length; i++) {
      var g = feeds[i].at - feeds[i - 1].at;
      if (g > 20 * 60000 && g < 10 * 3600000) gaps.push(g);
    }
    if (gaps.length < 2) return null;
    return gaps.reduce(function (a, b) { return a + b; }, 0) / gaps.length;
  }

  function renderHealthBanner() {
    var el = $('#healthAlertBanner');
    if (!el) return;
    var cutoff = Date.now() - 12 * 3600000;
    var lt = latestOf(['temp']), lm = latestOf(['med']);
    var parts = [];
    if (lt && lt.at >= cutoff && lt.c >= 38.0) {
      parts.push('체온 ' + trimNum(lt.c) + '°C (' + shortElapsed(lt.at) + ' 전)');
    }
    if (lm && lm.at >= cutoff) {
      var dname = lm.drug === 'ibuprofen' ? '이부프로펜' : '아세트아미노펜';
      parts.push(dname + ' ' + shortElapsed(lm.at) + ' 경과');
    }
    if (parts.length) {
      el.innerHTML = '<span>🌡️ ' + parts.join(' · ') + '</span><span style="opacity:.7;">확인 ›</span>';
      el.hidden = false;
    } else {
      el.hidden = true;
    }
  }

  /* ---------------- render: status cards ---------------- */
  function renderStatus() {
    var dia = latestOf(['diaper']);
    if (dia) {
      $('#diaperVal').textContent = shortElapsed(dia.at) + ' 전';
      $('#diaperSub').textContent = (dia.kind === 'wet' ? '소변' : dia.kind === 'dirty' ? '대변' : '혼합') + ' · ' + hhmm(dia.at);
    } else {
      $('#diaperVal').textContent = '—';
      $('#diaperSub').textContent = '기록 없음';
    }

    var feed = latestOf(['bf', 'formula', 'food']);
    if (feed) {
      $('#feedVal').textContent = shortElapsed(feed.at) + ' 전';
      var label = feed.type === 'bf' ? '모유 ' + (feed.min || 0) + '분'
        : feed.type === 'formula' ? '분유 ' + (feed.ml || 0) + 'ml'
          : '이유식 ' + (feed.ml || 0) + 'ml';
      var avgGap = calcAvgFeedGap();
      var nextTxt = avgGap ? ' · 다음 ' + hhmm(feed.at + avgGap) : '';
      $('#feedSub').textContent = label + ' · ' + hhmm(feed.at) + nextTxt;
    } else {
      $('#feedVal').textContent = '—';
      $('#feedSub').textContent = '기록 없음';
    }
    renderHealthBanner();

    var s = openSleep(), lastSleep = latestOf(['sleep']), card = $('#statSleep');
    if (s) {
      card.classList.add('live');
      $('#sleepVal').textContent = '자는 중';
      $('#sleepSub').textContent = shortElapsed(s.at) + '째 · ' + hhmm(s.at) + ' 시작';
    } else {
      card.classList.remove('live');
      if (lastSleep && lastSleep.end) {
        $('#sleepVal').textContent = shortElapsed(lastSleep.end) + ' 전';
        $('#sleepSub').textContent = '깸 · ' + hhmm(lastSleep.end) + ' (' + durText(lastSleep.end - lastSleep.at) + ')';
      } else {
        $('#sleepVal').textContent = '—';
        $('#sleepSub').textContent = '기록 없음';
      }
    }
    renderSleepBtn();
  }

  function renderSleepBtn() {
    var btn = $('#quickSleepBtn'), lbl = $('#quickSleepLabel');
    if (!btn || !lbl) return;
    var s = openSleep();
    if (s) {
      btn.classList.add('sleeping');
      lbl.textContent = '수면 중 · ' + shortElapsed(s.at);
    } else {
      btn.classList.remove('sleeping');
      lbl.textContent = '수면';
    }
  }

  /* ---------------- render: day ---------------- */
  var curDay = startOfDay(Date.now());

  function daySummary(dayStart) {
    var dayEnd = dayStart + DAY, now = Date.now();
    var out = { sleep: 0, formula: 0, bf: 0, food: 0, diaper: 0, wet: 0, dirty: 0, feeds: 0, sleepCount: 0 };
    live().forEach(function (r) {
      if (r.type === 'sleep') {
        var st = Math.max(r.at, dayStart);
        var en = Math.min(r.end || now, dayEnd);
        if (en > st) { out.sleep += en - st; out.sleepCount++; }
        return;
      }
      if (r.at < dayStart || r.at >= dayEnd) return;
      if (r.type === 'formula') { out.formula += num(r.ml); out.feeds++; }
      else if (r.type === 'bf') { out.bf += num(r.min); out.feeds++; }
      else if (r.type === 'food') { out.food += num(r.ml); out.feeds++; }
      else if (r.type === 'diaper') {
        out.diaper++;
        if (r.kind === 'wet') out.wet++;
        else if (r.kind === 'dirty') out.dirty++;
      }
    });
    return out;
  }

  function recordTitle(r) {
    switch (r.type) {
      case 'bf': return ['모유', (r.side === 'R' ? '오른쪽 ' : r.side === 'both' ? '양쪽 ' : '왼쪽 ') + (r.min || 0) + '분', 'bf'];
      case 'formula': return ['분유', (r.ml || 0) + 'ml', 'formula'];
      case 'food': {
        var fparts = [];
        if (r.menu) fparts.push(r.menu);
        fparts.push((r.ml || 0) + 'ml');
        if (r.newIng) fparts.push('새 재료');
        if (r.reaction === 'ok') fparts.push('괜찮음');
        else if (r.reaction === 'rash') fparts.push('붉음');
        else if (r.reaction === 'refuse') fparts.push('거부');
        return ['이유식', fparts.join(' · '), 'food'];
      }
      case 'diaper': return ['기저귀', r.kind === 'wet' ? '소변' : r.kind === 'dirty' ? '대변' : '혼합', 'diaper'];
      case 'sleep': return ['수면', r.end ? durText(r.end - r.at) + ' 잠' : '자는 중 · ' + shortElapsed(r.at) + '째', 'sleep'];
      case 'temp': return ['체온', trimNum(r.c) + '°C', 'temp'];
      case 'med': return ['해열제', r.drug === 'ibuprofen' ? '이부프로펜' : '아세트아미노펜', 'med'];
    }
    return ['기록', '', 'diaper'];
  }

  function renderDay() {
    var today = startOfDay(Date.now());
    var isToday = curDay === today;
    var nextBtn = $('#nextDay');
    if (curDay >= today) { nextBtn.disabled = true; } else { nextBtn.disabled = false; }
    var dp = $('#dayPicker');
    if (dp) { dp.max = ymd(today); dp.value = ymd(curDay); }

    var d = new Date(curDay);
    var lbl = $('#dayLabel');
    if (isToday) lbl.innerHTML = '오늘 <small>' + (d.getMonth() + 1) + '.' + d.getDate() + ' (' + WD[d.getDay()] + ')</small>';
    else if (curDay === today - DAY) lbl.innerHTML = '어제 <small>' + (d.getMonth() + 1) + '.' + d.getDate() + ' (' + WD[d.getDay()] + ')</small>';
    else lbl.innerHTML = (d.getMonth() + 1) + '월 ' + d.getDate() + '일 <small>(' + WD[d.getDay()] + ')</small>';

    var sum = daySummary(curDay);
    $('#sumSleep').textContent = sum.sleep > 0 ? durText(sum.sleep) : '0분';
    var feedParts = [];
    if (sum.formula > 0) feedParts.push('분유 ' + Math.round(sum.formula) + 'ml');
    if (sum.bf > 0) feedParts.push('모유 ' + Math.round(sum.bf) + '분');
    if (sum.food > 0) feedParts.push('이유식 ' + Math.round(sum.food) + 'ml');
    $('#sumFeed').textContent = feedParts[0] || '0ml';
    $('#sumFeedSub').textContent = feedParts.length > 1 ? feedParts.slice(1).join(' · ') : (sum.feeds ? sum.feeds + '회 수유' : '기록 없음');
    $('#sumDiaper').textContent = sum.diaper + '회';

    var dayEnd = curDay + DAY;
    var items = live().filter(function (r) {
      if (r.type === 'sleep') {
        var en = r.end || Date.now();
        return r.at < dayEnd && en > curDay;
      }
      return r.at >= curDay && r.at < dayEnd;
    }).sort(function (a, b) { return b.at - a.at; });

    var tl = $('#timeline');
    if (!items.length) {
      tl.innerHTML = '<li class="tl-empty"><b>' + (isToday ? '오늘 기록이 아직 없어요' : '이 날은 기록이 없어요') +
        '</b><span>위 버튼으로 한 번만 눌러도 바로 남습니다.</span></li>';
      return;
    }
    tl.innerHTML = items.map(function (r) {
      var t = recordTitle(r);
      return '<li><button class="tl-item t-' + t[2] + '" data-rec="' + r.id + '">' +
        '<span class="tl-ico"><svg viewBox="0 0 24 24"><use href="#i-' + iconFor(t[2]) + '"/></svg></span>' +
        '<span class="tl-body"><span class="tl-title"><b>' + esc(t[0]) + '</b></span>' +
        '<span class="tl-detail">' + esc(t[1]) + '</span></span>' +
        '<span class="tl-time">' + hhmm(r.at) + '</span>' +
        '</button></li>';
    }).join('');
  }

  function iconFor(kind) {
    return { bf: 'bf', formula: 'formula', food: 'food', diaper: 'diaper', sleep: 'moon', temp: 'thermo', med: 'thermo' }[kind] || 'baby';
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  /* ---------------- render: patterns ---------------- */
  function last7() {
    var today = startOfDay(Date.now());
    var days = [];
    for (var i = 6; i >= 0; i--) {
      var st = today - i * DAY;
      var s = daySummary(st);
      var d = new Date(st);
      days.push({
        start: st,
        label: WD[d.getDay()],
        isToday: st === today,
        formula: s.formula, bf: s.bf, food: s.food,
        sleepH: s.sleep / 3600000,
        diaper: s.diaper,
        feeds: s.feeds
      });
    }
    return days;
  }

  function barChart(el, days, pick, fmt, cls, withSub) {
    var max = 0;
    days.forEach(function (d) { var v = pick(d); if (v > max) max = v; });
    if (max <= 0) max = 1;
    var html = '<div class="chart-grid"></div><div class="bars">';
    days.forEach(function (d) {
      var v = pick(d);
      var h = v > 0 ? Math.max(4, Math.round(v / max * 100)) : 2;
      html += '<div class="barcol">' +
        (v > 0 ? '<span class="barval">' + fmt(v) + '</span>' : '') +
        '<div class="bar ' + (cls || '') + (d.isToday ? ' today' : '') + '" style="height:' + h + '%"></div>' +
        '<span class="barlab' + (d.isToday ? ' today' : '') + '">' + d.label + '</span>' +
        (withSub && d.bf > 0 ? '<span class="barsub">' + Math.round(d.bf) + '분</span>' : '') +
        '</div>';
    });
    html += '</div>';
    el.innerHTML = html;
  }

  function renderPatterns() {
    var days = last7();
    var feedEl = $('#chartFeed');
    feedEl.style.height = '170px';
    feedEl.style.marginBottom = '16px';
    barChart(feedEl, days, function (d) { return d.formula; }, function (v) { return Math.round(v); }, '', true);
    barChart($('#chartSleep'), days, function (d) { return d.sleepH; }, function (v) { return v.toFixed(1); }, 'g', false);
    barChart($('#chartDiaper'), days, function (d) { return d.diaper; }, function (v) { return Math.round(v); }, 'k', false);

    var n = days.filter(function (d) { return d.feeds > 0 || d.sleepH > 0 || d.diaper > 0; }).length || 1;
    var sumF = 0, sumBf = 0, sumS = 0, sumD = 0;
    days.forEach(function (d) { sumF += d.formula; sumBf += d.bf; sumS += d.sleepH; sumD += d.diaper; });

    $('#avgFormula').textContent = Math.round(sumF / n) + 'ml';
    $('#avgBf').textContent = '모유 ' + Math.round(sumBf / n) + '분';
    $('#avgSleep').textContent = (sumS / n).toFixed(1) + '시간';
    $('#avgSleepSub').textContent = '하루 합계';
    $('#avgDiaper').textContent = (sumD / n).toFixed(1) + '회';
    $('#avgDiaperSub').textContent = '하루 평균';

    // 수유 간격
    var feeds = live().filter(function (r) { return r.type === 'bf' || r.type === 'formula'; })
      .sort(function (a, b) { return a.at - b.at; });
    var gaps = [];
    for (var i = 1; i < feeds.length; i++) {
      var g = feeds[i].at - feeds[i - 1].at;
      if (g > 20 * 60000 && g < 10 * 3600000) gaps.push(g);
    }
    var box = $('#feedInterval');
    if (gaps.length >= 2) {
      var avg = gaps.reduce(function (a, b) { return a + b; }, 0) / gaps.length;
      box.innerHTML = '최근 수유 간격은 평균 <b>' + durText(avg) + '</b>예요. ' +
        '가장 짧았던 간격은 <b>' + durText(Math.min.apply(null, gaps)) + '</b>, 가장 길었던 간격은 <b>' +
        durText(Math.max.apply(null, gaps)) + '</b>입니다.';
    } else {
      box.textContent = '기록이 쌓이면 평균 수유 간격을 보여드려요.';
    }
  }

  /* ---------------- render: growth ---------------- */
  function growthList() {
    return state.growth.filter(function (g) { return !g.del; })
      .sort(function (a, b) { return a.date < b.date ? 1 : -1; });
  }

  function renderGrowth() {
    var list = growthList();
    var last = list[0], prev = list[1];
    function latestVal(key) {
      for (var i = 0; i < list.length; i++) { if (list[i][key]) return trimNum(list[i][key]); }
      return '—';
    }
    $('#gWeight').textContent = latestVal('weight');
    $('#gHeight').textContent = latestVal('height');
    $('#gHead').textContent = latestVal('head');
    var delta = '';
    if (last && prev && last.weight && prev.weight) {
      var diff = last.weight - prev.weight;
      delta = (diff > 0 ? '+' : '') + trimNum(diff) + ' kg';
    }
    $('#gWeightDelta').textContent = delta;
    $('#growthSub').textContent = last ? '최근 기록 ' + last.date.replace(/-/g, '.') : '몸무게·키·머리둘레 기록';

    var el = $('#growthList');
    if (!list.length) {
      el.innerHTML = '<li class="tl-empty" style="box-shadow:none;padding:18px 0"><b>기록이 없어요</b><span>오른쪽 추가 버튼으로 남겨보세요.</span></li>';
    } else {
      el.innerHTML = list.map(function (g) {
        var parts = [];
        parts.push(g.weight ? '<span>' + trimNum(g.weight) + '<i>kg</i></span>' : '<span class="muted">— kg</span>');
        parts.push(g.height ? '<span>' + trimNum(g.height) + '<i>cm</i></span>' : '<span class="muted">— cm</span>');
        parts.push(g.head ? '<span>' + trimNum(g.head) + '<i>cm</i></span>' : '<span class="muted">— cm</span>');
        var d = parseYmd(g.date);
        var dd = new Date(d);
        return '<li class="grow-item" data-date="' + g.date + '"><span class="grow-date">' + (dd.getFullYear() + '.' + pad(dd.getMonth() + 1) + '.' + pad(dd.getDate())).slice(2) +
          '<small>' + (dd.getMonth() + 1) + '/' + dd.getDate() + ' (' + WD[dd.getDay()] + ')</small></span>' +
          '<span class="grow-vals">' + parts.join('') + '</span></li>';
      }).join('');
    }
    renderSpark(list);
  }

  function renderSpark(list) {
    var el = $('#growthChart');
    var pts = list.slice().reverse().filter(function (g) { return g.weight; });
    if (pts.length < 2) {
      el.innerHTML = '<p style="font-size:11.5px;color:#8E8E93;text-align:center;padding:14px 0 10px">기록이 2개 이상이면 몸무게 변화를 그래프로 보여드려요</p>';
      return;
    }
    var W = 320, H = 84, pl = 6, pr = 6, pt = 12, pb = 16;
    var vals = pts.map(function (g) { return num(g.weight); });
    var min = Math.min.apply(null, vals), max = Math.max.apply(null, vals);
    if (max - min < 0.5) { max += 0.25; min -= 0.25; }
    var span = max - min;
    var xs = pts.map(function (g, i) { return pl + (W - pl - pr) * (pts.length === 1 ? 0.5 : i / (pts.length - 1)); });
    var ys = vals.map(function (v) { return pt + (H - pt - pb) * (1 - (v - min) / span); });
    var line = xs.map(function (x, i) { return (i ? 'L' : 'M') + x.toFixed(1) + ' ' + ys[i].toFixed(1); }).join(' ');
    var area = line + ' L' + xs[xs.length - 1].toFixed(1) + ' ' + (H - pb) + ' L' + xs[0].toFixed(1) + ' ' + (H - pb) + ' Z';
    var dots = xs.map(function (x, i) {
      return '<circle cx="' + x.toFixed(1) + '" cy="' + ys[i].toFixed(1) + '" r="' + (i === xs.length - 1 ? 3.6 : 2.6) +
        '" fill="#fff" stroke="#0A84FF" stroke-width="2"/>';
    }).join('');
    var lastX = xs[xs.length - 1], lastY = ys[ys.length - 1];
    el.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" role="img" aria-label="몸무게 변화">' +
      '<defs><linearGradient id="gg" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0%" stop-color="#0A84FF" stop-opacity=".18"/><stop offset="100%" stop-color="#0A84FF" stop-opacity="0"/>' +
      '</linearGradient></defs>' +
      '<path d="' + area + '" fill="url(#gg)"/>' +
      '<path d="' + line + '" fill="none" stroke="#0A84FF" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>' +
      dots +
      '<text x="' + (lastX - 5) + '" y="' + Math.max(11, lastY - 8) + '" font-size="10" font-weight="700" fill="#0A84FF" text-anchor="end">' +
      trimNum(vals[vals.length - 1]) + 'kg</text>' +
      '</svg>';
  }

  /* ---------------- render: checklists ---------------- */
  var VACC = [
    { g: 'past', id: 'hepb1', n: 'B형간염 1차', d: '출생 직후' },
    { g: 'past', id: 'bcg', n: 'BCG (결핵)', d: '출생 4주 이내' },
    { g: 'past', id: 'hepb2', n: 'B형간염 2차', d: '생후 1개월' },
    { g: 'past', id: 'dtap1', n: 'DTaP 1차', d: '생후 2개월' },
    { g: 'past', id: 'ipv1', n: 'IPV (소아마비) 1차', d: '생후 2개월' },
    { g: 'past', id: 'hib1', n: 'Hib 1차', d: '생후 2개월' },
    { g: 'past', id: 'pcv1', n: '폐렴구균 1차', d: '생후 2개월' },
    { g: 'past', id: 'rota1', n: '로타바이러스 1차', d: '생후 2개월 (경구)' },
    { g: 'past', id: 'dtap2', n: 'DTaP 2차', d: '생후 4개월' },
    { g: 'past', id: 'ipv2', n: 'IPV 2차', d: '생후 4개월' },
    { g: 'past', id: 'hib2', n: 'Hib 2차', d: '생후 4개월' },
    { g: 'past', id: 'pcv2', n: '폐렴구균 2차', d: '생후 4개월' },
    { g: 'past', id: 'rota2', n: '로타바이러스 2차', d: '생후 4개월' },

    { g: 'now', id: 'hepb3', n: 'B형간염 3차', d: '생후 6개월', w: '6개월' },
    { g: 'now', id: 'dtap3', n: 'DTaP 3차', d: '생후 6개월', w: '6개월' },
    { g: 'now', id: 'ipv3', n: 'IPV 3차', d: '생후 6~18개월', w: '6개월' },
    { g: 'now', id: 'hib3', n: 'Hib 3차', d: '생후 6개월', w: '6개월' },
    { g: 'now', id: 'pcv3', n: '폐렴구균 3차', d: '생후 6개월', w: '6개월' },
    { g: 'now', id: 'rota3', n: '로타바이러스 3차', d: '생후 6개월 (경구)', w: '6개월' },
    { g: 'now', id: 'flu1', n: '인플루엔자 1차', d: '생후 6개월부터 · 4주 간격 2회', w: '지금' },
    { g: 'now', id: 'flu2', n: '인플루엔자 2차', d: '1차 접종 4주 후', w: '4주 후' },

    { g: 'next', id: 'hib4', n: 'Hib 4차', d: '생후 12~15개월', w: '12개월' },
    { g: 'next', id: 'pcv4', n: '폐렴구균 4차', d: '생후 12~15개월', w: '12개월' },
    { g: 'next', id: 'mmr1', n: 'MMR 1차', d: '생후 12~15개월', w: '12개월' },
    { g: 'next', id: 'var1', n: '수두 1차', d: '생후 12~15개월', w: '12개월' },
    { g: 'next', id: 'hepa1', n: 'A형간염 1차', d: '생후 12~23개월', w: '12개월' },
    { g: 'next', id: 'je1', n: '일본뇌염 1차', d: '생후 12~23개월', w: '12개월' },
    { g: 'next', id: 'dtap4', n: 'DTaP 4차', d: '생후 15~18개월', w: '15개월' }
  ];

  var CHECKUPS = [
    { id: 'hc1', n: '1차 영유아 건강검진', d: '출생 ~ 생후 14일' },
    { id: 'hc2', n: '2차 영유아 건강검진', d: '생후 4~6개월', w: '지금' },
    { id: 'hc3', n: '3차 영유아 건강검진', d: '생후 9~12개월', w: '9개월' },
    { id: 'hc4', n: '4차 영유아 건강검진', d: '생후 18~24개월', w: '18개월' }
  ];

  var pastOpen = false;

  function checkItem(it, now) {
    var c = state.checks[it.id] || {};
    var done = !!c.on;
    return '<button class="cl-item' + (done ? ' done' : '') + (it.w === '지금' ? ' now' : '') + '" data-check="' + it.id + '">' +
      '<span class="cl-check"><svg viewBox="0 0 24 24"><use href="#i-check"/></svg></span>' +
      '<span class="cl-body"><span class="cl-name">' + esc(it.n) + '</span><span class="cl-due">' + esc(it.d) + '</span></span>' +
      (it.w ? '<span class="cl-when">' + (done ? '완료' : esc(it.w)) + '</span>' : '') +
      '</button>';
  }

  function renderChecks() {
    var el = $('#vaccList');
    var groups = { past: [], now: [], next: [] };
    VACC.forEach(function (v) { groups[v.g].push(v); });

    var html = '';
    var pastDone = groups.past.filter(function (v) { return (state.checks[v.id] || {}).on; }).length;
    html += '<div class="cl-group"><button class="cl-grouphead" id="pastToggle" style="width:100%;text-align:left">지난 접종 시기 · ' +
      pastDone + '/' + groups.past.length + ' 완료 <span style="margin-left:auto;color:#8E8E93">' + (pastOpen ? '접기' : '보기') + '</span></button>';
    if (pastOpen) {
      html += groups.past.map(function (v) { return checkItem(v); }).join('');
    }
    html += '</div>';

    html += '<div class="cl-group"><div class="cl-grouphead">지금 챙길 시기 <span class="cl-badge">6개월</span></div>' +
      groups.now.map(function (v) { return checkItem(v); }).join('') + '</div>';

    html += '<div class="cl-group"><div class="cl-grouphead">다음 시기 <span class="cl-badge soon">12개월 이후</span></div>' +
      groups.next.map(function (v) { return checkItem(v); }).join('') + '</div>';

    el.innerHTML = html;

    var doneAll = VACC.filter(function (v) { return (state.checks[v.id] || {}).on; }).length;
    $('#vaccProgress').textContent = doneAll + ' / ' + VACC.length;

    var ce = $('#checkupList');
    ce.innerHTML = CHECKUPS.map(function (c) { return checkItem(c); }).join('');
    var cdone = CHECKUPS.filter(function (c) { return (state.checks[c.id] || {}).on; }).length;
    $('#checkupProgress').textContent = cdone + ' / ' + CHECKUPS.length;
  }

  /* ---------------- render all ---------------- */
  function renderAll() {
    renderHeader();
    renderStatus();
    renderDay();
    renderPatterns();
    renderGrowth();
    renderChecks();
    charRefresh();
  }

  /* ---------------- sheets ---------------- */
  var currentSheet = null;
  var editing = null;
  var sheetDate = startOfDay(Date.now());
  var bfState = { side: 'L', min: 10, timer: null, started: 0, elapsed: 0 };
  var tempVal = 37.0;

  var LAST_FEED_KEY = 'shinwoo-last-feed';
  function updateRangeFill(el) {
    if (!el) return;
    var min = +el.min || 0;
    var max = +el.max || 100;
    var pct = Math.max(0, Math.min(100, ((+el.value - min) / (max - min)) * 100));
    el.style.setProperty('--pct', pct + '%');
  }
  function switchFeedTab(tab) {
    $$('#feedTabs .segbtn').forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-feed-tab') === tab); });
    $$('#sheet-feed .feed-panel').forEach(function (p) { p.hidden = p.getAttribute('data-feed-panel') !== tab; });
    if (tab !== 'bf') stopBfTimer(true);
  }

  var G_META = {
    weight: { label: '몸무게', unit: 'kg', min: 3, max: 15, step: 0.1, ticks: ['3', '7', '11', '15kg'] },
    height: { label: '키', unit: 'cm', min: 45, max: 90, step: 0.5, ticks: ['45', '60', '75', '90cm'] },
    head: { label: '머리둘레', unit: 'cm', min: 32, max: 52, step: 0.5, ticks: ['32', '39', '45', '52cm'] }
  };
  var gDraft = { weight: null, height: null, head: null };
  var gDefaults = { weight: 7.2, height: 60.0, head: 41.0 };
  var gActiveMetric = 'weight';

  function renderGrowthTabs() {
    $('#gTabValWeight').textContent = gDraft.weight !== null ? trimNum(gDraft.weight) + 'kg' : '—';
    $('#gTabValHeight').textContent = gDraft.height !== null ? trimNum(gDraft.height) + 'cm' : '—';
    $('#gTabValHead').textContent = gDraft.head !== null ? trimNum(gDraft.head) + 'cm' : '—';
    $$('#gMetricTabs .tri').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-gmetric') === gActiveMetric);
    });
  }

  function selectGrowthMetric(metric, keepNull) {
    gActiveMetric = metric;
    var meta = G_META[metric];
    if (!keepNull && gDraft[metric] === null) {
      gDraft[metric] = gDefaults[metric];
    }
    var val = gDraft[metric];
    var r = $('#gRange');
    r.min = meta.min; r.max = meta.max; r.step = meta.step;
    r.value = val !== null ? val : gDefaults[metric];
    updateRangeFill(r);
    $('#gEditorLabel').textContent = meta.label;
    $('#gActiveNum').textContent = val !== null ? trimNum(val) : '—';
    $('#gActiveUnit').textContent = val !== null ? meta.unit : '';
    $('#gClearMetric').hidden = (val === null);
    $('#gRangeTicks').innerHTML = meta.ticks.map(function (t) { return '<span>' + t + '</span>'; }).join('');
    renderGrowthTabs();
  }

  function openSheet(name, opts) {
    opts = opts || {};
    if (name === 'bf' || name === 'formula' || name === 'food') {
      opts.feedTab = name;
      name = 'feed';
    }
    currentSheet = name;
    editing = opts.rec || null;
    var el = $('[data-sheet="' + name + '"]');
    if (!el) return;
    $$('.sheet').forEach(function (s) { s.classList.remove('on'); });
    $$('.delete[data-delete]').forEach(function (b) { b.hidden = true; });
    var delBtn = $('.delete[data-delete]', el);
    if (delBtn) delBtn.hidden = !editing;

    sheetDate = editing ? startOfDay(editing.at) : curDay;
    var now = new Date();
    var defTime = hhmm(Date.now());

    if (name === 'feed') {
      var activeTab = editing ? editing.type : (opts.feedTab || localStorage.getItem(LAST_FEED_KEY) || 'formula');
      if (['formula', 'bf', 'food'].indexOf(activeTab) < 0) activeTab = 'formula';
      switchFeedTab(activeTab);

      // formula
      var ml = (editing && editing.type === 'formula') ? num(editing.ml) : 120;
      $('#formulaRange').value = Math.min(300, ml);
      updateRangeFill($('#formulaRange'));
      $('#formulaMl').textContent = ml;
      $('#formulaTime').value = (editing && editing.type === 'formula') ? hhmm(editing.at) : defTime;
      var lastF = latestOf(['formula']);
      $('#formulaHint').textContent = lastF ? '이전 ' + (lastF.ml || 0) + 'ml · ' + hhmm(lastF.at) : '';

      // bf
      bfState.side = (editing && editing.type === 'bf') ? (editing.side || 'L') : 'L';
      bfState.min = (editing && editing.type === 'bf') ? num(editing.min) : 10;
      stopBfTimer(true);
      $$('#bfSide .segbtn').forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-side') === bfState.side); });
      $$('#bfChips .chip').forEach(function (b) { b.classList.toggle('active', +b.getAttribute('data-min') === bfState.min); });
      $('#bfMinVal').textContent = bfState.min + '분';
      $('#bfTime').value = (editing && editing.type === 'bf') ? hhmm(editing.at) : defTime;

      // food
      var fml = (editing && editing.type === 'food') ? num(editing.ml) : 60;
      $('#foodMenu').value = (editing && editing.type === 'food') ? (editing.menu || '') : '';
      $('#foodRange').value = Math.min(200, fml);
      updateRangeFill($('#foodRange'));
      $('#foodMl').textContent = fml;
      $('#foodTime').value = (editing && editing.type === 'food') ? hhmm(editing.at) : defTime;
      foodNewIng = !!(editing && editing.type === 'food' && editing.newIng);
      foodReaction = (editing && editing.type === 'food' && editing.reaction) ? editing.reaction : '';
      $('#foodNewBtn').classList.toggle('active', foodNewIng);
      $$('#foodReactChips [data-react]').forEach(function (b) {
        b.classList.toggle('active', b.getAttribute('data-react') === foodReaction);
      });
    } else if (name === 'diaper') {
      $$('#sheet-diaper .tri').forEach(function (b) {
        b.classList.toggle('active', editing && b.getAttribute('data-kind') === editing.kind);
      });
      $('#diaperTime').value = editing ? hhmm(editing.at) : defTime;
      $('#diaperSave').hidden = !editing;
      $('#diaperHint').textContent = editing ? '종류를 고르고 수정 저장을 누르세요' : '종류를 누르면 바로 기록돼요';
    } else if (name === 'sleep') {
      var open = editing ? (!editing.end ? editing : null) : openSleep();
      $('#sleepStart').value = editing ? hhmm(editing.at) : defTime;
      $('#sleepEnd').value = editing && editing.end ? hhmm(editing.end) : '';
      updateSleepSheet();
    } else if (name === 'health') {
      var lt = latestOf(['temp']);
      $('#tempHint').textContent = lt ? '최근 ' + trimNum(lt.c) + '°C · ' + agoText(lt.at) : '최근 기록 없음';
      $('#tempVal').textContent = trimNum(tempVal);
    } else if (name === 'memo') {
      var m = state.memo || {};
      $('#memoInput').value = m.text || '';
      $$('#memoWho .segbtn').forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-who') === (m.by || '엄마')); });
    } else if (name === 'growth') {
      $('#growthTitle').textContent = editing ? '성장 기록 수정' : '성장 기록 추가';
      $('#gDate').value = editing ? editing.date : ymd(Date.now());
      var latestG = state.growth.filter(function (g) { return !g.del; }).sort(function (a, b) { return a.date < b.date ? 1 : -1; });
      var defW = null, defH = null, defHd = null;
      latestG.forEach(function (g) {
        if (defW === null && g.weight) defW = g.weight;
        if (defH === null && g.height) defH = g.height;
        if (defHd === null && g.head) defHd = g.head;
      });
      gDefaults.weight = defW || 7.2;
      gDefaults.height = defH || 60.0;
      gDefaults.head = defHd || 41.0;

      if (editing) {
        gDraft = {
          weight: editing.weight ? num(editing.weight) : null,
          height: editing.height ? num(editing.height) : null,
          head: editing.head ? num(editing.head) : null
        };
      } else {
        gDraft = { weight: gDefaults.weight, height: null, head: null };
      }
      var firstMetric = gDraft.weight !== null ? 'weight' : (gDraft.height !== null ? 'height' : (gDraft.head !== null ? 'head' : 'weight'));
      selectGrowthMetric(firstMetric, true);
      $('#growthDelete').hidden = !editing;
    }

    el.classList.add('on');
    $('#backdrop').classList.add('on');
    document.body.style.overflow = 'hidden';
    charRefresh();
  }

  function closeSheet() {
    currentSheet = null;
    editing = null;
    stopBfTimer(true);
    $$('.sheet').forEach(function (s) { s.classList.remove('on'); });
    $('#backdrop').classList.remove('on');
    document.body.style.overflow = '';
    charRefresh();
  }

  function atFromTime(timeStr) {
    var base = new Date(sheetDate);
    var p = String(timeStr || '').split(':');
    var h = +p[0] || 0, m = +p[1] || 0;
    base.setHours(h, m, 0, 0);
    return base.getTime();
  }

  /* ---------------- toasts ---------------- */
  var toastTimer = null;
  function toast(msg, actionLabel, actionFn) {
    var el = $('#toast');
    el.innerHTML = '<span>' + esc(msg) + '</span>' + (actionLabel ? '<button id="toastAct">' + esc(actionLabel) + '</button>' : '');
    el.classList.add('on');
    if (actionLabel) {
      $('#toastAct').onclick = function () {
        el.classList.remove('on');
        actionFn();
      };
    }
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('on'); }, 3200);
  }

  /* ---------------- actions: records ---------------- */
  function saveRec(rec, msg) {
    upsert(rec);
    state.updatedAt = Date.now();
    markDirty();
    closeSheet();
    toast(msg);
  }

  function recordBF() {
    var rec = editing ? Object.assign({}, editing) : { id: uid(), type: 'bf', at: 0 };
    rec.type = 'bf';
    rec.side = bfState.side;
    rec.min = Math.max(1, Math.round(bfState.min));
    rec.at = atFromTime($('#bfTime').value);
    rec.t = Date.now();
    try { localStorage.setItem(LAST_FEED_KEY, 'bf'); } catch (e) { }
    saveRec(rec, '모유 ' + rec.min + '분 기록');
    flashFeed();
  }

  function recordFormula() {
    var ml = Math.max(0, num($('#formulaRange').value));
    if (!ml) { toast('먹은 양을 입력해주세요'); return; }
    var rec = editing ? Object.assign({}, editing) : { id: uid(), type: 'formula', at: 0 };
    rec.type = 'formula'; rec.ml = ml;
    rec.at = atFromTime($('#formulaTime').value);
    rec.t = Date.now();
    try { localStorage.setItem(LAST_FEED_KEY, 'formula'); } catch (e) { }
    saveRec(rec, '분유 ' + ml + 'ml 기록');
    flashFeed();
  }

  var foodNewIng = false, foodReaction = '';

  function recordFood() {
    var ml = Math.max(0, num($('#foodRange').value));
    var menu = $('#foodMenu').value.trim();
    var rec = editing ? Object.assign({}, editing) : { id: uid(), type: 'food', at: 0 };
    rec.type = 'food'; rec.ml = ml; rec.menu = menu;
    rec.newIng = foodNewIng;
    rec.reaction = foodReaction;
    rec.at = atFromTime($('#foodTime').value);
    rec.t = Date.now();
    try { localStorage.setItem(LAST_FEED_KEY, 'food'); } catch (e) { }
    saveRec(rec, '이유식 기록');
    flashFeed();
  }

  function recordDiaper(kind) {
    if (!kind) { toast('소변·대변을 선택해주세요'); return; }
    var rec = editing ? Object.assign({}, editing) : { id: uid(), type: 'diaper', at: 0 };
    rec.type = 'diaper'; rec.kind = kind;
    rec.at = atFromTime($('#diaperTime').value);
    rec.t = Date.now();
    saveRec(rec, '기저귀 ' + (kind === 'wet' ? '소변' : kind === 'dirty' ? '대변' : '혼합') + ' 기록');
  }

  function toggleSleep() {
    var open = openSleep();
    if (open) {
      var rec = Object.assign({}, open, { end: Date.now(), t: Date.now() });
      upsert(rec);
      state.updatedAt = Date.now();
      markDirty();
      toast('기상 기록 · ' + durText(rec.end - rec.at) + ' 잤어요');
    } else {
      var nrec = { id: uid(), type: 'sleep', at: Date.now(), end: null, t: Date.now() };
      upsert(nrec);
      state.updatedAt = Date.now();
      markDirty();
      toast('잠듦 기록 · ' + hhmm(nrec.at));
    }
    charRefresh();
  }

  function updateSleepSheet() {
    var open = editing ? (!editing.end ? editing : null) : openSleep();
    var title = $('#sleepTitle'), sub = $('#sleepSubText'), btn = $('#sleepToggle');
    if (open) {
      title.textContent = '지금 자고 있어요';
      sub.textContent = hhmm(open.at) + ' 시작 · ' + durText(Date.now() - open.at) + '째';
      btn.textContent = '기상 기록';
      btn.style.background = '#A05CE0';
    } else {
      title.textContent = '지금 자고 있지 않아요';
      sub.textContent = '잠들면 아래 버튼을 눌러주세요';
      btn.textContent = '잠듦 기록';
      btn.style.background = '';
    }
  }

  function recordTemp() {
    var rec = { id: uid(), type: 'temp', c: Math.round(tempVal * 10) / 10, at: Date.now(), t: Date.now() };
    upsert(rec); state.updatedAt = Date.now(); markDirty();
    toast('체온 ' + trimNum(rec.c) + '°C 기록');
    if (rec.c >= 38.5) toast('38.5°C 이상이에요. 소아과 진료를 권장합니다.');
  }

  function recordMed(drug) {
    var rec = { id: uid(), type: 'med', drug: drug, at: Date.now(), t: Date.now() };
    upsert(rec); state.updatedAt = Date.now(); markDirty();
    toast((drug === 'ibuprofen' ? '이부프로펜' : '아세트아미노펜') + ' 복용 기록');
    renderMeds();
  }

  /* ---------------- meds ---------------- */
  var MED_INFO = {
    acetaminophen: { name: '아세트아미노펜', gap: 4 * 3600000, max: 4 },
    ibuprofen: { name: '이부프로펜', gap: 6 * 3600000, max: 4 }
  };

  function lastDose(drug) {
    var best = null;
    live().forEach(function (r) {
      if (r.type !== 'med' || r.drug !== drug) return;
      if (!best || r.at > best.at) best = r;
    });
    return best;
  }
  function doseCount24(drug) {
    var since = Date.now() - DAY;
    return live().filter(function (r) { return r.type === 'med' && r.drug === drug && r.at > since; }).length;
  }

  function renderMeds() {
    ['acetaminophen', 'ibuprofen'].forEach(function (drug) {
      var el = $('#med' + (drug === 'acetaminophen' ? 'Ace' : 'Ibu'));
      if (!el) return;
      var info = MED_INFO[drug], last = lastDose(drug);
      var whenEl = el.querySelector('[data-when]');
      var nextEl = el.querySelector('[data-next]');
      var fill = el.querySelector('.med-fill');
      var count = doseCount24(drug);

      if (!last) {
        whenEl.textContent = '기록 없음';
        nextEl.textContent = '복용 기록을 남기면 다음 가능 시간을 계산해요';
        nextEl.classList.remove('ok');
        fill.style.width = '0%';
      } else {
        whenEl.textContent = hhmm(last.at) + ' · ' + agoText(last.at);
        var allowed = last.at + info.gap;
        var remain = allowed - Date.now();
        if (remain <= 0) {
          nextEl.textContent = '지금 복용 가능 · 오늘 ' + count + '회';
          nextEl.classList.add('ok');
          fill.style.width = '100%';
          fill.style.background = '#30B94D';
        } else {
          nextEl.textContent = durText(remain) + ' 후 가능 · 오늘 ' + count + '회';
          nextEl.classList.remove('ok');
          fill.style.width = Math.min(100, Math.round((1 - remain / info.gap) * 100)) + '%';
          fill.style.background = '#FF9500';
        }
        if (count >= info.max) {
          nextEl.textContent = '오늘 ' + count + '회 · 하루 최대 횟수예요';
          nextEl.classList.remove('ok');
        }
      }
      el.querySelector('.med-fill');
    });
  }

  /* ---------------- bf timer ---------------- */
  function bfTick() {
    if (!bfState.timer) return;
    var sec = Math.floor((Date.now() - bfState.started) / 1000);
    $('#bfTimer').textContent = pad(Math.floor(sec / 60)) + ':' + pad(sec % 60);
  }
  function startBfTimer() {
    bfState.started = Date.now();
    bfState.timer = setInterval(bfTick, 250);
    var btn = $('#bfTimerBtn');
    btn.classList.add('running');
    btn.innerHTML = '<svg viewBox="0 0 24 24"><use href="#i-timer"/></svg><span>멈추고 기록</span>';
    bfTick();
  }
  function stopBfTimer(reset) {
    if (bfState.timer) clearInterval(bfState.timer);
    bfState.timer = null;
    if (reset) {
      bfState.started = 0;
      var t = $('#bfTimer'); if (t) t.textContent = '00:00';
      var btn = $('#bfTimerBtn');
      if (btn) { btn.classList.remove('running'); btn.innerHTML = '<svg viewBox="0 0 24 24"><use href="#i-timer"/></svg><span>수유 시작</span>'; }
    }
  }

  /* ---------------- events ---------------- */
  function bind() {
    // tabs
    $$('.tabbar .tab').forEach(function (t) {
      t.addEventListener('click', function () {
        var name = t.getAttribute('data-tab');
        $$('.tabbar .tab').forEach(function (x) { x.classList.toggle('active', x === t); });
        $$('.screen').forEach(function (s) { s.classList.toggle('active', s.id === 'screen-' + name); });
        window.scrollTo({ top: 0, behavior: 'auto' });
        if (name === 'pattern') renderPatterns();
        if (name === 'growth') { renderGrowth(); renderChecks(); }
      });
    });

    // quick buttons & header health pill
    $$('.quick [data-open], #quickHealthBtn').forEach(function (b) {
      b.addEventListener('click', function () {
        var act = b.getAttribute('data-open');
        if (act === 'sleep') { toggleSleep(); return; }
        if (act === 'health') { openSheet('health'); renderMeds(); return; }
        openSheet(act);
      });
    });

    // status cards
    $$('.stat').forEach(function (b) {
      b.addEventListener('click', function () {
        var act = b.getAttribute('data-open');
        if (act === 'feed') { openSheet('feed'); return; }
        if (act === 'sleep') { openSheet('sleep'); return; }
        openSheet('diaper');
      });
    });

    // memo
    $('#memoBtn').addEventListener('click', function () { openSheet('memo'); });
    $('#memoSave').addEventListener('click', function () {
      var text = $('#memoInput').value.trim();
      var who = ($('#memoWho .segbtn.active') || {}).getAttribute ? $('#memoWho .segbtn.active').getAttribute('data-who') : '엄마';
      state.memo = { text: text, by: who, t: Date.now() };
      state.updatedAt = Date.now();
      markDirty();
      closeSheet();
      toast(text ? '메모를 남겼어요' : '메모를 지웠어요');
    });
    $('#memoClear').addEventListener('click', function () {
      state.memo = { text: '', by: '', t: Date.now() };
      state.updatedAt = Date.now();
      markDirty();
      closeSheet();
      toast('메모를 지웠어요');
    });
    $$('#memoWho .segbtn').forEach(function (b) {
      b.addEventListener('click', function () {
        $$('#memoWho .segbtn').forEach(function (x) { x.classList.toggle('active', x === b); });
      });
    });
    $$('#memoShortcuts .chip').forEach(function (b) {
      b.addEventListener('click', function () { $('#memoInput').value = b.getAttribute('data-memo'); });
    });

    // day nav
    $('#prevDay').addEventListener('click', function () { curDay -= DAY; renderDay(); });
    $('#nextDay').addEventListener('click', function () {
      if (curDay < startOfDay(Date.now())) { curDay += DAY; renderDay(); }
    });
    var dp = $('#dayPicker');
    if (dp) {
      dp.max = ymd(Date.now());
      dp.value = ymd(curDay);
      dp.addEventListener('change', function () {
        if (!this.value) return;
        var picked = parseYmd(this.value);
        var today = startOfDay(Date.now());
        curDay = Math.min(picked, today);
        renderDay();
      });
    }
    $('#dayLabel').addEventListener('click', function () {
      if (dp && dp.showPicker) { try { dp.showPicker(); } catch (e) { } }
    });

    // timeline items → edit
    $('#timeline').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-rec]');
      if (!btn) return;
      var id = btn.getAttribute('data-rec');
      var rec = state.records.filter(function (r) { return r.id === id; })[0];
      if (!rec) return;
      var map = { bf: 'feed', formula: 'feed', food: 'feed', diaper: 'diaper', sleep: 'sleep', temp: 'health', med: 'health' };
      openSheet(map[rec.type] || 'diaper', { rec: rec });
    });

    // sheet close
    $('#backdrop').addEventListener('click', closeSheet);
    $$('[data-close]').forEach(function (b) { b.addEventListener('click', closeSheet); });

    // deletes
    $$('.delete[data-delete]').forEach(function (b) {
      b.addEventListener('click', function () {
        if (!editing) return;
        var rec = Object.assign({}, editing, { del: 1, t: Date.now() });
        upsert(rec); state.updatedAt = Date.now();
        markDirty();
        closeSheet();
        toast('기록을 삭제했어요');
      });
    });

    // bf sheet
    $$('#bfSide .segbtn').forEach(function (b) {
      b.addEventListener('click', function () {
        bfState.side = b.getAttribute('data-side');
        $$('#bfSide .segbtn').forEach(function (x) { x.classList.toggle('active', x === b); });
      });
    });
    $$('#bfChips .chip').forEach(function (b) {
      b.addEventListener('click', function () {
        bfState.min = +b.getAttribute('data-min');
        $('#bfMinVal').textContent = bfState.min + '분';
        $$('#bfChips .chip').forEach(function (x) { x.classList.toggle('active', x === b); });
      });
    });
    $('#bfTimerBtn').addEventListener('click', function () {
      if (bfState.timer) {
        var sec = Math.floor((Date.now() - bfState.started) / 1000);
        bfState.min = Math.max(1, Math.round(sec / 60));
        $('#bfMinVal').textContent = bfState.min + '분';
        $$('#bfChips .chip').forEach(function (x) { x.classList.toggle('active', +x.getAttribute('data-min') === bfState.min); });
        stopBfTimer(true);
        toast('타이머 ' + Math.floor(sec / 60) + '분 ' + (sec % 60) + '초');
      } else {
        startBfTimer();
      }
    });
    $('#bfTimerReset').addEventListener('click', function () { stopBfTimer(true); });
    $('#bfSave').addEventListener('click', recordBF);

    // feed tabs
    $$('#feedTabs .segbtn').forEach(function (b) {
      b.addEventListener('click', function () { switchFeedTab(b.getAttribute('data-feed-tab')); });
    });

    // formula
    function setFormula(v) {
      v = Math.max(0, Math.min(300, Math.round(v)));
      $('#formulaRange').value = v;
      updateRangeFill($('#formulaRange'));
      $('#formulaMl').textContent = v;
    }
    $('#formulaRange').addEventListener('input', function () { setFormula(+this.value); });
    $('#formulaSave').addEventListener('click', recordFormula);

    // food
    function setFood(v) {
      v = Math.max(0, Math.min(200, Math.round(v)));
      $('#foodRange').value = v;
      updateRangeFill($('#foodRange'));
      $('#foodMl').textContent = v;
    }
    $('#foodRange').addEventListener('input', function () { setFood(+this.value); });
    $('#foodNewBtn').addEventListener('click', function () {
      foodNewIng = !foodNewIng;
      this.classList.toggle('active', foodNewIng);
    });
    $$('#foodReactChips [data-react]').forEach(function (b) {
      b.addEventListener('click', function () {
        var r = b.getAttribute('data-react');
        foodReaction = (foodReaction === r) ? '' : r;
        $$('#foodReactChips [data-react]').forEach(function (x) {
          x.classList.toggle('active', x.getAttribute('data-react') === foodReaction);
        });
      });
    });
    $('#foodSave').addEventListener('click', recordFood);

    var copyBtn = $('#copyDayBtn');
    if (copyBtn) {
      copyBtn.addEventListener('click', function () {
        var list = recordsForDay(curDay);
        var s = sumDay(list);
        var d = new Date(curDay);
        var w = ['일', '월', '화', '수', '목', '금', '토'][d.getDay()];
        var lines = [
          '신우 하루 기록 (' + (d.getMonth() + 1) + '.' + d.getDate() + ' ' + w + ')',
          '- 수유: 분유 ' + s.formulaMl + 'ml · 모유 ' + s.bfMin + '분 · 이유식 ' + s.foodMl + 'ml',
          '- 수면: 총 ' + (s.sleepMin ? durText(s.sleepMin * 60000) : '0분'),
          '- 기저귀: ' + s.diaper + '회 (소변 ' + s.wet + ' / 대변 ' + s.dirty + ' / 혼합 ' + (s.diaper - s.wet - s.dirty) + ')'
        ];
        var txt = lines.join('\n');
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(txt).then(function () { toast('하루 요약을 복사했어요'); })
            .catch(function () { toast('복사에 실패했어요'); });
        } else {
          toast('하루 요약을 복사했어요');
        }
      });
    }

    // diaper
    var diaperKind = null;
    $$('#sheet-diaper .tri').forEach(function (b) {
      b.addEventListener('click', function () {
        diaperKind = b.getAttribute('data-kind');
        $$('#sheet-diaper .tri').forEach(function (x) { x.classList.toggle('active', x === b); });
        if (!editing) recordDiaper(diaperKind);
      });
    });
    $('#diaperSave').addEventListener('click', function () {
      if (!diaperKind) { recordDiaper(null); return; }
      recordDiaper(diaperKind);
    });

    // sleep
    $('#sleepToggle').addEventListener('click', function () {
      if (editing) {
        var rec = Object.assign({}, editing);
        if (!rec.end) { rec.end = Date.now(); } else { rec.end = null; }
        rec.t = Date.now();
        upsert(rec); state.updatedAt = Date.now(); markDirty(); closeSheet();
        toast(rec.end ? '기상 기록' : '잠듦 기록');
        return;
      }
      toggleSleep();
      updateSleepSheet();
    });
    $('#sleepManualSave').addEventListener('click', function () {
      var start = $('#sleepStart').value, end = $('#sleepEnd').value;
      if (!start) { toast('잠든 시각을 입력해주세요'); return; }
      var st = atFromTime(start), en = end ? atFromTime(end) : null;
      if (en && en <= st) en += DAY;
      if (editing) {
        var rec = Object.assign({}, editing, { at: st, end: en, t: Date.now() });
        upsert(rec); state.updatedAt = Date.now(); markDirty(); closeSheet();
        toast('수면 기록 수정');
        return;
      }
      var nrec = { id: uid(), type: 'sleep', at: st, end: en, t: Date.now() };
      upsert(nrec); state.updatedAt = Date.now(); markDirty(); closeSheet();
      toast(en ? '수면 ' + durText(en - st) + ' 기록' : '잠듦 기록');
    });

    // health
    function setTemp(v) {
      tempVal = Math.min(42, Math.max(30, Math.round(v * 10) / 10));
      $('#tempVal').textContent = trimNum(tempVal);
      $$('#tempChips .chip').forEach(function (x) { x.classList.toggle('active', +x.getAttribute('data-temp') === tempVal); });
    }
    $('#tempMinus').addEventListener('click', function () { setTemp(tempVal - 0.1); });
    $('#tempPlus').addEventListener('click', function () { setTemp(tempVal + 0.1); });
    $$('#tempChips .chip').forEach(function (b) {
      b.addEventListener('click', function () { setTemp(+b.getAttribute('data-temp')); });
    });
    $('#tempSave').addEventListener('click', recordTemp);
    $$('#sheet-health .med-btn').forEach(function (b) {
      b.addEventListener('click', function () {
        recordMed(b.closest('.med').getAttribute('data-drug'));
      });
    });

    // checklist
    $('#screen-growth').addEventListener('click', function (e) {
      var item = e.target.closest('[data-check]');
      if (item) {
        var id = item.getAttribute('data-check');
        var cur = state.checks[id] || { on: false };
        state.checks[id] = { on: !cur.on, t: Date.now() };
        state.updatedAt = Date.now();
        markDirty();
        var name = (VACC.concat(CHECKUPS).filter(function (x) { return x.id === id; })[0] || {}).n || '항목';
        toast(name + (state.checks[id].on ? ' 완료 처리' : ' 체크 해제'));
        return;
      }
      if (e.target.closest('#pastToggle')) {
        pastOpen = !pastOpen;
        renderChecks();
      }
    });

    // growth
    $$('#gMetricTabs .tri').forEach(function (b) {
      b.addEventListener('click', function () {
        selectGrowthMetric(b.getAttribute('data-gmetric'), false);
      });
    });
    $('#gRange').addEventListener('input', function () {
      var v = num(this.value);
      gDraft[gActiveMetric] = v;
      updateRangeFill(this);
      $('#gActiveNum').textContent = trimNum(v);
      $('#gActiveUnit').textContent = G_META[gActiveMetric].unit;
      $('#gClearMetric').hidden = false;
      renderGrowthTabs();
    });
    $('#gClearMetric').addEventListener('click', function () {
      gDraft[gActiveMetric] = null;
      selectGrowthMetric(gActiveMetric, true);
    });

    $('#addGrowth').addEventListener('click', function () { openSheet('growth'); });
    $('#growthSave').addEventListener('click', function () {
      var date = $('#gDate').value || ymd(Date.now());
      if (gDraft.weight === null && gDraft.height === null && gDraft.head === null) {
        toast('한 가지 이상 입력해주세요');
        return;
      }
      var rec;
      if (editing) {
        rec = Object.assign({}, editing, { date: date, weight: gDraft.weight, height: gDraft.height, head: gDraft.head, t: Date.now() });
      } else {
        rec = { id: 'g' + date.replace(/-/g, '') + uid().slice(0, 3), date: date, weight: gDraft.weight, height: gDraft.height, head: gDraft.head, t: Date.now() };
      }
      state.growth = state.growth.filter(function (g) { return g.id !== rec.id; }).concat([rec]);
      state.updatedAt = Date.now();
      markDirty();
      closeSheet();
      toast('성장 기록 저장');
    });
    $('#growthDelete').addEventListener('click', function () {
      if (!editing) return;
      state.growth = state.growth.map(function (g) {
        return g.id === editing.id ? Object.assign({}, g, { del: 1, t: Date.now() }) : g;
      });
      state.updatedAt = Date.now();
      markDirty();
      closeSheet();
      toast('성장 기록 삭제');
    });
    $('#growthList').addEventListener('click', function (e) {
      var li = e.target.closest('.grow-item');
      if (!li) return;
      var date = li.getAttribute('data-date');
      var rec = state.growth.filter(function (g) { return g.date === date && !g.del; })[0];
      if (rec) openSheet('growth', { rec: rec });
    });

    // sync chip
    $('#syncBtn').addEventListener('click', function () {
      toast('동기화 확인 중…');
      pullRemote().then(function () { toast('동기화 완료'); });
    });

    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) { pullRemote(); charRefresh(); }
    });
    window.addEventListener('focus', function () { pullRemote(); });
  }

  /* ---------------- boot ---------------- */
  function boot() {
    syncEl = $('#syncBtn'); syncLabel = $('#syncLabel'); syncDot = $('#syncDot');
    charImgs = { idle: $('#charIdle'), feed: $('#charFeed'), sleep: $('#charSleep') };
    heroBubble = $('#heroBubble');
    heroFootText = $('#heroFootText');

    loadLocal();
    bind();
    renderAll();
    setSync('syncing');
    pullRemote().then(function () { charRefresh(); });

    pollTimer = setInterval(function () {
      pullRemote();
      renderStatus();
      charRefresh();
      updateSleepSheet();
    }, 9000);

    setInterval(function () { renderStatus(); charRefresh(); }, 20000);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
