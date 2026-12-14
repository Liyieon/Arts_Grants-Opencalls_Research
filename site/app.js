'use strict';

/* ── 設定 ── */
const CONFIG = {
  repo: 'Liyieon/Arts_Grants-Opencalls_Research',  // 後台關閉時，「提交消息」改連到 GitHub Issue 表單
  closingSoonDays: 14,
  dataUrl: '../data/opportunities.json',
  sourcesUrl: '../data/sources_status.json',
};

const STATUS_LABEL = { open: '開放中', soon: '即將截止', rolling: '常態開放', closed: '已截止' };

/* ── 團隊收藏狀態 ── */
const team = {
  users: [],          // [{id, name, color}] active users, from the backend
  favs: new Map(),    // itemId → Set(userId)
  me: '',             // current user id ('' = browsing without login)
};
const userById = id => team.users.find(u => u.id === id);
const favUsers = it => [...(team.favs.get(it.id) || [])].map(userById).filter(Boolean);
const isMine = it => !!team.me && (team.favs.get(it.id) || new Set()).has(team.me);
const swatch = (u, extra = '') => `<span class="udot${extra}" style="--c:${Team.safeColor(u.color)}" aria-hidden="true"></span>`;

const FACETS = [
  { key: 'fav', label: '收藏', get: it => favUsers(it).map(u => u.name),
    get order() { return team.users.map(u => u.name); }, always: true,
    color: v => team.users.find(u => u.name === v)?.color },
  { key: 'type', label: '類型', get: it => [it.type], order: ['徵件', '補助', '駐村', '合作/委託', '獎項', '展演徵件'] },
  { key: 'field', label: '領域', get: it => it.fields || [], order: ['新媒體', '影像/錄像', '動態影像/動畫', '聲音', '互動/裝置', 'AI/生成', 'XR/沉浸', '科技藝術', '跨域'] },
  { key: 'region', label: '地區', get: it => [it.region], order: ['台灣', '亞洲', '歐洲', '北美', '全球/線上'] },
  { key: 'elig', label: '資格', get: it => it.eligibility || [], order: ['個人', '團體', '學生/青年', '限國籍', '不限'] },
  { key: 'fee', label: '費用', get: it => [it.fee], order: ['免報名費', '需報名費'] },
  { key: 'status', label: '狀態', get: it => [STATUS_LABEL[it._status]], order: ['開放中', '即將截止', '常態開放', '已截止'] },
  { key: 'update', label: '本週動態', get: it => (it._update ? [it._update] : []), order: ['本週新增', '本週變更'] },
];

const state = {
  items: [],
  weekKey: '',
  selected: Object.fromEntries(FACETS.map(f => [f.key, new Set()])),
  q: '',
  sort: 'deadline',
  layout: 'grid',
  showClosed: false,
};

const $ = sel => document.querySelector(sel);

/* ── 工具 ── */
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function safeUrl(u) {
  try {
    const url = new URL(u);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : '';
  } catch { return ''; }
}
function parseDate(s) {
  if (!s) return null;
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}
function todayMidnight() {
  const t = new Date();
  return new Date(t.getFullYear(), t.getMonth(), t.getDate());
}
function fmtDate(s) { return s ? s.replaceAll('-', '.') : '—'; }

/* ── 衍生欄位 ── */
function enrich(items, weekKey) {
  const today = todayMidnight();
  return items.map(it => {
    const dl = parseDate(it.deadline);
    let daysLeft = null;
    let status = 'rolling';
    if (dl) {
      daysLeft = Math.round((dl - today) / 864e5);
      status = daysLeft < 0 ? 'closed' : daysLeft <= CONFIG.closingSoonDays ? 'soon' : 'open';
    }
    let update = '';
    if (it.first_seen === weekKey) update = '本週新增';
    else if (it.last_changed === weekKey) update = '本週變更';
    const haystack = [it.title, it.title_en, it.org, it.summary, it.amount, ...(it.fields || [])].join(' ').toLowerCase();
    return { ...it, _status: status, _daysLeft: daysLeft, _update: update, _hay: haystack };
  });
}

/* ── 篩選 ── */
function matches(it, skipKey) {
  if (state.q && !state.q.split(/\s+/).every(w => it._hay.includes(w))) return false;
  if (!state.showClosed && it._status === 'closed' && !state.selected.status.has('已截止')) return false;
  for (const f of FACETS) {
    if (f.key === skipKey) continue;
    const sel = state.selected[f.key];
    if (sel.size && !f.get(it).some(v => sel.has(v))) return false;
  }
  return true;
}

