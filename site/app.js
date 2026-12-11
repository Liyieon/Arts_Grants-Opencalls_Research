'use strict';

/* ── 設定 ── */
const CONFIG = {
  repo: 'Liyieon/Arts_Grants-Opencalls_Research',  // 設定後「提交消息」會連到 Issue 表單
  closingSoonDays: 14,
  dataUrl: '../data/opportunities.json',
  sourcesUrl: '../data/sources_status.json',
};

const STATUS_LABEL = { open: '開放中', soon: '即將截止', rolling: '常態開放', closed: '已截止' };

const FACETS = [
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
  const qs = p.toString();
  history.replaceState(null, '', location.pathname + (qs ? '?' + qs : '') + location.hash);
}

/* ── 繪製：篩選面板 ── */
function renderFacets() {
  const html = FACETS.map(f => {
    const pool = state.items.filter(it => matches(it, f.key));
    const counts = new Map();
    for (const it of pool) for (const v of f.get(it)) if (v) counts.set(v, (counts.get(v) || 0) + 1);
    const all = new Set(state.items.flatMap(f.get).filter(Boolean));
    const values = [...f.order.filter(v => all.has(v)), ...[...all].filter(v => !f.order.includes(v)).sort()];
    if (!values.length) return '';
    const lis = values.map(v => {
      const n = counts.get(v) || 0;
      const checked = state.selected[f.key].has(v) ? 'checked' : '';
      return `<li class="${n ? '' : 'is-zero'}"><label>
        <input type="checkbox" data-facet="${f.key}" value="${esc(v)}" ${checked}>
        <span>${esc(v)}</span><span class="n">${n}</span></label></li>`;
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
  return `<span class="deadline ${cls}">${fmtDate(it.deadline)}</span> <span class="muted">${left}</span>`;
}

function badgesHtml(it) {
  const b = [];
  if (it._update === '本週新增') b.push('<span class="badge new">NEW</span>');
  if (it._update === '本週變更') b.push('<span class="badge changed">已變更</span>');
  if (it._status === 'soon') b.push('<span class="badge soon">即將截止</span>');
  if (it._status === 'closed') b.push('<span class="badge closed">已截止</span>');
  return b.length ? `<div class="badges">${b.join('')}</div>` : '';
}

function cardHtml(it, i) {
  const tags = (it.fields || []).map(t => `<span class="tag">${esc(t)}</span>`).join('');
  return `<li class="card ${it._status === 'closed' ? 'is-closed' : ''}" tabindex="0" data-idx="${i}">
    <div class="card-top"><span class="card-type">${esc(it.type)}</span><span>${esc(it.region)}</span></div>
    <div class="card-main">
      <h3>${esc(it.title)}</h3>
      ${it.title_en ? `<p class="en">${esc(it.title_en)}</p>` : ''}
      <p class="org">${esc(it.org)}</p>
      <div class="tags">${tags}</div>
    </div>
    <div class="card-side">
      ${badgesHtml(it)}
      <div class="meta"><span>截止 ${deadlineHtml(it)}</span><span><strong>${esc(it.amount || '')}</strong></span></div>
    </div>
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
  writeUrl();
}

/* ── 詳情 ── */
function openDetail(it) {
  const url = safeUrl(it.url);
  const row = (k, v) => (v ? `<dt>${k}</dt><dd>${v}</dd>` : '');
  $('#detail-body').innerHTML = `
    <div class="card-top"><span class="card-type">${esc(it.type)}</span><span>${esc(it.region)}</span></div>
    <h2>${esc(it.title)}</h2>
    ${it.title_en ? `<p class="en">${esc(it.title_en)}</p>` : ''}
    ${badgesHtml(it)}
    ${it.change_note ? `<p class="change-note">變更：${esc(it.change_note)}</p>` : ''}
    <dl class="dl">
      ${row('機構', esc(it.org))}
      ${row('截止', deadlineHtml(it))}
      ${row('金額', esc(it.amount))}
      ${row('費用', esc(it.fee))}
      ${row('資格', esc((it.eligibility || []).join('、')))}
      ${row('領域', esc((it.fields || []).join('、')))}
      ${row('摘要', esc(it.summary))}
      ${row('收錄', fmtDate(it.first_seen) + (it.last_changed && it.last_changed !== it.first_seen ? `（更新 ${fmtDate(it.last_changed)}）` : ''))}
      ${row('來源', it.origin === 'inbox' ? `夥伴提交（${esc(it.via || '手動')}）` : '自動蒐集')}
      ${it.enriched === false ? row('整理', '規則擷取，尚未經 AI 校對，請以原始公告為準') : ''}
    </dl>
    ${url ? `<a class="btn-primary" href="${esc(url)}" target="_blank" rel="noopener noreferrer">前往原始公告 ↗</a>` : ''}`;
  $('#detail').showModal();
}

/* ── 頂部統計 ── */
function renderLedger(generatedAt) {
  const open = state.items.filter(it => it._status !== 'closed').length;
  const n = s => state.items.filter(it => it._update === s).length;
  const soon = state.items.filter(it => it._status === 'soon').length;
  $('#ledger').innerHTML = `
    <span>上次更新 <b>${esc(fmtDate(generatedAt.slice(0, 10)))}</b></span>
    <span>收錄 <b>${state.items.length}</b> 筆・開放中 <b>${open}</b></span>
    <span class="k-new">本週新增 <b>${n('本週新增')}</b></span>
    <span class="k-changed">本週變更 <b>${n('本週變更')}</b></span>
    <span class="k-soon">${CONFIG.closingSoonDays} 天內截止 <b>${soon}</b></span>`;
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
    const card = e.target.closest('.card');
    if (card) openDetail(visible[Number(card.dataset.idx)]);
  });
  cards.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const card = e.target.closest('.card');
    if (card) { e.preventDefault(); openDetail(visible[Number(card.dataset.idx)]); }
  });
  $('#detail').addEventListener('click', e => { if (e.target === e.currentTarget) e.currentTarget.close(); });

  const filters = $('#filters');
  $('#filters-open').addEventListener('click', e => { e.stopPropagation(); filters.classList.toggle('is-open'); });
  document.addEventListener('click', e => {
    if (filters.classList.contains('is-open') && !filters.contains(e.target)) filters.classList.remove('is-open');
  });

  window.addEventListener('hashchange', applyView);

  const submit = $('#submit-link');
  if (CONFIG.repo) {
    submit.href = `https://github.com/${CONFIG.repo}/issues/new?template=submit-call.yml`;
  } else {
    submit.setAttribute('aria-disabled', 'true');
    submit.title = 'GitHub repo 尚未設定（site/app.js 的 CONFIG.repo）';
    submit.addEventListener('click', e => e.preventDefault());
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
}

init();
