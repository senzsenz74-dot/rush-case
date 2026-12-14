const fs = require('node:fs');
const path = require('node:path');
const { SPECIAL_CASE_PRICE, SPECIAL_CASE_DROPS } = require('../js/special-cases.js');

const app = fs.readFileSync(path.resolve(__dirname, '../js/app.js'), 'utf8');
const supabaseUrl = app.match(/SB_URL = '([^']+)'/)[1];
const publicKey = app.match(/SB_KEY = '([^']+)'/)[1];
const key = process.env.RC_BOT_KEY;
const ids = Object.keys(SPECIAL_CASE_DROPS);

async function request(resource, params = {}, body) {
  const url = new URL(`${supabaseUrl}/rest/v1/${resource}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const options = { headers: { apikey: publicKey }, signal: AbortSignal.timeout(20000) };
  if (body) {
    options.method = 'POST';
    options.headers['content-type'] = 'application/json';
    options.body = JSON.stringify(body);
  }
  const response = await fetch(url, options);
  if (!response.ok) throw new Error(`${resource}: HTTP ${response.status}`);
  return response.json();
}

const inList = values => `in.(${values.map(v => JSON.stringify(v)).join(',')})`;

async function sync() {
  const checkOnly = process.argv.includes('--check');
  if (!checkOnly && !key) throw new Error('RC_BOT_KEY is required');
  const cases = ids.map(id => ({
    id, price: SPECIAL_CASE_PRICE, rc: false, rate: 0.02, maxn: 1, sell_below: null,
    items: SPECIAL_CASE_DROPS[id].map(([n, ch]) => ({ n, ch })),
  }));
  const names = [...new Set(cases.flatMap(c => c.items.map(item => item.n)))];
  const prices = new Map();
  for (let i = 0; i < names.length; i += 20) {
    const data = await request('catalog', { select: 'n,p', n: inList(names.slice(i, i + 20)) });
    for (const { n, p } of data) prices.set(n, Number(p));
  }
  const settings = await request('case_settings', { select: 'id,disabled,luck', id: inList(ids) });
  for (const c of cases) {
    const total = c.items.reduce((sum, item) => sum + item.ch, 0);
    const payout = c.items.reduce((sum, item) => sum + item.ch * prices.get(item.n), 0);
    const above = c.items.reduce((sum, item) => sum + (prices.get(item.n) > c.price ? item.ch : 0), 0);
    const min = Math.min(...c.items.map(item => prices.get(item.n)));
    const setting = settings.find(s => s.id === c.id);
    if (c.items.length !== 40 || new Set(c.items.map(item => item.n)).size !== 40 ||
        c.items.some(item => !Number.isFinite(item.ch) || item.ch <= 0) ||
        !(min >= 70000) || Math.abs(total - 1) > 1e-8 || Math.abs(above - 0.2) > 1e-8 ||
        Math.abs(payout - c.price * 0.9) > 0.01 || (setting && (setting.disabled || +setting.luck !== 1))) {
      throw new Error(`Invalid opening parameters for ${c.id} (${total}, ${payout}, ${above}, ${min})`);
    }
    console.log(`${c.id}: ${c.items.length} outcomes, minimum ${min} RUB, return ${(payout / c.price * 100).toFixed(2)}%, above case price ${(above * 100).toFixed(2)}%`);
  }
  if (!checkOnly) {
    const result = await request('rpc/market_bot_sync', {}, {
      p_key: key, p_catalog: null, p_cases: cases, p_version: null, p_custom: null, p_cfg: null,
    });
    if (result.cases !== cases.length) throw new Error('Server did not save both cases');
  }
  const stored = await request('cases_srv', { select: 'id,price,rc,rate,maxn,sell_below,items', id: inList(ids) });
  for (const c of cases) {
    const row = stored.find(s => s.id === c.id);
    const storedItems = new Map((row?.items || []).map(item => [item.n, item]));
    if (!row || +row.price !== c.price || row.rc || +row.rate !== c.rate || row.maxn !== c.maxn || row.sell_below !== null ||
        storedItems.size !== c.items.length || c.items.some(item => { const saved = storedItems.get(item.n); return !saved || Math.abs(+saved.ch - item.ch) > 1e-12 || saved.g; })) {
      throw new Error(`Server has different opening parameters for ${c.id}`);
    }
  }
  console.log('Both server case records verified');
}

sync().catch(error => { console.error(error.message); process.exitCode = 1; });