function sortItems(list) {
  const byDeadline = (a, b) => {
    const rank = it => (it._status === 'closed' ? 2 : it.deadline ? 0 : 1);
    return rank(a) - rank(b) || (a.deadline || '').localeCompare(b.deadline || '');
  };
  const byNewest = (a, b) => (b.first_seen || '').localeCompare(a.first_seen || '') || byDeadline(a, b);
  return [...list].sort(state.sort === 'newest' ? byNewest : byDeadline);
}

/* ── URL 狀態 ── */
function readUrl() {
  const p = new URLSearchParams(location.search);
  for (const f of FACETS) {
    const v = p.get(f.key);
    state.selected[f.key] = new Set(v ? v.split(',').filter(Boolean) : []);
  }
  state.q = (p.get('q') || '').toLowerCase().trim();
  state.sort = p.get('sort') === 'newest' ? 'newest' : 'deadline';
  state.layout = p.get('layout') === 'rows' ? 'rows' : 'grid';
  state.showClosed = p.get('closed') === '1';
}
function writeUrl() {
  const p = new URLSearchParams();
  for (const f of FACETS) if (state.selected[f.key].size) p.set(f.key, [...state.selected[f.key]].join(','));
  if (state.q) p.set('q', state.q);
  if (state.sort !== 'deadline') p.set('sort', state.sort);
  if (state.layout !== 'grid') p.set('layout', state.layout);
  if (state.showClosed) p.set('closed', '1');
  if (Team.mock) p.set('mock', '1');   // dev-only fake backend (localhost)
  const qs = p.toString();
  history.replaceState(null, '', location.pathname + (qs ? '?' + qs : '') + location.hash);
}

/* ── 繪製：篩選面板 ── */
function renderFacets() {
  const html = FACETS.map(f => {
    const pool = state.items.filter(it => matches(it, f.key));
    const counts = new Map();
    for (const it of pool) for (const v of f.get(it)) if (v) counts.set(v, (counts.get(v) || 0) + 1);
    const all = new Set([...(f.always ? f.order : []), ...state.items.flatMap(f.get).filter(Boolean)]);
    const values = [...f.order.filter(v => all.has(v)), ...[...all].filter(v => !f.order.includes(v)).sort()];
    if (!values.length) return '';
    const lis = values.map(v => {
      const n = counts.get(v) || 0;
      const checked = state.selected[f.key].has(v) ? 'checked' : '';
      const sw = f.color ? swatch({ color: f.color(v) }) : '';
      return `<li class="${n ? '' : 'is-zero'}"><label>
        <input type="checkbox" data-facet="${f.key}" value="${esc(v)}" ${checked}>
        ${sw}<span>${esc(v)}</span><span class="n">${n}</span></label></li>`;
    }).join('');
    return `<section class="facet"><h3>${esc(f.label)}</h3><ul>${lis}</ul></section>`;
  }).join('');
  $('#facets').innerHTML = html;
}

/* ── 繪製：結果 ── */
function deadlineHtml(it) {
  if (!it.deadline) return '<span class="deadline">常態開放</span>';
  const cls = it._status === 'closed' ? 'closed' : it._status === 'soon' ? 'soon' : '';
  let left = '';
  if (it._status === 'closed') left = '已截止';
  else if (it._daysLeft === 0) left = '今天截止';
  else left = `剩 ${it._daysLeft} 天`;
  return `<span class="deadline ${cls}">${fmtDate(it.deadline)}</span>　<span class="muted">${left}</span>`;
}

/* Days-left dot: solid = within closingSoonDays, outline = later, dashed ∞ = rolling, grey — = closed */
function dotHtml(it) {
  const s = it._status;
  if (s === 'rolling') return '<span class="dot rolling" role="img" aria-label="常態開放">∞</span>';
  if (s === 'closed') return '<span class="dot closed" role="img" aria-label="已截止">—</span>';
  const n = it._daysLeft;
  const label = n === 0 ? '今天截止' : `剩 ${n} 天`;
  return `<span class="dot ${s}" role="img" aria-label="${label}">${n > 99 ? '99+' : n}</span>`;
}

