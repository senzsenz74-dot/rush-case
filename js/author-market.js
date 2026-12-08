// Биржа авторских кейсов (09.12, раскладка «Сцена + лента», новый стиль CS2; владелец: «чтобы было понятно, что делать»):
// сверху бегущая строка; сцена выбранного кейса — слева «Стоимость кейса», % за сутки и график (линия/свечи),
// в центре крупно 3D-кейс (js/author-view.js), справа зелёная «Открыть кейс» и прогноз «выше / ниже» (общий банк);
// ниже лента карточек кейсов с вкладками Все/Растут/Падают/Новые и пояснение про стоимость («Что внутри» владелец убрал).
// Сервер: author_market_list / _tops / _chart, author_bets_view / author_bet, author_sell (supabase/author_cases.sql).
const periods = { '7d': '7 дн', '30d': '1 мес', '90d': '3 мес', '180d': '6 мес', '1y': 'Год', all: 'Всё' };
const shortDate = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' });
const longDate = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
const fullDate = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const num = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const at = p => new Date(p.at);
const pctOf = (v, p) => (p != null && +p > 0 ? (+v - +p) / +p * 100 : null);
const pctTxt = p => p == null ? '—' : (p > 0 ? '▲ +' : p < 0 ? '▼ ' : '') + num.format(Math.round(p * 100) / 100) + '%';
const trend = p => p > 0 ? 'is-up' : p < 0 ? 'is-down' : '';
const sparkSvg = pts => {
  const v = (pts || []).map(Number); if (v.length < 2) return '<svg class="mk-spark" viewBox="0 0 100 30"></svg>';
  const lo = Math.min(...v), hi = Math.max(...v), k = hi - lo || 1;
  const d = v.map((y, i) => (i ? 'L' : 'M') + (i * 100 / (v.length - 1)).toFixed(1) + ',' + (27 - (y - lo) / k * 24).toFixed(1)).join('');
  return `<svg class="mk-spark ${trend(v.at(-1) - v[0])}" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true"><path d="${d}L100,30L0,30Z"/><path d="${d}"/></svg>`;
};

