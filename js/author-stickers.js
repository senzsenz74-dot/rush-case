// Наклейки авторского кейса (этап 2, 09.12): библиотека сайта + надписи игрока + рисовальщик картинки наклейки.
// Общий для мастерской (вкладка «Наклейки» в js/author-cases.js) и для 3D (js/author-look.js → и сцена открытия).
// Наклейка в design.stickers — одна из трёх:
//   { lib: 'id из LIB', ... }            — готовая наклейка сайта (рисуется здесь, в базе только id);
//   { text, font, color, ... }           — надпись игрока (≤20 знаков);
//   { image: 'data:image/jpeg;base64' }  — своё фото/логотип (как было).
// Общие поля: face/u/v — место на кейсе, scale 0.25…3, rot −180…180, fin — покрытие (paper/holo/foil/glitter).
// Рисунки свои (векторные), белая обводка «вырубкой» как у стикеров CS2. Флага Украины нет (решение владельца 09.12).

export const STICKER_MAX = 8;
export const STICKER_FINS = [
  { id: 'paper', name: 'Обычная' },
  { id: 'holo', name: 'Голо' },
  { id: 'foil', name: 'Фольга' },
  { id: 'glitter', name: 'Блёстки' },
];
export const STICKER_GROUPS = [
  { id: 'rush', name: 'RUSH CASE' },
  { id: 'game', name: 'Значки' },
  { id: 'meme', name: 'Надписи' },
  { id: 'flag', name: 'Флаги' },
  { id: 'team', name: 'Команды' },
];
// шрифты подключены на сайте (index.html, Google Fonts), все с кириллицей
export const TEXT_FONTS = [
  { id: 'oswald', name: 'Oswald', w: '500', f: 'Oswald' },
  { id: 'unb', name: 'Жирный', w: '900', f: 'Unbounded' },
  { id: 'sofia', name: 'Узкий', w: '800', f: "'Sofia Sans Extra Condensed'" },
  { id: 'hand', name: 'Рукопись', w: '700', f: 'Caveat' },
  { id: 'mono', name: 'Моно', w: '400', f: "'PT Mono'" },
];
export const TEXT_COLORS = ['#ffffff', '#ffd43b', '#ff4d4d', '#3cff8f', '#84d9fd', '#ff7ad9', '#ff9a3c', '#111418', 'rush'];
const FONT = Object.fromEntries(TEXT_FONTS.map(f => [f.id, f]));

// ---------- помощники для рисунков (viewBox 0 0 100 100)
const star = (cx, cy, R, r = R * .4, n = 5, rot = -90) => {
  const p = [];
  for (let i = 0; i < n * 2; i++) { const a = (rot + i * 180 / n) * Math.PI / 180, d = i % 2 ? r : R; p.push((cx + Math.cos(a) * d).toFixed(2) + ',' + (cy + Math.sin(a) * d).toFixed(2)); }
  return p.join(' ');
};
const rays = (cx, cy, r1, r2, n, w, fill) => Array.from({ length: n }, (_, i) => {
  const a = i / n * Math.PI * 2, b = w / r1;
  const P = (ang, d) => (cx + Math.cos(ang) * d).toFixed(2) + ',' + (cy + Math.sin(ang) * d).toFixed(2);
  return `<polygon fill="${fill}" points="${P(a - b, r1)} ${P(a, r2)} ${P(a + b, r1)}"/>`;
}).join('');
const INK = '#14171c';

// Флаги: рисуются в прямоугольнике 90×60, скруглённые углы
const FW = 90, FH = 60;
const hS = (cols, wts = cols.map(() => 1)) => { const t = wts.reduce((a, b) => a + b, 0); let y = 0; return cols.map((c, i) => { const h = FH * wts[i] / t, r = `<rect y="${y.toFixed(2)}" width="${FW}" height="${(h + .3).toFixed(2)}" fill="${c}"/>`; y += h; return r; }).join(''); };
const vS = (cols, wts = cols.map(() => 1)) => { const t = wts.reduce((a, b) => a + b, 0); let x = 0; return cols.map((c, i) => { const w = FW * wts[i] / t, r = `<rect x="${x.toFixed(2)}" width="${(w + .3).toFixed(2)}" height="${FH}" fill="${c}"/>`; x += w; return r; }).join(''); };
const nordic = (bg, cross, inner) => `<rect width="${FW}" height="${FH}" fill="${bg}"/><rect x="24" width="14" height="${FH}" fill="${cross}"/><rect y="23" width="${FW}" height="14" fill="${cross}"/>` +
  (inner ? `<rect x="28" width="6" height="${FH}" fill="${inner}"/><rect y="27" width="${FW}" height="6" fill="${inner}"/>` : '');
const flagSvg = body => `<defs><clipPath id="fc"><rect width="${FW}" height="${FH}" rx="3"/></clipPath><linearGradient id="fg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".22"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".18"/></linearGradient></defs>
  <g transform="translate(5 20)"><g clip-path="url(#fc)">${body}<rect width="${FW}" height="${FH}" fill="url(#fg)"/></g><rect width="${FW}" height="${FH}" rx="3" fill="none" stroke="#0005" stroke-width="1.2"/></g>`;