function headHtml(it) {
  const flags = [];
  if (it._update === '本週新增') flags.push('<span class="pill pill-solid">新</span>');
  if (it._update === '本週變更') flags.push('<span class="pill pill-solid">已變更</span>');
  return `<div class="card-head">${dotHtml(it)}<span class="pill">${esc(it.type)}</span><span class="pill">${esc(it.region)}</span>${flags.join('')}<span class="marks" data-marks="${esc(it.id)}">${marksHtml(it)}</span></div>`;
}

/* Colour marks of everyone who saved this item, next to the tags */
function marksHtml(it) {
  const us = favUsers(it);
  if (!us.length) return '';
  return `<span class="marks-in" role="img" aria-label="${esc(us.map(u => u.name).join('、'))} 已收藏">${us.map(u => swatch(u)).join('')}</span>`;
}

function favBtnHtml(it, big = false) {
  if (!Team.enabled()) return '';
  const on = isMine(it);
  const label = !team.me ? '登入後收藏' : on ? '取消收藏' : '收藏';
  return `<button type="button" class="fav${big ? ' fav-big' : ''}" data-fav="${esc(it.id)}" aria-pressed="${on}" aria-label="${label}「${esc(it.title)}」" title="${label}">
    <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 3h10v14l-5-3.6L5 17z"/></svg>${big ? `<span>${on ? '已收藏' : '收藏'}</span>` : ''}</button>`;
}

function cardHtml(it, i) {
  const tags = (it.fields || []).map(t => `<span class="pill pill-sm">${esc(t)}</span>`).join('');
  const dl = it.deadline ? `截止 ${fmtDate(it.deadline)}` : '常態受理';
  return `<li class="card ${it._status === 'closed' ? 'is-closed' : ''}" tabindex="0" data-idx="${i}">
    ${headHtml(it)}
    <h3>${esc(it.title)}</h3>
    ${it.title_en ? `<p class="en">${esc(it.title_en)}</p>` : ''}
    <p class="biblio">
      <span>${esc(it.org)}</span>
      <span>${dl}</span>
      ${it.amount ? `<span class="amount">${esc(it.amount)}</span>` : ''}
    </p>
    <div class="card-foot"><div class="tags">${tags}</div>${favBtnHtml(it)}</div>
  </li>`;
}

let visible = [];
function renderResults() {
  visible = sortItems(state.items.filter(it => matches(it)));
  const cards = $('#cards');
  cards.className = `cards layout-${state.layout}`;
  cards.innerHTML = visible.map(cardHtml).join('');
  $('#empty').hidden = visible.length > 0;
  const hiddenClosed = state.showClosed ? 0 : state.items.filter(it => it._status === 'closed').length;
  $('#count').textContent = `顯示 ${visible.length} / ${state.items.length} 筆` + (hiddenClosed && !state.selected.status.has('已截止') ? `（已隱藏 ${hiddenClosed} 筆已截止）` : '');

  const chips = [];
  for (const f of FACETS) for (const v of state.selected[f.key]) {
    chips.push(`<button type="button" class="chip" data-facet="${f.key}" data-value="${esc(v)}">${esc(f.label)}：${esc(v)} <span aria-hidden="true">×</span></button>`);
  }
  $('#active-chips').innerHTML = chips.join('');

  document.querySelectorAll('[data-layout]').forEach(b => {
    const on = b.dataset.layout === state.layout;
    b.classList.toggle('is-active', on);
    b.setAttribute('aria-pressed', String(on));
  });
}

function renderAll() {
  renderFacets();
  renderResults();
  syncStats();
  writeUrl();
}