// ---- график: «линия» или «свечи», снизу столбики открытий; наведение и стрелки показывают точку
function drawChart(container, points, mode, fmt) {
  const svg = container.querySelector('svg'), tooltip = container.querySelector('output');
  // свечи: точки собираются в группы (открытие, максимум, минимум, закрытие, открытий)
  const C = Math.max(1, Math.min(36, points.length - 1));
  const slots = mode === 'candle' ? Array.from({ length: C }, (_, i) => {
    const a = Math.floor(i * (points.length - 1) / C), b = Math.max(a + 1, Math.floor((i + 1) * (points.length - 1) / C));
    const g = points.slice(a, Math.min(points.length, b + 1)).map(p => +p.value);
    return { at: points[Math.min(b, points.length - 1)].at, o: g[0], c: g.at(-1), h: Math.max(...g), l: Math.min(...g),
      volume: points.slice(a + 1, b + 1).reduce((n, p) => n + +p.volume, 0) };
  }) : points.map(p => ({ at: p.at, o: +p.value, c: +p.value, h: +p.value, l: +p.value, volume: +p.volume }));
  const lows = slots.map(s => s.l), highs = slots.map(s => s.h);
  const low = Math.min(...lows), high = Math.max(...highs);
  const pad = Math.max((high - low) * .14, .5), top = high + pad, bottom = Math.max(0, low - pad);
  const vMax = Math.max(1, ...slots.map(s => s.volume));
  const up = slots.at(-1).c >= slots[0].o;
  let active = null, width = 0, right = 0;
  const left = 8, yMin = 12, yMax = 158, base = 212;
  const x = i => left + (right - left) * (slots.length === 1 ? .5 : mode === 'candle' ? (i + .5) / slots.length : i / (slots.length - 1));
  const y = v => yMax - (v - bottom) / (top - bottom) * (yMax - yMin);
  function highlight(i) {
    active = i;
    const cur = svg.querySelector('.mk-cursor');
    tooltip.hidden = i === null; cur.setAttribute('visibility', i === null ? 'hidden' : 'visible');
    if (i === null) return;
    const s = slots[i], px = x(i);
    cur.querySelector('line').setAttribute('x1', px); cur.querySelector('line').setAttribute('x2', px);
    cur.querySelector('circle').setAttribute('cx', px); cur.querySelector('circle').setAttribute('cy', y(s.c));
    tooltip.innerHTML = `<time>${fullDate.format(new Date(s.at))}</time>` + (mode === 'candle'
      ? `<span>Откр. ${fmt(s.o)}</span><span>Макс. ${fmt(s.h)}</span><span>Мин. ${fmt(s.l)}</span><span>Закр. ${fmt(s.c)}</span>`
      : `<span>Цена ${fmt(s.c)}</span>`) + `<span>Открытий ${s.volume}</span>`;
    tooltip.style.left = Math.max(0, Math.min(width - tooltip.offsetWidth, px + 14)) + 'px';
  }
  function paint() {
    width = Math.max(280, container.clientWidth); right = width - (width < 520 ? 58 : 76);
    svg.setAttribute('viewBox', `0 0 ${width} 232`);
    const grid = Array.from({ length: 5 }, (_, i) => {
      const v = bottom + (top - bottom) * i / 4, py = y(v);
      return `<path class="mk-grid" d="M${left} ${py.toFixed(1)}H${right}"/><text x="${right + 8}" y="${(py + 4).toFixed(1)}">${num.format(Math.round(v * 100) / 100)}</text>`;
    }).join('');
    const step = (right - left) / slots.length, bw = Math.max(1.5, Math.min(14, step * .62));
    const vols = slots.map((s, i) => s.volume ? `<rect class="${mode === 'candle' ? (s.c >= s.o ? 'is-up' : 'is-down') : ''}" x="${(x(i) - bw / 2).toFixed(1)}" width="${bw.toFixed(1)}" y="${(base - 36 * s.volume / vMax).toFixed(1)}" height="${(36 * s.volume / vMax).toFixed(1)}"/>` : '').join('');
    let body;
    if (mode === 'candle') {
      body = '<g class="mk-candles">' + slots.map((s, i) => {
        const cx = x(i).toFixed(1), y1 = y(Math.max(s.o, s.c)), y2 = y(Math.min(s.o, s.c));
        return `<g class="${s.c >= s.o ? 'is-up' : 'is-down'}"><line x1="${cx}" x2="${cx}" y1="${y(s.h).toFixed(1)}" y2="${y(s.l).toFixed(1)}"/><rect x="${(x(i) - bw / 2).toFixed(1)}" y="${y1.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(1.5, y2 - y1).toFixed(1)}"/></g>`;
      }).join('') + '</g>';
    } else {
      const line = slots.map((s, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ',' + y(s.c).toFixed(1)).join('');
      body = `<defs><linearGradient id="mkFill" x2="0" y2="1"><stop stop-color="currentColor" stop-opacity=".32"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs>
        <g class="mk-lineg ${up ? 'is-up' : 'is-down'}"><path fill="url(#mkFill)" d="${line}L${x(slots.length - 1).toFixed(1)},${yMax}L${x(0).toFixed(1)},${yMax}Z"/><path class="mk-line" d="${line}"/></g>`;
    }
    const n = width < 520 ? 3 : 6, idx = [...new Set(Array.from({ length: n }, (_, i) => Math.round(i * (slots.length - 1) / (n - 1 || 1))))];
    const span = new Date(slots.at(-1).at) - new Date(slots[0].at);   // короткий период — с часами, иначе даты повторяются
    const tf = span < 86400000 ? new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' })
      : span < 4 * 86400000 ? new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit' }) : shortDate;
    const labels = idx.map((i, j) => `<text x="${x(i).toFixed(1)}" y="229" text-anchor="${j === 0 ? 'start' : j === idx.length - 1 ? 'end' : 'middle'}">${tf.format(new Date(slots[i].at))}</text>`).join('');
    const last = slots.at(-1).c;
    svg.innerHTML = grid + body + `<path class="mk-grid" d="M${left} ${base}H${right}"/><g class="mk-vol">${vols}</g>` + labels +
      `<g class="mk-last ${up ? 'is-up' : 'is-down'}"><path d="M${left} ${y(last).toFixed(1)}H${right}"/><circle class="mk-now" cx="${x(slots.length - 1).toFixed(1)}" cy="${y(last).toFixed(1)}" r="4"/><rect x="${right + 2}" y="${(y(last) - 9).toFixed(1)}" width="${width - right - 2}" height="18" rx="2"/><text x="${right + 8}" y="${(y(last) + 4).toFixed(1)}">${num.format(last)}</text></g>` +
      `<g class="mk-cursor" visibility="hidden"><line y1="${yMin}" y2="${base}"/><circle r="4"/></g>`;
    highlight(active);
  }
  const pick = e => Math.max(0, Math.min(slots.length - 1, Math.round(((e.clientX - svg.getBoundingClientRect().left) / svg.getBoundingClientRect().width * width - left) / (right - left) * (mode === 'candle' ? slots.length : slots.length - 1) - (mode === 'candle' ? .5 : 0))));
  svg.onpointermove = e => highlight(pick(e));
  svg.onpointerleave = () => { if (document.activeElement !== svg) highlight(null); };
  svg.onfocus = () => highlight(active ?? slots.length - 1);
  svg.onblur = () => highlight(null);
  svg.onkeydown = e => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    highlight(e.key === 'Home' ? 0 : e.key === 'End' ? slots.length - 1 : Math.max(0, Math.min(slots.length - 1, (active ?? slots.length - 1) + (e.key === 'ArrowRight' ? 1 : -1))));
  };
  paint();
  const ro = new ResizeObserver(() => { if (container.isConnected) paint(); else ro.disconnect(); });
  ro.observe(container);
  return () => ro.disconnect();
}