const FLAGS = [
  ['ru', 'Россия', hS(['#fff', '#0039a6', '#d52b1e'])],
  ['by', 'Беларусь', hS(['#c8313e', '#4aa657'], [2, 1]) + `<rect width="13" height="${FH}" fill="#fff"/>` + Array.from({ length: 6 }, (_, i) => `<polygon fill="#c8313e" points="6.5,${3 + i * 10} 11,${8 + i * 10} 6.5,${13 + i * 10} 2,${8 + i * 10}"/>`).join('')],
  ['kz', 'Казахстан', `<rect width="${FW}" height="${FH}" fill="#00afca"/>` + rays(48, 26, 11, 17, 24, 2, '#fec50c') + `<circle cx="48" cy="26" r="9" fill="#fec50c"/><path d="M30 44q18-8 36 0q-18 3-36 0z" fill="#fec50c"/><rect x="5" width="4" height="${FH}" fill="#fec50c" opacity=".85"/>`],
  ['am', 'Армения', hS(['#d90012', '#0033a0', '#f2a800'])],
  ['az', 'Азербайджан', hS(['#00b5e2', '#ef3340', '#509e2f']) + `<circle cx="42" cy="30" r="8" fill="#fff"/><circle cx="44.5" cy="30" r="6.5" fill="#ef3340"/><polygon fill="#fff" points="${star(53, 30, 4.2, 1.8, 8)}"/>`],
  ['ge', 'Грузия', `<rect width="${FW}" height="${FH}" fill="#fff"/><rect x="38" width="14" height="${FH}" fill="#ff0000"/><rect y="23" width="${FW}" height="14" fill="#ff0000"/>` +
    [[19, 11.5], [71, 11.5], [19, 48.5], [71, 48.5]].map(([x, y]) => `<path d="M${x - 6} ${y}h12M${x} ${y - 6}v12" stroke="#ff0000" stroke-width="3.4"/>`).join('')],
  ['uz', 'Узбекистан', hS(['#0099b5', '#ce1126', '#fff', '#ce1126', '#1eb53a'], [9.6, .6, 9.6, .6, 9.6]) + `<circle cx="14" cy="10" r="6" fill="#fff"/><circle cx="16.3" cy="10" r="5.2" fill="#0099b5"/>` + [24, 30, 36].map((x, i) => `<polygon fill="#fff" points="${star(x, 6 + i % 2 * 0, 1.7, .7)}"/><polygon fill="#fff" points="${star(x, 13, 1.7, .7)}"/>`).join('')],
  ['kg', 'Киргизия', `<rect width="${FW}" height="${FH}" fill="#e8112d"/>` + rays(45, 30, 12, 19, 40, 1.4, '#ffef00') + `<circle cx="45" cy="30" r="11" fill="#ffef00"/><circle cx="45" cy="30" r="6.5" fill="#e8112d"/><path d="M39 27h12M39 33h12M42 24v12M48 24v12" stroke="#ffef00" stroke-width="1.6"/>`],
  ['tj', 'Таджикистан', hS(['#cc0000', '#fff', '#006600'], [2, 3, 2]) + `<path d="M38 34q7-9 14 0z" fill="#f8c300"/>` + [0, 1, 2, 3, 4, 5, 6].map(i => { const a = Math.PI * (1.15 + i * .7 / 6); return `<polygon fill="#f8c300" points="${star(45 + Math.cos(a) * 12, 34 + Math.sin(a) * 12, 2, .8)}"/>`; }).join('')],
  ['md', 'Молдова', vS(['#0046ae', '#ffd200', '#cc092f']) + `<path d="M40 22h10v12q-5 6-10 0z" fill="#b07e40" stroke="#7a5228" stroke-width=".8"/>`],
  ['lt', 'Литва', hS(['#fdb913', '#006a44', '#c1272d'])],
  ['lv', 'Латвия', hS(['#9e3039', '#fff', '#9e3039'], [2, 1, 2])],
  ['ee', 'Эстония', hS(['#0072ce', '#000', '#fff'])],
  ['pl', 'Польша', hS(['#fff', '#dc143c'])],
  ['cz', 'Чехия', hS(['#fff', '#d7141a']) + `<polygon points="0,0 40,30 0,60" fill="#11457e"/>`],
  ['de', 'Германия', hS(['#000', '#dd0000', '#ffce00'])],
  ['at', 'Австрия', hS(['#ed2939', '#fff', '#ed2939'])],
  ['hu', 'Венгрия', hS(['#ce2939', '#fff', '#477050'])],
  ['bg', 'Болгария', hS(['#fff', '#00966e', '#d62612'])],
  ['ro', 'Румыния', vS(['#002b7f', '#fcd116', '#ce1126'])],
  ['rs', 'Сербия', hS(['#c6363c', '#0c4076', '#fff']) + `<path d="M24 14h12v16q-6 8-12 0z" fill="#c6363c" stroke="#e8c36a" stroke-width="1.4"/><path d="M30 16v12M25 21h10" stroke="#fff" stroke-width="1.6"/>`],
  ['gr', 'Греция', hS(Array.from({ length: 9 }, (_, i) => i % 2 ? '#fff' : '#0d5eaf')) + `<rect width="33.3" height="33.3" fill="#0d5eaf"/><rect x="13.3" width="6.7" height="33.3" fill="#fff"/><rect y="13.3" width="33.3" height="6.7" fill="#fff"/>`],
  ['fr', 'Франция', vS(['#0055a4', '#fff', '#ef4135'])],
  ['it', 'Италия', vS(['#009246', '#fff', '#ce2b37'])],
  ['es', 'Испания', hS(['#aa151b', '#f1bf00', '#aa151b'], [1, 2, 1]) + `<rect x="20" y="22" width="9" height="13" rx="2" fill="#aa151b" stroke="#c8a24a" stroke-width="1.2"/>`],
  ['pt', 'Португалия', vS(['#046a38', '#da291c'], [2, 3]) + `<circle cx="36" cy="30" r="11" fill="none" stroke="#ffe900" stroke-width="3"/><path d="M31 24h10v9q-5 5-10 0z" fill="#fff" stroke="#da291c" stroke-width="1.6"/>`],
  ['nl', 'Нидерланды', hS(['#ae1c28', '#fff', '#21468b'])],
  ['be', 'Бельгия', vS(['#000', '#fdda24', '#ef3340'])],
  ['gb', 'Великобритания', `<rect width="${FW}" height="${FH}" fill="#012169"/><path d="M0 0L${FW} ${FH}M${FW} 0L0 ${FH}" stroke="#fff" stroke-width="12"/><path d="M0 0L${FW} ${FH}M${FW} 0L0 ${FH}" stroke="#c8102e" stroke-width="4"/>` +
    `<path d="M45 0v${FH}M0 30h${FW}" stroke="#fff" stroke-width="18"/><path d="M45 0v${FH}M0 30h${FW}" stroke="#c8102e" stroke-width="10"/>`],
  ['ie', 'Ирландия', vS(['#169b62', '#fff', '#ff883e'])],
  ['se', 'Швеция', nordic('#006aa7', '#fecc00')],
  ['no', 'Норвегия', nordic('#ba0c2f', '#fff', '#00205b')],
  ['dk', 'Дания', nordic('#c8102e', '#fff')],
  ['fi', 'Финляндия', nordic('#fff', '#002f6c')],
  ['ch', 'Швейцария', `<rect width="${FW}" height="${FH}" fill="#da291c"/><rect x="39" y="12" width="12" height="36" fill="#fff"/><rect x="27" y="24" width="36" height="12" fill="#fff"/>`],
  ['tr', 'Турция', `<rect width="${FW}" height="${FH}" fill="#e30a17"/><circle cx="33" cy="30" r="15" fill="#fff"/><circle cx="37" cy="30" r="12" fill="#e30a17"/><polygon fill="#fff" points="${star(53, 30, 7.5, 3)}" transform="rotate(-18 53 30)"/>`],
  ['us', 'США', hS(Array.from({ length: 13 }, (_, i) => i % 2 ? '#fff' : '#b22234')) + `<rect width="38" height="32.3" fill="#3c3b6e"/>` +
    Array.from({ length: 5 }, (_, r) => Array.from({ length: r % 2 ? 5 : 6 }, (_, c) => `<polygon fill="#fff" points="${star(3.5 + c * 6.2 + (r % 2) * 3.1, 3.8 + r * 6.2, 2.1, .85)}"/>`).join('')).join('')],
  ['ca', 'Канада', vS(['#d80621', '#fff', '#d80621'], [1, 2, 1]) + `<path fill="#d80621" d="M45 12l3 6 4-2-1 10 6-6 1 3 6-1-2 6 3 2-11 8 1 4-9-1v8h-2v-8l-9 1 1-4-11-8 3-2-2-6 6 1 1-3 6 6-1-10 4 2z"/>`],
  ['mx', 'Мексика', vS(['#006847', '#fff', '#ce1126']) + `<ellipse cx="45" cy="31" rx="7" ry="8" fill="#8c5a2b"/><path d="M37 36q8 6 16 0" fill="none" stroke="#006847" stroke-width="2"/>`],
  ['br', 'Бразилия', `<rect width="${FW}" height="${FH}" fill="#009b3a"/><polygon fill="#fedf00" points="45,6 84,30 45,54 6,30"/><circle cx="45" cy="30" r="13" fill="#002776"/><path d="M32.5 27q13-4 25.5 4" stroke="#fff" stroke-width="2.4" fill="none"/>`],
  ['ar', 'Аргентина', hS(['#74acdf', '#fff', '#74acdf']) + rays(45, 30, 5.5, 9.5, 16, 1.5, '#f6b40e') + `<circle cx="45" cy="30" r="5.5" fill="#f6b40e" stroke="#85340a" stroke-width=".6"/>`],
  ['cl', 'Чили', hS(['#fff', '#d52b1e']) + `<rect width="30" height="30" fill="#0039a6"/><polygon fill="#fff" points="${star(15, 15, 7, 2.8)}"/>`],
  ['co', 'Колумбия', hS(['#fcd116', '#003893', '#ce1126'], [2, 1, 1])],
  ['pe', 'Перу', vS(['#d91023', '#fff', '#d91023'])],
  ['jp', 'Япония', `<rect width="${FW}" height="${FH}" fill="#fff"/><circle cx="45" cy="30" r="18" fill="#bc002d"/>`],
  ['cn', 'Китай', `<rect width="${FW}" height="${FH}" fill="#ee1c25"/><polygon fill="#ffff00" points="${star(15, 15, 9, 3.6)}"/>` + [[30, 6, 20], [36, 12, 45], [36, 21, 0], [30, 27, 20]].map(([x, y, r]) => `<polygon fill="#ffff00" points="${star(x, y, 3, 1.2, 5, -90 + r)}"/>`).join('')],
  ['kr', 'Южная Корея', `<rect width="${FW}" height="${FH}" fill="#fff"/><circle cx="45" cy="30" r="13" fill="#cd2e3a"/><path d="M32 30a6.5 6.5 0 0 0 13 0a6.5 6.5 0 0 1 13 0a13 13 0 0 1-26 0z" fill="#0047a0"/>` +
    [[18, 12, 34], [72, 12, -34], [18, 48, -34], [72, 48, 34]].map(([x, y, r]) => `<g transform="rotate(${r} ${x} ${y})"><path d="M${x - 6} ${y - 4}h12M${x - 6} ${y}h12M${x - 6} ${y + 4}h12" stroke="#000" stroke-width="2.2"/></g>`).join('')],
  ['in', 'Индия', hS(['#ff9933', '#fff', '#138808']) + `<circle cx="45" cy="30" r="7" fill="none" stroke="#000080" stroke-width="1.4"/>` + Array.from({ length: 12 }, (_, i) => { const a = i * Math.PI / 6; return `<path d="M45 30L${(45 + Math.cos(a) * 7).toFixed(2)} ${(30 + Math.sin(a) * 7).toFixed(2)}" stroke="#000080" stroke-width=".8"/>`; }).join('')],
  ['vn', 'Вьетнам', `<rect width="${FW}" height="${FH}" fill="#da251d"/><polygon fill="#ffcd00" points="${star(45, 31, 17, 6.8)}"/>`],
  ['th', 'Таиланд', hS(['#a51931', '#f4f5f8', '#2d2a4a', '#f4f5f8', '#a51931'], [1, 1, 2, 1, 1])],
  ['id', 'Индонезия', hS(['#ce1126', '#fff'])],
  ['mn', 'Монголия', vS(['#c4272f', '#015197', '#c4272f']) + `<circle cx="15" cy="14" r="3.4" fill="#f9cf02"/><path d="M11 20h8M11 46h8" stroke="#f9cf02" stroke-width="2"/><path d="M11 24h8v18h-8z" fill="none" stroke="#f9cf02" stroke-width="1.8"/><circle cx="15" cy="33" r="3.2" fill="#f9cf02"/>`],
];