/* ── 詳情 ── */
function openDetail(it) {
  const url = safeUrl(it.url);
  const row = (k, v) => (v ? `<dt>${k}</dt><dd>${v}</dd>` : '');
  $('#detail-body').innerHTML = `
    ${headHtml(it)}
    <h2>${esc(it.title)}</h2>
    ${it.title_en ? `<p class="en">${esc(it.title_en)}</p>` : ''}
    ${it.change_note ? `<p class="change-note">本週變更：${esc(it.change_note)}</p>` : ''}
    <dl class="dl">
      ${row('截止', deadlineHtml(it))}
      ${row('主辦', esc(it.org))}
      ${row('金額', esc(it.amount))}
      ${row('費用', esc(it.fee))}
      ${row('資格', esc((it.eligibility || []).join('、')))}
      ${row('領域', esc((it.fields || []).join('、')))}
      ${row('摘要', esc(it.summary))}
      ${row('收錄', fmtDate(it.first_seen) + (it.last_changed && it.last_changed !== it.first_seen ? `，${fmtDate(it.last_changed)} 更新` : ''))}
      ${row('來源', it.origin === 'inbox' ? `夥伴提交（${esc(it.via || '手動')}）` : '自動蒐集')}
      ${it.enriched === false ? row('整理', '<span class="note">由規則自動擷取，尚未經 AI 校對，請以原始公告為準。</span>') : ''}
      ${Team.enabled() ? `<dt>收藏</dt><dd data-fav-names="${esc(it.id)}">${favNamesHtml(it)}</dd>` : ''}
    </dl>
    <div class="detail-actions">
      ${url ? `<a class="btn-solid" href="${esc(url)}" target="_blank" rel="noopener noreferrer">前往原始公告</a>` : ''}
      ${favBtnHtml(it, true)}
    </div>`;
  $('#detail').dataset.item = it.id;
  if (!$('#detail').open) $('#detail').showModal();
}

function favNamesHtml(it) {
  const us = favUsers(it);
  return us.length ? us.map(u => `<span class="who">${swatch(u)}${esc(u.name)}</span>`).join('') : '<span class="muted">還沒有人收藏</span>';
}

/* ── 收藏：登入、切換、同步 ── */
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, 3200);
}

function applyTeamState(data) {
  team.users = (data.users || []).map(u => ({ id: String(u.id), name: String(u.name), color: Team.safeColor(u.color) }));
  team.favs = new Map();
  for (const [uid, item] of data.favorites || []) {
    if (!team.favs.has(item)) team.favs.set(item, new Set());
    team.favs.get(item).add(uid);
  }
  if (team.me && !userById(team.me)) { team.me = ''; Team.session.user = ''; }
  // drop selected favourite filters for users that no longer exist
  for (const v of [...state.selected.fav]) if (!team.users.some(u => u.name === v)) state.selected.fav.delete(v);
}

function renderWhoami() {
  const b = $('#whoami');
  if (!Team.enabled()) { b.hidden = true; return; }
  b.hidden = false;
  const me = userById(team.me);
  b.innerHTML = me ? `${swatch(me)}<span>${esc(me.name)} 上線中</span>` : '<span>選擇使用者</span>';
  b.setAttribute('aria-label', me ? `${me.name} 上線中，切換使用者` : '選擇使用者以收藏');
}

async function refreshTeam({ quiet = false } = {}) {
  if (!Team.enabled() || !Team.session.pass) return false;
  try {
    applyTeamState(await Team.state(Team.session.pass));
    return true;
  } catch (e) {
    team.lastError = e;
    if (e.code === 'bad_pass') { Team.session.pass = ''; team.users = []; team.favs = new Map(); team.me = ''; }
    if (!quiet) toast(Team.message(e));
    return false;
  }
}

function openGate(step) {
  const gate = $('#gate');
  const pick = step === 'pick' && Team.session.pass;
  $('#gate-pass').hidden = !!pick;
  $('#gate-pick').hidden = !pick;
  $('#gate-pass-error').textContent = '';
  $('#gate-pick-error').textContent = '';
  if (pick) {
    $('#pick-list').innerHTML = team.users.map(u => `<li><button type="button" class="pick${u.id === team.me ? ' is-me' : ''}" data-pick="${esc(u.id)}" aria-pressed="${u.id === team.me}">${swatch(u, ' udot-lg')}<span>${esc(u.name)}</span></button></li>`).join('')
      || '<li class="muted">還沒有使用者，請管理者到後台新增。</li>';
    $('#gate-logout').hidden = !team.me;
  }
  if (!gate.open) gate.showModal();
  (pick ? gate.querySelector('[data-pick]') : $('#gate-pass-input'))?.focus();
}

function closeGate() { if ($('#gate').open) $('#gate').close(); }

function rerenderAfterTeamChange() {
  renderWhoami();
  renderAll();
  const open = $('#detail').open && state.items.find(x => x.id === $('#detail').dataset.item);
  if (open) openDetail(open);
}