// снимок из мастерской — кейс на ровном фоне; фон обрезаем (fitCatalogCover витрины), результат запоминаем
const crops = new Map();
function cropAll(box, cover) {
  if (!cover) return;
  box.querySelectorAll('img[data-crop]').forEach(im => {
    const k = im.getAttribute('src'); if (!k?.startsWith('data:image/jpeg')) return;
    if (crops.has(k)) { im.src = crops.get(k); return; }
    im.addEventListener('load', () => { if (im.src.startsWith('data:image/webp')) crops.set(k, im.src); });
    cover(im);
  });
}

// ---- ставка «вырастет / упадёт» (09.12): общий банк по кейсу и раунду, сайт берёт 10% банка проигравших
const hm = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' });
const dm = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' });
const roundTxt = (span, at, end) => span === '1h' ? hm.format(new Date(at)) + '–' + hm.format(new Date(end)) : dm.format(new Date(at)) + ' 00:00 – ' + dm.format(new Date(end)) + ' 00:00';
const leftTxt = ms => { const t = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), sec = t % 60;
  return (h ? h + ' ч ' : '') + String(m).padStart(h ? 2 : 1, '0') + ' мин ' + String(sec).padStart(2, '0') + ' с'; };
// сколько получит игрок на рубль ставки, если угадает: 1 + 0.9 × банк другой стороны / (банк своей стороны + его ставка)
const multOf = (mine, other, add, fee = .1) => other > 0 ? 1 + (1 - fee) * other / (mine + add) : null;