// Значки (свои рисунки)
const GAME = [
  ['skull', 'Череп', `<path fill="#f1efe6" stroke="${INK}" stroke-width="3.5" stroke-linejoin="round" d="M50 7C27 7 15 23 15 42c0 11 5 19 12 24v13c0 4 3 7 7 7h32c4 0 7-3 7-7V66c7-5 12-13 12-24C85 23 73 7 50 7z"/>
    <ellipse cx="36" cy="45" rx="9.5" ry="10.5" fill="${INK}"/><ellipse cx="64" cy="45" rx="9.5" ry="10.5" fill="${INK}"/><path d="M50 56l-6 10h12z" fill="${INK}"/>
    <path d="M40 74v12M50 74v12M60 74v12" stroke="${INK}" stroke-width="3.5"/>`],
  ['headshot', 'Хедшот', `<path fill="#f1efe6" stroke="${INK}" stroke-width="3.5" d="M50 12C30 12 20 26 20 42c0 10 4 17 10 21v11c0 4 3 6 6 6h28c3 0 6-2 6-6V63c6-4 10-11 10-21 0-16-10-30-30-30z"/>
    <ellipse cx="38" cy="44" rx="8" ry="9" fill="${INK}"/><ellipse cx="62" cy="44" rx="8" ry="9" fill="${INK}"/><path d="M50 54l-5 8h10z" fill="${INK}"/>
    <g stroke="#ff2b3a" stroke-linecap="round"><circle cx="38" cy="44" r="16" fill="none" stroke-width="4"/><path d="M38 20v12M38 56v12M14 44h12M50 44h12" stroke-width="4"/></g><circle cx="38" cy="44" r="3" fill="#ff2b3a"/>`],
  ['cross', 'Прицел', `<g stroke-linecap="round"><g stroke="${INK}" stroke-width="12"><path d="M50 8v24M50 68v24M8 50h24M68 50h24"/></g><circle cx="50" cy="50" r="28" fill="none" stroke="${INK}" stroke-width="12"/>
    <g stroke="#3cff6a" stroke-width="6"><path d="M50 8v24M50 68v24M8 50h24M68 50h24"/></g><circle cx="50" cy="50" r="28" fill="none" stroke="#3cff6a" stroke-width="6"/></g><circle cx="50" cy="50" r="6" fill="#3cff6a" stroke="${INK}" stroke-width="3"/>`],
  ['c4', 'Бомба C4', `<rect x="10" y="28" width="80" height="50" rx="4" fill="#6b6a4a" stroke="${INK}" stroke-width="3.5"/>
    ${[16, 30, 44].map(x => `<rect x="${x}" y="33" width="11" height="40" rx="3" fill="#cdb581" stroke="${INK}" stroke-width="2"/>`).join('')}
    <rect x="58" y="34" width="27" height="38" rx="2" fill="#23271f" stroke="${INK}" stroke-width="2"/><rect x="61" y="37" width="21" height="9" fill="#5a1414"/><path d="M63 41.5h4M69 41.5h4M75 41.5h4" stroke="#ff4040" stroke-width="2.4"/>
    ${[0, 1, 2].map(r => [0, 1, 2].map(c => `<rect x="${61.5 + c * 7}" y="${50 + r * 7}" width="5" height="5" rx="1" fill="#9aa08e"/>`).join('')).join('')}
    <path d="M22 28c0-12 22-14 26-4M36 28c4-10 24-12 30-2" fill="none" stroke="#e03131" stroke-width="3"/><path d="M28 28c2-8 16-10 22-2" fill="none" stroke="#1c7ed6" stroke-width="3"/>`],
  ['bolt', 'Молния', `<polygon fill="#ffd43b" stroke="${INK}" stroke-width="3.5" stroke-linejoin="round" points="58,4 18,56 46,56 36,96 84,38 55,38 68,4"/><polygon fill="#fff6bf" points="58,10 28,50 40,50 62,12"/>`],
  ['fire', 'Огонь', `<defs><linearGradient id="fl" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#ff2d1a"/><stop offset=".55" stop-color="#ff8a1f"/><stop offset="1" stop-color="#ffd84a"/></linearGradient></defs>
    <path fill="url(#fl)" stroke="${INK}" stroke-width="3.5" stroke-linejoin="round" d="M50 4C58 22 80 32 80 58C80 78 66 94 50 94C34 94 20 80 20 62C20 46 30 38 34 24C40 34 38 42 43 47C42 30 46 18 50 4Z"/>
    <path fill="#ffe27a" d="M50 48C56 58 65 65 63 77C61 87 56 91 50 91C42 91 37 85 37 77C37 67 46 63 50 48Z"/>`],
  ['star', 'Звезда', `<polygon fill="#ffd43b" stroke="${INK}" stroke-width="3.5" stroke-linejoin="round" points="${star(50, 53, 44, 18)}"/><polygon fill="#fff3a8" points="${star(50, 53, 26, 10.5)}" opacity=".55"/>`],
  ['trophy', 'Кубок', `<g fill="none" stroke="${INK}" stroke-width="10"><path d="M30 20H14c0 16 8 24 19 26M70 20h16c0 16-8 24-19 26"/></g><g fill="none" stroke="#f2c94c" stroke-width="5"><path d="M30 20H14c0 16 8 24 19 26M70 20h16c0 16-8 24-19 26"/></g>
    <path d="M28 10h44v22c0 16-9 27-22 29-13-2-22-13-22-29z" fill="#f2c94c" stroke="${INK}" stroke-width="3.5"/><path d="M36 16v14c0 9 4 16 10 20" stroke="#fff3c0" stroke-width="4" fill="none" opacity=".7"/>
    <rect x="44" y="60" width="12" height="14" fill="#d9a82b" stroke="${INK}" stroke-width="3"/><path d="M30 90h40l-4-16H34z" fill="#f2c94c" stroke="${INK}" stroke-width="3.5" stroke-linejoin="round"/>`],
  ['nade', 'Граната', `<path d="M60 22c12-3 20 5 20 15l-7 6" fill="none" stroke="${INK}" stroke-width="9"/><path d="M60 22c12-3 20 5 20 15l-7 6" fill="none" stroke="#a9b0b8" stroke-width="4.5"/>
    <circle cx="76" cy="15" r="7" fill="none" stroke="${INK}" stroke-width="6"/><circle cx="76" cy="15" r="7" fill="none" stroke="#d4d9de" stroke-width="2.5"/>
    <rect x="39" y="16" width="22" height="15" rx="2" fill="#a9b0b8" stroke="${INK}" stroke-width="3.5"/><ellipse cx="50" cy="61" rx="27" ry="31" fill="#5f6b3a" stroke="${INK}" stroke-width="3.5"/>
    <path d="M27 50h46M24 63h52M28 76h44M41 32v58M59 32v58" stroke="#3a4322" stroke-width="2.6"/><ellipse cx="41" cy="48" rx="6" ry="10" fill="#8a9860" opacity=".6"/>`],
  ['bullet', 'Патрон', `<g transform="rotate(35 50 50)"><path d="M41 32c0-15 9-26 9-26s9 11 9 26z" fill="#c98b3a" stroke="${INK}" stroke-width="3.5" stroke-linejoin="round"/><rect x="41" y="32" width="18" height="50" fill="#e6b84f" stroke="${INK}" stroke-width="3.5"/>
    <rect x="38" y="82" width="24" height="9" rx="1" fill="#d9a83f" stroke="${INK}" stroke-width="3.5"/><rect x="45" y="36" width="4" height="42" fill="#fff2bf" opacity=".7"/></g>`],
  ['heart', 'Сердце', `<path fill="#ff3b4f" stroke="${INK}" stroke-width="3.5" stroke-linejoin="round" d="M50 88C20 66 8 50 8 34C8 20 18 12 30 12C40 12 46 18 50 26C54 18 60 12 70 12C82 12 92 20 92 34C92 50 80 66 50 88Z"/><path d="M22 30c0-8 6-11 12-10" stroke="#ffc2c9" stroke-width="5" fill="none" stroke-linecap="round"/>`],
  ['knife', 'Нож', `<g transform="rotate(-38 50 50)"><rect x="4" y="44" width="34" height="14" rx="5" fill="#2b2f36" stroke="${INK}" stroke-width="3"/><path d="M10 48h22M10 54h22" stroke="#4a515b" stroke-width="2"/>
    <rect x="36" y="39" width="7" height="24" rx="1.5" fill="#8a9099" stroke="${INK}" stroke-width="3"/><path d="M43 44H80C89 44 95 48 98 54C89 59 79 60 68 60H43Z" fill="#dfe4ea" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/><path d="M47 50H82" stroke="#9aa3ad" stroke-width="2.4"/></g>`],
  ['scope', 'Прицел AWP', `<circle cx="50" cy="50" r="40" fill="#0d1014" stroke="${INK}" stroke-width="3.5"/><circle cx="50" cy="50" r="34" fill="#1b2a22"/><circle cx="50" cy="50" r="34" fill="none" stroke="#56606a" stroke-width="3"/>
    <path d="M50 16v68M16 50h68" stroke="#0d1014" stroke-width="2"/><path d="M50 16v20M50 64v20M16 50h20M64 50h20" stroke="#0d1014" stroke-width="5"/><circle cx="50" cy="50" r="2.6" fill="#ff2b3a"/><path d="M30 30a28 28 0 0 1 16-9" stroke="#9fd8b8" stroke-width="3" fill="none" opacity=".5"/>`],
  ['chicken', 'Курица', `<path fill="#f4efe2" stroke="${INK}" stroke-width="3.5" stroke-linejoin="round" d="M30 30c0-10 8-16 16-14 8 2 10 10 8 18 10-2 24 2 30 12 4 8 2 16-4 22-6 6-16 10-28 10-14 0-26-8-28-20-2-10 4-18 6-28z"/>
    <path d="M28 26l-12 4 12 4z" fill="#f59f00" stroke="${INK}" stroke-width="2.5" stroke-linejoin="round"/><path d="M38 14c0-6 4-8 6-6 2-4 6-2 6 2 4-2 6 2 4 6z" fill="#e03131" stroke="${INK}" stroke-width="2.5"/>
    <path d="M30 36c-2 4 0 8 4 8" fill="#e03131" stroke="${INK}" stroke-width="2"/><circle cx="38" cy="25" r="2.8" fill="${INK}"/><path d="M58 52c8 0 14 4 16 10" stroke="#cfc6b0" stroke-width="3" fill="none"/>
    <path d="M44 80v10M56 80v10M40 90h8M52 90h8" stroke="#f59f00" stroke-width="3.5" stroke-linecap="round"/>`],
];