/* Optimistic toggle; reverts and explains on failure */
async function toggleFav(id) {
  const it = state.items.find(x => x.id === id);
  if (!it) return;
  if (!team.me) { openGate(Team.session.pass ? 'pick' : 'pass'); return; }
  const on = !isMine(it);
  const set = team.favs.get(id) || new Set();
  on ? set.add(team.me) : set.delete(team.me);
  team.favs.set(id, set);
  paintFav(id);
  try {
    await Team.toggle(Team.session.pass, team.me, id, on);
  } catch (e) {
    on ? set.delete(team.me) : set.add(team.me);
    paintFav(id);
    toast(Team.message(e));
    if (e.code === 'unknown_user' || e.code === 'bad_pass') { await refreshTeam({ quiet: true }); rerenderAfterTeamChange(); }
  }
}

/* Repaint one item's favourite state in place, so keyboard focus stays put */
function paintFav(id) {
  const it = state.items.find(x => x.id === id);
  if (state.selected.fav.size) {           // list membership may change
    const focused = document.activeElement?.dataset?.fav;
    renderAll();
    if (focused) document.querySelector(`#cards [data-fav="${CSS.escape(focused)}"]`)?.focus();
  } else {
    renderFacets();
    document.querySelectorAll(`[data-marks="${CSS.escape(id)}"]`).forEach(el => { el.innerHTML = marksHtml(it); });
  }
  const on = isMine(it);
  const label = on ? '取消收藏' : '收藏';
  document.querySelectorAll(`[data-fav="${CSS.escape(id)}"]`).forEach(b => {
    b.setAttribute('aria-pressed', String(on));
    b.setAttribute('aria-label', `${label}「${it.title}」`);
    b.title = label;
    const txt = b.querySelector('span');
    if (txt) txt.textContent = on ? '已收藏' : '收藏';
  });
  document.querySelectorAll(`[data-fav-names="${CSS.escape(id)}"]`).forEach(el => { el.innerHTML = favNamesHtml(it); });
}

/* ── 頂部統計 ── */
/* Stat buttons toggle the matching facet; pressed = that filter is on */
const STATS = [
  { facet: 'update', value: '本週新增', label: '本週新增' },
  { facet: 'update', value: '本週變更', label: '本週變更' },
  { facet: 'status', value: '即將截止', label: `${CONFIG.closingSoonDays} 天內截止` },
];

function renderLedger(generatedAt) {
  const open = state.items.filter(it => it._status !== 'closed').length;
  const count = s => state.items.filter(it => (s.facet === 'update' ? it._update : STATUS_LABEL[it._status]) === s.value).length;
  $('#ledger').innerHTML = `
    <p class="ledger-updated">上次更新 ${esc(fmtDate(generatedAt.slice(0, 10)))}，收錄 ${state.items.length} 筆</p>
    <div class="stat stat-static"><span class="stat-label">開放中</span><span class="stat-n">${open}</span></div>
    ${STATS.map((s, i) => `<button type="button" class="stat" data-stat="${i}" aria-pressed="false">
      <span class="stat-label">${s.label}</span><span class="stat-n">${count(s)}</span></button>`).join('')}`;
  syncStats();
  renderDial();
  renderTicker(generatedAt);
}

function syncStats() {
  document.querySelectorAll('[data-stat]').forEach(b => {
    const s = STATS[b.dataset.stat];
    b.setAttribute('aria-pressed', String(state.selected[s.facet].has(s.value)));
  });
}

/* Deadline dial: next 30 days on a half circle, one tick per day, tick length = calls closing that day */
function renderDial() {
  const days = 30, cx = 160, cy = 170, r0 = 112;
  const perDay = Array(days + 1).fill(0);
  const upcoming = state.items.filter(it => it._daysLeft != null && it._daysLeft >= 0);
  for (const it of upcoming) if (it._daysLeft <= days) perDay[it._daysLeft]++;
  const ticks = perDay.map((n, d) => {
    const a = Math.PI - (d / days) * Math.PI;
    const len = n ? 14 + Math.min(n, 6) * 6 : d % 7 === 0 ? 12 : 8;
    const x1 = cx + r0 * Math.cos(a), y1 = cy - r0 * Math.sin(a);
    const x2 = cx + (r0 + len) * Math.cos(a), y2 = cy - (r0 + len) * Math.sin(a);
    const when = d === 0 ? '今天' : `${d} 天後`;
    return `<line class="tick ${n ? 'has' : d % 7 === 0 ? 'wk' : ''}" x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}">${n ? `<title>${when}：${n} 件截止</title>` : ''}</line>`;
  }).join('');
  $('#dial-svg').innerHTML = ticks;

  const next = upcoming.sort((a, b) => a._daysLeft - b._daysLeft)[0];
  const within = upcoming.filter(it => it._daysLeft <= days).length;
  $('#dial-next').innerHTML = next ? `最近截止　<button type="button" class="link-btn" data-open="${esc(next.id)}">${esc(next.title)}</button>` : '';
  $('#dial-summary').textContent = `未來 ${days} 天共有 ${within} 件截止。` + (next ? `最近一件是「${next.title}」，${next._daysLeft === 0 ? '今天' : `${next._daysLeft} 天後`}截止。` : '');
  $('#dial-center').innerHTML = next
    ? `<span class="dial-num">${next._daysLeft === 0 ? '今天' : `${next._daysLeft}<small>天</small>`}</span>
       <span class="dial-cap">${next._daysLeft === 0 ? '截止' : '後截止'}，未來 30 天共 ${within} 件</span>
`
    : `<span class="dial-num">∞</span><span class="dial-cap">未來 30 天沒有截止的項目</span>`;
}