export async function mountMarket(root, id, { rpc, esc, preview, prc, skin, img, cover, low, user, auth, deposit }) {
  if (!root.isConnected) return;
  // живой 3D-кейс в центре сцены; «Экономная графика» или нет WebGL — картинка
  let viewer = null;
  const view3d = async () => {
    if (low?.()) return null;
    if (viewer && (await viewer)?.alive === false) viewer = null;   // просмотрщик выключился (сброс видеокарты) — создаём новый
    return (viewer ||= import('./author-view.js?v=8').then(m => m.mountView()).catch(() => null));
  };
  const fmt = v => prc(v);
  root.innerHTML = `<div class="mk">
    <header class="mk-head"><a class="mk-back" href="#/cases">‹ Кейсы</a><h1>Биржа кейсов</h1><span class="mk-live"><i></i>Торги идут</span>
      <nav><a class="mk-mine" href="#/my-cases">Мои кейсы</a><a class="pf2-dep mk-create" href="#/author-editor">＋ Создать свой кейс</a></nav></header>
    <div class="mk-tape" aria-label="Стоимость авторских кейсов"><div class="mk-tape-run" data-tape></div></div>
    <section class="mk-stage" data-detail aria-live="polite"><p class="mk-empty">Загружаем биржу…</p></section>
    <section class="mk-shelf" aria-label="Все кейсы на бирже">
      <header><nav class="mk-tabs" aria-label="Показать"><button type="button" data-tab="all" aria-pressed="true">Все</button><button type="button" data-tab="up" aria-pressed="false">▲ Растут</button><button type="button" data-tab="down" aria-pressed="false">▼ Падают</button><button type="button" data-tab="fresh" aria-pressed="false">Новые</button></nav>
        <input type="search" maxlength="60" placeholder="Найти кейс" aria-label="Найти кейс на бирже"></header>
      <div class="mk-rail" data-rows></div>
      <button type="button" class="mk-more" data-more hidden>Показать ещё</button>
    </section>
    <section class="mk-inside" data-inside></section>
  </div>`;
  const q = s => root.querySelector(s);
  const detail = q('[data-detail]'), list = q('[data-rows]'), search = q('input[type=search]'), more = q('[data-more]'), inside = q('[data-inside]');
  let liveTimer = 0, rows = [], currentId = id, period = '30d', mode = 'line', tab = 'all', version = 0, listVersion = 0, searchTimer, disconnect, selling = false;
  const pageSize = 24;
  const pc = r => pctOf(r.value, r.prev) ?? 0;
  const TABS = { all: () => true, up: r => pc(r) > 0, down: r => pc(r) < 0, fresh: r => Date.now() - new Date(r.since) < 7 * 86400000 };
  const go = cid => { // выбор без перезагрузки страницы (адрес меняется без перехода роутера)
    if (!cid || cid === currentId && detail.dataset.ready) return;
    currentId = cid; history.replaceState(null, '', '#/case-market/' + cid); markRows(); load();
    detail.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  function markRows() { list.querySelectorAll('[data-id]').forEach(r => r.toggleAttribute('aria-current', r.dataset.id === currentId)); }
  function sorted() {
    const L = rows.filter(TABS[tab]);
    return tab === 'up' ? L.sort((a, b) => pc(b) - pc(a)) : tab === 'down' ? L.sort((a, b) => pc(a) - pc(b))
      : tab === 'fresh' ? L.sort((a, b) => new Date(b.since) - new Date(a.since)) : L;
  }
  // лента карточек: картинка, название, автор, стоимость, % за сутки, мини-график недели
  function showList() {
    root.querySelectorAll('[data-tab]').forEach(b => { b.setAttribute('aria-pressed', String(b.dataset.tab === tab)); b.dataset.n = rows.filter(TABS[b.dataset.tab]).length; });
    list.innerHTML = sorted().map(c => {
      const p = pctOf(c.value, c.prev), fresh = Date.now() - new Date(c.since) < 3 * 86400000;
      return `<a class="mk-card" href="#/case-market/${esc(c.id)}" data-id="${esc(c.id)}" ${c.id === currentId ? 'aria-current="true"' : ''}>
        ${fresh ? '<i class="mk-new">New</i>' : ''}<img src="${preview(c)}" data-crop alt="">
        <b>${esc(c.title)}</b><small>${esc(c.author || 'Игрок')}</small>
        <span class="mk-card-q"><span>${fmt(c.value)}</span><em class="${trend(p)}">${pctTxt(p)}</em></span>${sparkSvg(c.spark)}</a>`;
    }).join('') || '<p class="mk-empty">' + (tab === 'up' ? 'Сегодня никто не вырос' : tab === 'down' ? 'Сегодня никто не упал' : tab === 'fresh' ? 'За неделю новых кейсов нет' : 'Кейсов не найдено') + '</p>';
    cropAll(list, cover);
  }
  async function fetchPage(append = false) {
    const request = ++listVersion; more.disabled = true;
    const page = await rpc('author_market_list', { p_search: search.value.trim(), p_offset: append ? rows.length : 0 });
    if (request !== listVersion || !list.isConnected) return;
    rows = (append ? rows : []).concat(page.slice(0, pageSize));
    more.hidden = page.length <= pageSize; more.disabled = false;
    showList();
  }
  async function updateList(append) {
    try { await fetchPage(append); } catch (err) { if (list.isConnected) { list.innerHTML = '<p class="mk-empty">' + esc(err.message) + '</p>'; more.hidden = false; more.disabled = false; } }
  }
  function drawTape(t) {
    const tape = (t.ticker || []).map(c => `<button type="button" data-id="${esc(c.id)}"><b>${esc(c.title)}</b><span>${fmt(c.value)}</span><em class="${trend(c.pct)}">${pctTxt(c.pct)}</em></button>`).join('');
    const run = q('[data-tape]');
    if (tape) { const reps = Math.max(2, Math.ceil(12 / Math.max(1, t.ticker.length)) * 2); run.innerHTML = tape.repeat(reps); run.style.setProperty('--dur', Math.max(25, t.ticker.length * reps * 3.2) + 's'); }
    else q('.mk-tape').hidden = true;
  }
  root.onclick = e => {
    const r = e.target.closest('.mk-card');
    if (r && !e.ctrlKey && !e.metaKey) { e.preventDefault(); return go(r.dataset.id); }
    const t = e.target.closest('.mk-tape [data-id]'); if (t) return go(t.dataset.id);
    const tb = e.target.closest('[data-tab]'); if (tb) { tab = tb.dataset.tab; return showList(); }
  };
  try {
    const [, tops] = await Promise.all([fetchPage(), rpc('author_market_tops', {}).catch(() => ({}))]);
    if (!detail.isConnected) return;
    drawTape(tops || {});
    if (!rows.length) {
      q('.mk-shelf').hidden = true;
      detail.innerHTML = '<div class="mk-none"><h2>На бирже пока нет кейсов</h2><p>Здесь появятся авторские кейсы, прошедшие модерацию.</p><a class="pf2-dep" href="#/author-editor">Создать свой кейс</a></div>'; return;
    }
    currentId = id || rows[0].id; markRows();
    more.onclick = () => updateList(true);
    search.oninput = () => {
      ++listVersion; clearTimeout(searchTimer); more.hidden = true; rows = []; list.innerHTML = '<p class="mk-empty">Ищем…</p>';
      searchTimer = setTimeout(() => { if (list.isConnected) updateList(false); }, 180);
    };
  } catch (err) {
    detail.innerHTML = '<p class="mk-empty">' + esc(err.message) + '</p><button class="mk-sell" type="button">Повторить</button>';
    detail.querySelector('button').onclick = () => mountMarket(root, id, { rpc, esc, preview, prc, skin, img, cover, low, user, auth, deposit }); return;
  }

  // ---- прогноз «вырастет / упадёт» (правая колонка сцены)
  let bet = { span: '1h', side: null, amt: 100, view: null, box: null, id: null, value: 0, timer: 0, busy: false, msg: '' };
  function bets(box, cid, value) {
    clearInterval(bet.timer);
    Object.assign(bet, { box, value, msg: '' }); if (bet.id !== cid) Object.assign(bet, { id: cid, side: null, view: null });
    let tick = 0;
    bet.timer = setInterval(() => {
      if (!box.isConnected) return clearInterval(bet.timer);
      const v = bet.view?.rounds?.[bet.span]; if (!v) return;
      const left = new Date(v.next.closes) - Date.now(), el = box.querySelector('[data-left]');
      if (el) el.textContent = left > 0 ? leftTxt(left) : 'закрыт';
      if (left <= 0 && left > -1500 || ++tick % 20 === 0) loadBets();   // новый раунд или раз в 20 с — свежие банки
    }, 1000);
    loadBets();
  }
  async function loadBets() {
    const cid = bet.id;
    try { const v = await rpc('author_bets_view', { p_id: cid }); if (cid === bet.id) { bet.view = v; if (document.activeElement?.dataset.amt == null) drawBets(); } }
    catch (err) { if (bet.box?.isConnected) bet.box.innerHTML = '<p class="mk-bet-msg">' + esc(err.message) + '</p>'; }
  }
  function drawBets() {
    const box = bet.box, V = bet.view; if (!box?.isConnected || !V) return;
    const R = V.rounds[bet.span], nx = R.next, cu = R.cur, last = R.last;
    const mineNext = nx.my_side, closed = new Date(nx.closes) <= Date.now();
    const why = V.author ? 'Это ваш кейс — прогноз на него делать нельзя.' : !V.open ? 'Кейс выкуплен сайтом — прогнозы закрыты.'
      : user?.() && !V.dep ? 'Прогнозы — только для игроков, которые пополняли баланс.'
      : V.live < V.need ? `Прогнозы откроются, когда у кейса будет ${V.need}+ открытий за неделю (сейчас ${V.live}).` : '';
    // порядок как в торговых приложениях (владелец 09.12): сумма → две цветные кнопки; первое нажатие просит подтвердить, второе ставит
    const can = !why && !mineNext && !closed && user?.();
    const side = (k, label) => { const mine = +nx[k], other = +nx[k === 'up' ? 'down' : 'up'], m = multOf(mine, other, mineNext ? 0 : bet.amt, V.fee), arm = bet.side === k;
      return `<button type="button" class="mk-side mk-side-${k}${arm ? ' is-arm' : ''}" data-side="${k}" aria-pressed="${arm || mineNext === k}" ${can || mineNext === k ? '' : 'disabled'}>
        <b>${arm ? 'Подтвердить' : label}</b><small>${arm ? num.format(bet.amt) + ' ₽ · ' + (k === 'up' ? 'выше' : 'ниже') : m ? 'выплата ×' + num.format(Math.floor(m * 100) / 100) : 'пока никто против'}</small></button>`; };
    const res = r => r === 'up' ? '<em class="is-up">▲ вырос</em>' : r === 'down' ? '<em class="is-down">▼ упал</em>' : '<em>не изменился — возврат</em>';
    const mineCur = cu.my_side ? `<p class="mk-bet-msg">Идёт ваш раунд: ${cu.my_side === 'up' ? '▲' : '▼'} ${fmt(cu.my_amount)}, итог в ${hm.format(new Date(cu.ends))}</p>` : '';
    box.innerHTML = `<div class="mk-bet-h"><h3>Прогноз</h3><div class="mk-seg" role="group" aria-label="Срок">
        <button type="button" data-span="1h" aria-pressed="${bet.span === '1h'}">1 час</button><button type="button" data-span="24h" aria-pressed="${bet.span === '24h'}">24 часа</button></div></div>
      <p class="mk-bet-q">Стоимость кейса через ${bet.span === '1h' ? 'час' : 'сутки'} будет выше или ниже?</p>
      ${why ? `<p class="mk-bet-msg">${why}</p>${user?.() && !V.dep && !V.author ? '<button type="button" class="pf2-dep mk-dep" data-deposit>Пополнить баланс</button>' : ''}` : `
      ${can ? `<label class="mk-bet-amt"><span>Сумма</span><span class="mk-amt-in"><input type="number" min="${V.min}" max="${V.max}" step="10" value="${bet.amt}" data-amt aria-label="Сумма прогноза"><i>₽</i></span>
        ${[100, 500, 1000].map(v => `<button type="button" data-chip="${v}">+${num.format(v)}</button>`).join('')}</label>` : ''}
      <div class="mk-bet-sides">${side('up', '▲ Выше')}${side('down', '▼ Ниже')}</div>
      ${mineNext ? `<p class="mk-bet-msg is-ok">Ваш прогноз ${mineNext === 'up' ? '▲ выше' : '▼ ниже'} — ${fmt(nx.my_amount)}. Итог в ${hm.format(new Date(nx.ends))}${bet.span === '24h' ? ' ' + dm.format(new Date(nx.ends)) : ''}.</p>`
        : !user?.() ? '<button type="button" class="mk-sell" data-login>Войдите, чтобы сделать прогноз</button>' : ''}`}
      ${bet.msg ? `<p class="mk-bet-msg">${esc(bet.msg)}</p>` : ''}${mineCur}
      <p class="mk-bet-foot">Раунд ${roundTxt(bet.span, nx.at, nx.ends)} · приём ещё <b data-left>${closed ? 'закрыт' : leftTxt(new Date(nx.closes) - Date.now())}</b>${last ? ' · прошлый: ' + res(last.result) : ''}</p>
      <details class="mk-how"><summary>Как это работает?</summary><p>Ставки на «выше» и «ниже» собираются в общий банк. Кто угадал, делит ставки тех, кто не угадал, пропорционально своей ставке; сайт берёт ${Math.round(V.fee * 100)}% банка проигравших. Если цена не изменилась или ставки только с одной стороны — всем возврат. Ставка ${V.min}–${num.format(V.max)} ₽, одна на раунд.</p></details>`;
  }
  async function placeBet() {
    if (bet.busy || !bet.side) return;
    bet.busy = true; bet.msg = '';
    clearTimeout(bet.armT);
    try { bet.view = await rpc('author_bet', { p_id: bet.id, p_span: bet.span, p_side: bet.side, p_amount: bet.amt }); bet.side = null; }
    catch (err) { bet.msg = err.message; } finally { bet.busy = false; drawBets(); }
  }

  // ---- сцена выбранного кейса: слева стоимость и график, в центре 3D, справа «Открыть» и прогноз; ниже — что внутри
  async function load(confirm = false, notice = '') {
    const request = ++version;
    disconnect?.(); detail.setAttribute('aria-busy', 'true');
    try {
      const data = await rpc('author_market_chart', { p_id: currentId, p_period: period });
      if (!detail.isConnected || request !== version) return;
      const pts = data.points, end = pts.at(-1), value = +end.value;
      const entry = rows.find(c => c.id === currentId);
      if (entry && +entry.value !== value) { entry.value = value; showList(); }
      const dayAgo = [...pts].reverse().find(p => at(p) <= at(end) - 86400000);
      const p24 = entry ? pctOf(entry.value, entry.prev) : dayAgo ? pctOf(value, dayAgo.value) : null;
      const volume = pts.reduce((n, p) => n + +p.volume, 0);
            const canSell = data.mine && !data.sold_at && value > 0;
      detail.dataset.ready = '1';
      detail.innerHTML = `<div class="mk-info">
          <small class="mk-tag">Авторский кейс · ${esc(data.author || 'Игрок')}</small><h2>${esc(data.title)}</h2>
          <span class="mk-label">Стоимость кейса</span>
          <div class="mk-quote"><strong>${fmt(value)}</strong><span class="mk-chip ${trend(p24)}">${pctTxt(p24)} <small>24 ч</small></span></div>
          <div class="mk-chartbox"><div class="mk-chart-h"><div class="mk-seg" role="group" aria-label="Период">${Object.entries(periods).map(([k, v]) => `<button type="button" data-period="${k}" aria-pressed="${period === k}">${v}</button>`).join('')}</div>
            <div class="mk-seg" role="group" aria-label="Вид графика"><button type="button" data-mode="line" aria-pressed="${mode === 'line'}" title="Линия">╱</button><button type="button" data-mode="candle" aria-pressed="${mode === 'candle'}" title="Свечи">▮▯</button></div></div>
            <div class="mk-chart"><svg role="img" tabindex="0" aria-label="Стоимость кейса и открытия. Стрелками можно выбрать точку."></svg><output hidden></output></div></div>
          <dl class="mk-facts"><div><dt>Открытий за период</dt><dd>${volume.toLocaleString('ru-RU')}</dd></div><div><dt>На бирже с</dt><dd>${data.since ? shortDate.format(new Date(data.since)) : '—'}</dd></div></dl>
        </div>
        <div class="mk-cover"><img src="${preview(data)}" data-crop alt="Кейс ${esc(data.title)}"></div>
        <div class="mk-act">
          ${data.sold_at ? '<p class="mk-sold">Кейс выкуплен сайтом' + (data.mine ? ' за ' + fmt(data.sale_price) : '') + '</p>'
            : `<a class="pf2-dep mk-open" href="#/case/a-${esc(data.id)}"><span>Открыть кейс</span>${data.price == null ? '' : '<b>' + fmt(data.price) + '</b>'}</a>`}
          ${notice ? '<p class="mk-notice" role="status">' + esc(notice) + '</p>' : ''}
          ${confirm && canSell ? `<div class="mk-confirm"><p>Продать кейс сайту за ${fmt(value)}? Сумма придёт на баланс, будущие открытия больше не принесут вам 5%.</p><div><button type="button" class="pf2-dep" data-confirm>Продать</button><button type="button" class="mk-sell" data-cancel>Отмена</button></div></div>` : ''}
          ${data.sold_at ? '' : '<div class="mk-bet" data-bet aria-live="polite"><p class="mk-bet-msg">Загружаем прогнозы…</p></div>'}
          ${canSell && !confirm ? `<button type="button" class="mk-sell-link" data-sell>Продать свой кейс сайту за ${fmt(value)}</button>` : ''}
        </div>`;
      inside.innerHTML = `<details class="mk-how"><summary>Откуда берётся стоимость кейса</summary><p>При выходе на биржу кейс стоит 500 ₽. За 30 дней стоимость плавно снижается до нуля, а каждое открытие кейса другими игроками её поднимает: прибавляется 5% оборота кейса за 30 дней с учётом его доли среди всех авторских кейсов. Открытия самого автора и игроков со ставкой на этот кейс не учитываются. Автор может продать кейс сайту по текущей стоимости.</p></details>`;
      cropAll(detail, cover);
      const cov = detail.querySelector('.mk-cover');
      view3d().then(v => {
        if (!v || !v.alive || request !== version || !cov.isConnected) return;   // нет 3D — остаётся картинка
        cov.prepend(v.canvas);
        v.show(data.design, data.id).then(() => { if (cov.isConnected) cov.classList.add('is-3d'); });
      });
      if (!data.sold_at) bets(detail.querySelector('[data-bet]'), data.id, value);
      detail.oninput = e => { const t = e.target; if (t.dataset.amt == null) return;
        bet.amt = Math.max(10, Math.min(5000, Math.round(+t.value || 0))); bet.touched = true; };
      disconnect = drawChart(detail.querySelector('.mk-chart'), pts, mode, fmt);
      // живой график (владелец 09.12): раз в 10 с свежие точки — линия дорисовывается, стоимость и карточка обновляются
      clearInterval(liveTimer);
      liveTimer = setInterval(async () => {
        if (!detail.isConnected) return clearInterval(liveTimer);
        if (document.hidden || detail.querySelector('.mk-chart svg:hover, .mk-chart svg:focus')) return;   // не мешаем смотреть точку
        const req = version;
        try {
          const d = await rpc('author_market_chart', { p_id: currentId, p_period: period });
          if (req !== version || !detail.isConnected) return;
          const v = +d.points.at(-1).value, st = detail.querySelector('.mk-quote strong');
          if (st && st.textContent.replace(/D/g, '') !== String(fmt(v)).replace(/<[^>]+>/g, '').replace(/D/g, '')) {
            st.innerHTML = fmt(v); st.classList.remove('mk-tick'); void st.offsetWidth; st.classList.add('mk-tick');
          }
          disconnect?.(); disconnect = drawChart(detail.querySelector('.mk-chart'), d.points, mode, fmt);
          const e = rows.find(c => c.id === currentId); if (e) e.value = v;
          const cq = list.querySelector(`[data-id="${currentId}"] .mk-card-q span`); if (cq) cq.innerHTML = fmt(v);
          bet.value = v;
        } catch { /* сеть моргнула — попробуем через 10 с */ }
      }, 10000);
      detail.onclick = async e => {
        const b = e.target.closest('button'); if (!b || selling) return;
        if (b.dataset.span) { bet.span = b.dataset.span; bet.side = null; bet.msg = ''; return drawBets(); }
        if (b.dataset.side) {   // первое нажатие — «Подтвердить», второе (за 4 с) — ставка
          if (bet.side === b.dataset.side) return placeBet();
          bet.side = b.dataset.side; clearTimeout(bet.armT); bet.armT = setTimeout(() => { bet.side = null; drawBets(); }, 4000); return drawBets();
        }
        if (b.dataset.chip) { bet.amt = Math.min(5000, (bet.side ? bet.amt : bet.amt === 100 && !bet.touched ? 0 : bet.amt) + +b.dataset.chip); bet.touched = true; bet.side = null; return drawBets(); }
        if (b.hasAttribute('data-place')) return placeBet();
        if (b.hasAttribute('data-login')) return auth?.();
        if (b.hasAttribute('data-deposit')) return deposit?.();
        if (b.dataset.period) { period = b.dataset.period; return load(); }
        if (b.dataset.mode) { mode = b.dataset.mode; return load(); }
        if (b.hasAttribute('data-sell')) { b.disabled = true; return load(true); }
        if (b.hasAttribute('data-cancel')) return load();
        if (b.hasAttribute('data-confirm')) {
          selling = true; b.disabled = true;
          try {
            const sale = await rpc('author_sell', { p_id: currentId, p_expected: value });
            if (detail.isConnected) await load(false, 'Кейс продан. На баланс начислено ' + num.format(sale.amount) + ' ₽.');
          } catch (err) { // цена успела сдвинуться — сразу показываем подтверждение с новой суммой
            if (detail.isConnected) await load(/изменилась/i.test(err.message), /изменилась/i.test(err.message) ? 'Стоимость обновилась — проверьте новую сумму.' : err.message);
          } finally { selling = false; }
        }
      };
    } catch (err) {
      if (!detail.isConnected || request !== version) return;
      detail.innerHTML = '<p class="mk-notice">' + esc(err.message) + '</p><button type="button" class="mk-sell">Повторить</button>';
      detail.onclick = () => load();
    } finally { if (request === version) detail.removeAttribute('aria-busy'); }
  }
  await load();
}