// Простые эмблемы команд (свои, без чужих логотипов)
const shield = (fill, edge) => `<path fill="${fill}" stroke="${INK}" stroke-width="3.5" stroke-linejoin="round" d="M50 6L86 18V46C86 70 70 86 50 94C30 86 14 70 14 46V18Z"/><path fill="none" stroke="${edge}" stroke-width="3" d="M50 13L79 23V46C79 66 66 79 50 86C34 79 21 66 21 46V23Z"/>`;
const TEAM = [
  ['t', 'Сторона T', shield('#d9822b', '#ffc27a') + `<path d="M31 30h38v11H56v36H44V41H31z" fill="#fff4e0" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/>`],
  ['ct', 'Сторона CT', shield('#2f6fb3', '#8fc3f5') + `<path d="M46 36a12 12 0 1 0 0 26" fill="none" stroke="${INK}" stroke-width="11"/><path d="M46 36a12 12 0 1 0 0 26" fill="none" stroke="#eaf4ff" stroke-width="6"/>
    <path d="M50 33h22v9h-6.5v28h-9V42H50z" fill="#eaf4ff" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/>`],
  ['wings', 'Крылья', `${[1, -1].map(s => `<g transform="translate(50 0) scale(${s} 1)"><path fill="#e9eef3" stroke="${INK}" stroke-width="3.5" stroke-linejoin="round" d="M10 40C24 28 44 22 48 24C46 30 40 34 34 36C42 36 46 38 46 42C40 46 32 48 26 48C32 50 34 52 32 56C24 60 16 58 10 54Z"/></g>`).join('')}
    <circle cx="50" cy="44" r="13" fill="#ffd43b" stroke="${INK}" stroke-width="3.5"/><polygon fill="${INK}" points="${star(50, 45, 7.5, 3)}"/>`],
  ['wolf', 'Клыки', shield('#3b3f46', '#9aa3ad') + `<path fill="#f4f4f0" stroke="${INK}" stroke-width="3" stroke-linejoin="round" d="M30 34L40 60L46 40L50 66L54 40L60 60L70 34Z"/><path d="M30 34h40" stroke="#e03131" stroke-width="4"/>`],
  ['bolt', 'Гроза', shield('#5b2bb5', '#b79cff') + `<polygon fill="#ffd43b" stroke="${INK}" stroke-width="3" stroke-linejoin="round" points="56,22 34,54 48,54 42,80 68,44 54,44 62,22"/>`],
  ['crown', 'Короли', shield('#b3122e', '#ff8a9a') + `<path fill="#ffd43b" stroke="${INK}" stroke-width="3" stroke-linejoin="round" d="M28 64L24 32L38 46L50 26L62 46L76 32L72 64Z"/><rect x="28" y="64" width="44" height="8" fill="#ffd43b" stroke="${INK}" stroke-width="3"/>`],
];