/* Ticker: this week's new items (else changed). Second copy is for the seamless loop only. */
function renderTicker(generatedAt) {
  let list = state.items.filter(it => it._update === '本週新增');
  let label = '本週新增';
  if (!list.length) { list = state.items.filter(it => it._update === '本週變更'); label = '本週變更'; }
  const el = $('#ticker');
  if (!list.length) {
    el.innerHTML = `<span class="ticker-label">本週沒有新增或變更，上次更新 ${esc(fmtDate(generatedAt.slice(0, 10)))}</span>`;
    return;
  }
  const total = list.length;
  list = [...list].sort((a, b) => (a.deadline || '9999').localeCompare(b.deadline || '9999')).slice(0, 24);
  const group = hidden => `<span class="ticker-group"${hidden ? ' aria-hidden="true"' : ''}>
    <span class="ticker-label">${label} ${total} 筆</span>
    ${list.map((it, i) => `<span class="sep${i % 2 ? ' o' : ''}"></span><button type="button" data-open="${esc(it.id)}"${hidden ? ' tabindex="-1"' : ''}>${esc(it.title)}</button>`).join('')}
    <span class="sep o"></span></span>`;
  el.innerHTML = `<div class="ticker-track" style="animation-duration:${Math.max(40, list.length * 6)}s">${group(false)}${group(true)}</div>`;
}

/* ── 來源頁 ── */
const CATEGORY_LABEL = { gov: '政府/法人', institution: '機構', museum: '館方', platform: '徵件平台', social: '社群' };
const METHOD_LABEL = { rss: 'RSS', html: '網頁', instagram: 'IG API', manual: '人工提交' };

async function renderSources() {
  try {
    const res = await fetch(CONFIG.sourcesUrl, { cache: 'no-cache' });
    const data = await res.json();
    $('#sources-note').textContent = data.note || '';
    $('#sources-body').innerHTML = data.sources.map(s => {
      const url = safeUrl(s.url);
      const name = url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(s.name)}</a>` : esc(s.name);
      let st = '<span class="state wait">尚未執行</span>';
      if (s.error) st = `<span class="state err">${esc(s.error)}</span>`;
      else if (s.last_ok) st = `<span class="state ok">正常・${esc(fmtDate(s.last_ok.slice(0, 10)))}${s.item_count != null ? `・${s.item_count} 筆` : ''}</span>`;
      else if (s.note) st = `<span class="state wait">${esc(s.note)}</span>`;
      return `<tr><td>${name}</td><td>${esc(CATEGORY_LABEL[s.category] || s.category)}</td><td>${esc(s.region)}</td><td>${esc(METHOD_LABEL[s.method] || s.method)}</td><td>${st}</td></tr>`;
    }).join('');
  } catch (e) {
    $('#sources-note').textContent = '來源狀態載入失敗。';
  }
}

/* ── 頁面切換 ── */
function applyView() {
  const view = location.hash === '#sources' ? 'sources' : 'list';
  $('#view-list').hidden = view !== 'list';
  $('#view-sources').hidden = view !== 'sources';
  document.querySelectorAll('[data-view-link]').forEach(a => a.classList.toggle('is-active', a.dataset.viewLink === view));
  if (view === 'sources') renderSources();
}

/* ── 事件 ── */
function bindEvents() {
  $('#facets').addEventListener('change', e => {
    const t = e.target;
    if (!t.matches('input[data-facet]')) return;
    const set = state.selected[t.dataset.facet];
    t.checked ? set.add(t.value) : set.delete(t.value);
    renderAll();
  });
  $('#active-chips').addEventListener('click', e => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    state.selected[chip.dataset.facet].delete(chip.dataset.value);
    renderAll();
  });
  $('#clear-filters').addEventListener('click', () => {
    for (const f of FACETS) state.selected[f.key].clear();
    state.q = '';
    $('#q').value = '';
    renderAll();
  });
  let qTimer;
  $('#q').addEventListener('input', e => {
    clearTimeout(qTimer);
    qTimer = setTimeout(() => { state.q = e.target.value.toLowerCase().trim(); renderAll(); }, 150);
  });
  $('#sort').addEventListener('change', e => { state.sort = e.target.value; renderAll(); });
  $('#show-closed').addEventListener('change', e => { state.showClosed = e.target.checked; renderAll(); });
  document.querySelectorAll('[data-layout]').forEach(b => b.addEventListener('click', () => { state.layout = b.dataset.layout; renderAll(); }));

  const cards = $('#cards');
  cards.addEventListener('click', e => {
    if (e.target.closest('.fav')) return;          // handled by the favourite listener below
    const card = e.target.closest('.card');
    if (card) openDetail(visible[Number(card.dataset.idx)]);
  });
  cards.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (e.target.closest('.fav')) return;
    const card = e.target.closest('.card');
    if (card) { e.preventDefault(); openDetail(visible[Number(card.dataset.idx)]); }
  });
  $('#detail').addEventListener('click', e => { if (e.target === e.currentTarget) e.currentTarget.close(); });

  $('#ledger').addEventListener('click', e => {
    const b = e.target.closest('[data-stat]');
    if (!b) return;
    const s = STATS[b.dataset.stat];
    const set = state.selected[s.facet];
    set.has(s.value) ? set.delete(s.value) : set.add(s.value);
    if (s.value === '即將截止') set.delete('已截止');
    renderAll();
  });
  document.addEventListener('click', e => {   // ticker items and the dial's nearest-deadline link
    const b = e.target.closest('[data-open]');
    const it = b && state.items.find(x => x.id === b.dataset.open);
    if (it) openDetail(it);
  });

  const filters = $('#filters');
  $('#filters-open').addEventListener('click', e => { e.stopPropagation(); filters.classList.toggle('is-open'); });
  document.addEventListener('click', e => {
    if (filters.classList.contains('is-open') && !filters.contains(e.target)) filters.classList.remove('is-open');
  });

  window.addEventListener('hashchange', applyView);

  /* favourites + identity */
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-fav]');
    if (b) { e.stopPropagation(); toggleFav(b.dataset.fav); }
  });
  $('#whoami').addEventListener('click', () => openGate(Team.session.pass ? 'pick' : 'pass'));
  $('#gate-pass').addEventListener('submit', async e => {
    e.preventDefault();
    const btn = e.submitter || e.currentTarget.querySelector('[type=submit]');
    btn.disabled = true;
    Team.session.pass = $('#gate-pass-input').value.trim();
    const ok = await refreshTeam({ quiet: true }).catch(() => false);
    btn.disabled = false;
    if (!ok) {
      Team.session.pass = '';   // keep only a passphrase the server accepted
      $('#gate-pass-error').textContent = Team.message(team.lastError || { code: 'bad_pass' });
      $('#gate-pass-input').select();
      return;
    }
    $('#gate-pass-input').value = '';
    renderAll();
    openGate('pick');
  });
  $('#pick-list').addEventListener('click', e => {
    const b = e.target.closest('[data-pick]');
    if (!b) return;
    team.me = b.dataset.pick;
    Team.session.user = team.me;
    closeGate();
    rerenderAfterTeamChange();
    toast(`${userById(team.me).name} 上線中`);
  });
  document.querySelectorAll('[data-gate-skip]').forEach(b => b.addEventListener('click', () => {
    sessionStorage.setItem('oc.skip', '1');
    closeGate();
  }));
  $('#gate-logout').addEventListener('click', () => {
    team.me = '';
    Team.session.user = '';
    Team.session.pass = '';
    team.users = []; team.favs = new Map();
    state.selected.fav.clear();
    closeGate();
    rerenderAfterTeamChange();
    toast('已登出這台電腦');
  });
  // pick up teammates' new favourites when coming back to the tab
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState === 'visible' && await refreshTeam({ quiet: true })) rerenderAfterTeamChange();
  });

  $('#submit-open').addEventListener('click', openSubmit);
  $('#submit').querySelector('[data-sub-close]').addEventListener('click', () => $('#submit').close());
  $('#sub-form').addEventListener('submit', sendSubmit);
}

/* ── 提交消息（網頁表單 → 後台試算表「人工提交」） ── */
function openSubmit() {
  if (!Team.enabled()) {   // no backend: fall back to the GitHub issue form
    if (CONFIG.repo) window.open(`https://github.com/${CONFIG.repo}/issues/new?template=submit-call.yml`, '_blank', 'noopener');
    return;
  }
  if (!team.me) {
    toast('先選擇使用者，才能提交消息');
    openGate(Team.session.pass ? 'pick' : 'pass');
    return;
  }
  $('#sub-error').textContent = '';
  $('#submit').showModal();
  $('#sub-form').elements.title.focus();
}

function readSubmit(form) {
  const f = form.elements;
  const checked = name => [...form.querySelectorAll(`input[name="${name}"]:checked`)].map(i => i.value);
  return {
    title: f.title.value.trim(), url: f.url.value.trim(), type: f.type.value, region: f.region.value,
    deadline: f.deadline.value, org: f.org.value.trim(), fields: checked('fields'),
    eligibility: checked('eligibility'), amount: f.amount.value.trim(), fee: f.fee.value,
    summary: f.summary.value.trim(), via: f.via.value,
  };
}

/* Same checks as the backend, so most mistakes are caught before sending */
function checkSubmit(sub) {
  if (!sub.title) return ['missing_title', 'title'];
  if (!/^https?:\/\/[^\s<>"']+$/.test(sub.url)) return ['bad_url', 'url'];
  if (!sub.type) return ['missing_type', 'type'];
  if (!sub.region) return ['missing_region', 'region'];
  if (sub.deadline && !/^20\d\d-\d\d-\d\d$/.test(sub.deadline)) return ['bad_deadline', 'deadline'];
  return null;
}

async function sendSubmit(e) {
  e.preventDefault();
  const form = e.currentTarget;
  const btn = form.querySelector('[type=submit]');
  const sub = readSubmit(form);
  const bad = checkSubmit(sub);
  if (bad) {
    $('#sub-error').textContent = Team.message({ code: bad[0] });
    form.elements[bad[1]].focus();
    return;
  }
  btn.disabled = true;
  btn.textContent = '送出中…';
  $('#sub-error').textContent = '';
  try {
    await Team.submit(Team.session.pass, team.me, sub);
    form.reset();
    $('#submit').close();
    toast('已送出，約一小時內會出現在網站上');
  } catch (err) {
    $('#sub-error').textContent = Team.message(err);
    if (err.code === 'unknown_user' || err.code === 'bad_pass') {
      $('#submit').close();
      await refreshTeam({ quiet: true });
      rerenderAfterTeamChange();
      openGate(Team.session.pass ? 'pick' : 'pass');
    }
  } finally {
    btn.disabled = false;
    btn.textContent = '送出';
  }
}

/* ── 啟動 ── */
async function init() {
  readUrl();
  $('#q').value = state.q;
  $('#sort').value = state.sort;
  $('#show-closed').checked = state.showClosed;
  bindEvents();
  applyView();
  try {
    const res = await fetch(CONFIG.dataUrl, { cache: 'no-cache' });
    if (!res.ok) throw new Error(res.status);
    const data = await res.json();
    state.weekKey = (data.generated_at || '').slice(0, 10);
    state.items = enrich(data.items || [], state.weekKey);
    $('#sample-banner').hidden = !data.sample;
    renderLedger(data.generated_at || '');
    renderAll();
  } catch (e) {
    $('#count').textContent = '資料載入失敗，請稍後再試。';
    console.error('load failed', e);
  }
  await initTeam();
}

async function initTeam() {
  if (!Team.enabled()) return;
  team.me = Team.session.user;
  renderWhoami();
  if (await refreshTeam()) rerenderAfterTeamChange();
  if (!team.me && !sessionStorage.getItem('oc.skip')) openGate(Team.session.pass ? 'pick' : 'pass');
}

init();