// Надписи-мемы и фирменные: { t, font, fill ('rush'/'gold' — градиент), stroke, plate: box|tag|burst|none, pc — цвет подложки, skew }
const MEMES = [
  ['ez', 'EZ', { t: 'EZ', font: 'unb', fill: '#3cff8f' }],
  ['ggwp', 'GG WP', { t: 'GG WP', font: 'unb', fill: '#fff', plate: 'box', pc: '#1d6fe0' }],
  ['deep', '1 DEEP', { t: '1 DEEP', font: 'sofia', fill: '#ffd43b', plate: 'tag', pc: '#15181d' }],
  ['noscope', 'NO SCOPE', { t: 'NO SCOPE', font: 'sofia', fill: '#fff', plate: 'tag', pc: '#e03131' }],
  ['krasava', 'КРАСАВА', { t: 'КРАСАВА', font: 'unb', fill: 'rush' }],
  ['clutch', 'CLUTCH', { t: 'CLUTCH', font: 'unb', fill: '#15181d', stroke: '#15181d', plate: 'burst', pc: '#ffd43b' }],
  ['ace', 'ACE', { t: 'ACE', font: 'unb', fill: 'gold' }],
  ['hs', 'HEADSHOT', { t: 'HEADSHOT', font: 'oswald', fill: '#fff', plate: 'box', pc: '#c92a2a' }],
  ['izi', 'ИЗИ', { t: 'ИЗИ', font: 'hand', fill: '#3cff8f', skew: -.12 }],
  ['tashu', 'ТАЩУ', { t: 'ТАЩУ', font: 'sofia', fill: '#fff', plate: 'box', pc: '#15181d' }],
  ['nt', 'NT', { t: 'NT', font: 'oswald', fill: '#84d9fd' }],
  ['lucky', 'ЛАКИ', { t: 'ЛАКИ', font: 'unb', fill: '#15181d', stroke: '#15181d', plate: 'burst', pc: '#3cff8f' }],
  ['boom', 'BOOM', { t: 'BOOM', font: 'unb', fill: '#fff', plate: 'burst', pc: '#ff6a1f' }],
  ['wh', 'ВХ?', { t: 'ВХ?', font: 'unb', fill: '#ff4d4d' }],
  ['eco', 'ЭКО', { t: 'ЭКО', font: 'sofia', fill: '#15181d', stroke: '#15181d', plate: 'tag', pc: '#84d9fd' }],
];
const RUSH = [
  ['logo', 'Логотип', { src: 'assets/logo.webp' }],
  ['crown', 'Корона', { src: 'assets/logo.webp', crop: [.3, 0, .41, .34] }],
  ['word', 'RUSH', { src: 'assets/logo.webp', crop: [0, .34, 1, .5] }],
  ['rushb', 'RUSH B', { t: 'RUSH B', font: 'unb', fill: 'rush', skew: -.12 }],
  ['gg', 'GG', { t: 'GG', font: 'unb', fill: 'rush' }],
  ['case', 'CASE', { t: 'CASE', font: 'unb', fill: 'silver', plate: 'box', pc: '#15181d' }],
  ['no1', '№1', { t: '№1', font: 'unb', fill: 'gold', plate: 'burst', pc: '#c92a2a' }],
];

export const LIB = [
  ...RUSH.map(([id, name, o]) => ({ id: 'rc-' + id, g: 'rush', name, ...o })),
  ...GAME.map(([id, name, svg]) => ({ id: 'g-' + id, g: 'game', name, svg })),
  ...MEMES.map(([id, name, o]) => ({ id: 'm-' + id, g: 'meme', name, ...o })),
  ...FLAGS.map(([id, name, body]) => ({ id: 'f-' + id, g: 'flag', name, svg: flagSvg(body), flat: true })),
  ...TEAM.map(([id, name, svg]) => ({ id: 't-' + id, g: 'team', name, svg })),
];
export const LIB_BY = Object.fromEntries(LIB.map(x => [x.id, x]));

// ---------- рисовальщик
export const stickerKey = s => s.image ? 'i:' + s.image.length + ':' + s.image.slice(-40) : s.lib ? 'l:' + s.lib : 't:' + [s.text, s.font, s.color].join('|');
const canvas = px => { const c = document.createElement('canvas'); c.width = c.height = px; return c; };
const imgs = new Map();
function loadImg(src) {
  if (!imgs.has(src)) imgs.set(src, new Promise((ok, no) => { const i = new Image(); i.decoding = 'async'; i.onload = () => ok(i); i.onerror = no; i.src = src; }));
  return imgs.get(src);
}
const svgURL = inner => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 100 100">${inner}</svg>`);
function paint(g, fill, x0, y0, x1, y1) {
  const grads = { rush: ['#ffe082', '#ff9a3c', '#ff3d6e'], gold: ['#fff3b0', '#f2c94c', '#b8860b'], silver: ['#ffffff', '#c9ced6', '#7d858f'] };
  if (!grads[fill]) return fill;
  const gr = g.createLinearGradient(x0, y0, x1, y1);
  grads[fill].forEach((c, i, a) => gr.addColorStop(i / (a.length - 1), c));
  return gr;
}
async function drawText(g, px, o) {
  const F = FONT[o.font] || FONT.oswald, font = s => `${F.w} ${s}px ${F.f}`;
  try { await document.fonts.load(font(100), o.t); } catch { /* шрифт не загрузился — рисуем запасным */ }
  g.font = font(100);
  const m = g.measureText(o.t), tw = Math.max(m.width, 1);
  const asc = m.actualBoundingBoxAscent || 72, desc = m.actualBoundingBoxDescent || 0;
  const plate = o.plate && o.plate !== 'none';
  const k = Math.min(px * (plate ? .68 : .8) / tw, px * (plate ? .3 : .44) / (asc + desc));
  const size = 100 * k, w = tw * k, h = (asc + desc) * k, cx = px / 2, cy = px / 2;
  g.save();
  if (o.skew) g.setTransform(1, 0, o.skew, 1, -o.skew * cy, 0);
  if (plate) {
    g.fillStyle = o.pc || '#15181d'; g.strokeStyle = INK; g.lineWidth = px * .018; g.lineJoin = 'round';
    const pw = w + size * .7, ph = h + size * .55;
    g.beginPath();
    if (o.plate === 'box') g.roundRect(cx - pw / 2, cy - ph / 2, pw, ph, size * .12);
    else if (o.plate === 'tag') { const s = ph * .35; g.moveTo(cx - pw / 2 + s, cy - ph / 2); g.lineTo(cx + pw / 2 + s, cy - ph / 2); g.lineTo(cx + pw / 2 - s, cy + ph / 2); g.lineTo(cx - pw / 2 - s, cy + ph / 2); g.closePath(); }
    else { // burst — звезда-взрыв
      const n = 14, R = Math.max(pw, ph) * .62, r = R * .78;
      for (let i = 0; i < n * 2; i++) { const a = i * Math.PI / n, d = i % 2 ? r : R; g.lineTo(cx + Math.cos(a) * d * (pw / Math.max(pw, ph)) * 1.02, cy + Math.sin(a) * d * (ph / Math.max(pw, ph)) * 1.25); }
      g.closePath();
    }
    g.fill(); g.stroke();
  }
  g.font = font(size); g.textAlign = 'center'; g.textBaseline = 'alphabetic';
  const y = cy + (asc - desc) * k / 2;
  g.lineJoin = 'round'; g.lineWidth = size * .14; g.strokeStyle = o.stroke || INK;
  if (!plate || o.stroke) g.strokeText(o.t, cx, y);
  g.fillStyle = paint(g, o.fill || '#fff', cx, y - h, cx, y);
  g.fillText(o.t, cx, y);
  g.restore();
}
// белая «вырубка» вокруг рисунка, как у наклеек CS2
function dieCut(art, px) {
  const c = canvas(px), g = c.getContext('2d'), r = px * .03;
  for (const k of [1, .55]) for (let i = 0; i < 16; i++) { const a = i / 16 * Math.PI * 2; g.drawImage(art, Math.cos(a) * r * k, Math.sin(a) * r * k); }
  g.globalCompositeOperation = 'source-in'; g.fillStyle = '#f7f7f4'; g.fillRect(0, 0, px, px);
  g.globalCompositeOperation = 'source-over'; g.drawImage(art, 0, 0);
  return c;
}
const made = new Map();
/** Картинка наклейки (квадрат px×px, прозрачный фон) → Promise<canvas> */
export function stickerCanvas(s, px = 512) {
  const key = stickerKey(s) + '@' + px;
  if (made.has(key)) return made.get(key);
  const job = (async () => {
    const art = canvas(px), g = art.getContext('2d');
    if (s.image) {   // фото игрока — квадрат как раньше, без обводки
      const im = await loadImg(s.image); g.drawImage(im, 0, 0, px, px); return art;
    }
    const L = s.lib ? LIB_BY[s.lib] : { t: String(s.text || '').slice(0, 20) || ' ', font: s.font, fill: s.color || '#fff' };
    if (!L) return art;
    const pad = px * .07, box = px - pad * 2;
    if (L.svg) { const im = await loadImg(svgURL(L.svg)); g.drawImage(im, pad, pad, box, box); }
    else if (L.src) {
      const im = await loadImg(L.src), [x, y, w, h] = L.crop || [0, 0, 1, 1];
      const sw = im.naturalWidth * w, sh = im.naturalHeight * h, k = box / Math.max(sw, sh);
      g.drawImage(im, im.naturalWidth * x, im.naturalHeight * y, sw, sh, (px - sw * k) / 2, (px - sh * k) / 2, sw * k, sh * k);
    } else await drawText(g, px, L);
    return dieCut(art, px);
  })();
  job.catch(() => made.delete(key));
  made.set(key, job);
  return job;
}
