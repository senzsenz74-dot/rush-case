// RUSH CASE — приём оплаты (Supabase Edge Function «payment»). Проверку JWT для функции ВЫКЛЮЧИТЬ:
// уведомления кассы приходят без токена; игрока проверяем сами по его токену в заголовке Authorization.
//
//   POST /functions/v1/payment?action=status   (сайт)   → {live, methods} — подключена ли касса и какие способы показывать
//   POST /functions/v1/payment?action=create   (игрок)  {amount, method: 'sbp'|'card'|'intl'|'crypto', promo?} → {url}  — переход на оплату
//   POST /functions/v1/payment?action=webhook  (касса)  уведомление → проверка подписи → pay_credit
//   POST /functions/v1/payment?action=fk_hook  (FreeKassa, через pay.rush-case.online) уведомление → подпись → перепроверка заказа → pay_credit → YES
//   POST /functions/v1/payment?action=prime_hook (Prime Payments) уведомление → подпись → перепроверка заказа → pay_credit → OK
//   POST /functions/v1/payment?action=brpay_hook (Black Rabbit) уведомление (без подписи) → перепроверка заказа по ключу → pay_credit
//   POST /functions/v1/payment?action=rukassa_hook (RuKassa) уведомление → подпись и перепроверка оплаты → pay_credit → OK
//   POST /functions/v1/payment?action=skins_create (игрок) {promo?} → {url} — пополнение скинами через SkinsMoney
//   POST /functions/v1/payment?action=skins     (SkinsMoney) уведомление о депозите → подпись → pay_skins (supabase/skins_pay.sql)
//   POST /functions/v1/payment?action=skinslink_create (игрок) {promo?} → {url} — пополнение скинами через Skinslink
//   POST /functions/v1/payment?action=skinslink (Skinslink) уведомление → подпись → перепроверка статуса → pay_skins (только completed)
//   POST /functions/v1/payment?action=coinso_create (игрок) {amount, currency, promo?} → адрес кошелька и точная сумма в монете — крипта через Coinso, окно на сайте
//   POST /functions/v1/payment?action=coinso_check  (игрок) {id} → pending | paid | expired | failed | test; сам спрашивает Coinso и зачисляет
//   POST /functions/v1/payment?action=coinso_hook   (Coinso) уведомление → подпись X-Signature → перепроверка статуса → pay_credit (подробно — раздел Coinso ниже)
//   POST /functions/v1/payment?action=release   (pg_cron раз в 10 мин, supabase/skins_guard.sql) — скины, у которых прошли 7 дней ожидания:
//        ещё раз спрашиваем провайдера, что обмен не откатили, и только тогда зачисляем (pay_credit); откатили — pay_fail
//
// Секреты (Edge Functions → Secrets): PAY_PROVIDER (имя адаптера ниже), PAY_SHOP_ID, PAY_SECRET, PAY_SECRET2 (если касса даёт второй ключ),
//   PAY_API_URL (адрес создания платежа у кассы), PAY_METHODS — какие способы показывать, через запятую (по умолчанию sbp,card,intl,crypto).
// Пока PAY_PROVIDER не задан, сайт показывает окно оплаты, но способы — «скоро» (подписка на Telegram и пополнение через поддержку).
// Чтобы подключить кассу: дописать её адаптер в PROVIDERS (2 функции по её документации) и задать секреты.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { createHash, createHmac } from 'node:crypto';

const SITE = 'https://rush-case.online/';
// минимальное пополнение деньгами (владелец 17.11: 500 ₽); поменять без кода — секрет PAY_MIN
const PAY_MIN = () => Math.max(100, +(Deno.env.get('PAY_MIN') || '') || 500);
const env = (k: string) => Deno.env.get(k) || '';
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type, apikey', 'access-control-allow-methods': 'POST, OPTIONS' };
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...cors, 'content-type': 'application/json' } });

// ---------- криптография для подписей ----------
const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const hmac = async (algo: 'SHA-256' | 'SHA-512', key: string, msg: string) => hex(await crypto.subtle.sign('HMAC', await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: algo }, false, ['sign']), enc.encode(msg)));
const sha256 = async (msg: string) => hex(await crypto.subtle.digest('SHA-256', enc.encode(msg)));
const md5 = async (msg: string) => hex(await crypto.subtle.digest('MD5', enc.encode(msg)));
const safeEq = (a: string, b: string) => { if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; };

type Pay = { id: string; uid: string; amount: number; method: string };
type RukassaForm = { recipient: string; amount: string; bank: string; receiver: string; date: string };
type Checkout = string | { url: string; ext?: string } | { form: RukassaForm; ext: string };
type Note = { id: string; ext: string; amount: number; paid: boolean; skip?: boolean; raw?: unknown; ok: (r: unknown) => Response }; // skip — промежуточный статус: ничего не делаем; raw — что сохранить (иначе тело уведомления)
type Provider = {
  createUrl: (p: Pay, siteForm?: boolean) => Promise<Checkout>;
  parse: (req: Request, raw: string, db: ReturnType<typeof createClient>) => Promise<Note | null>; // разобрать уведомление; null — подпись неверна
};

// Black Rabbit (brpay.digital, документация: https://brpay.digital/docs). Заголовки Accept + Access-Token, тело — JSON, сумма — целые рубли.
const brApi = async (method: string, path: string, body?: unknown) => {
  const r = await fetch((env('BRPAY_API') || 'https://brpay.digital') + path, {
    method, headers: { accept: 'application/json', 'access-token': env('BRPAY_TOKEN'), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { code: r.status, j: await r.json().catch(() => ({})) };
};
// лимиты сумм у Black Rabbit (у каждого способа свои min_limit/max_limit) — для окна пополнения; держим 10 минут
let brLim: { t: number; min: number; max: number } | null = null;
async function brLimits() {
  if (brLim && Date.now() - brLim.t < 600000) return brLim;
  let min = 0, max = 0;
  try {
    const { j } = await brApi('GET', '/api/payment-gateways');
    const list = ([j?.data?.data, j?.data, j].find(Array.isArray) || []) as Record<string, unknown>[];
    const rub = list.filter(g => { const c = g.currency as { code?: string } | string | undefined; return !c || /rub/i.test(String(typeof c === 'object' ? c?.code : c)); });
    const lo = rub.map(g => +(g.min_limit as string)).filter(x => x > 0), hi = rub.map(g => +(g.max_limit as string)).filter(x => x > 0);
    if (lo.length) min = Math.min(...lo); if (hi.length) max = Math.max(...hi);
  } catch (_) { /* касса не ответила — окно покажет обычные 100 ₽ … 1 000 000 ₽ */ }
  brLim = { t: Date.now(), min, max }; return brLim;
}

// Prime Payments: подпись — md5 полей, склеенных подряд; запросы к API v2 — формой
const primeMd5 = (...a: string[]) => createHash('md5').update(a.join('')).digest('hex');
const primeApi = async (f: Record<string, string>) => {
  const r = await fetch('https://pay.primepayments.io/API/v2/', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(f) });
  return { code: r.status, j: await r.json().catch(() => ({})) };
};

// Тарифы и лимиты магазина RuKassa в рублях. Для обычного QR верхняя граница совпадает с общим лимитом сайта.
const RUKASSA_METHODS: Record<string, { gateway: string; min: number; max: number; fee?: number }> = {
  sbp: { gateway: 'sbp_qr', min: 350, max: 1000000 },
  card: { gateway: 'card', min: 500, max: 300000, fee: 18.5 },
  card_kzt: { gateway: 'card_kzt', min: 2000, max: 150000, fee: 15 },
  sbp_p2p: { gateway: 'sbp', min: 100, max: 300000, fee: 18.5 },
  sbp_qr2: { gateway: 'sbp_qr2', min: 2000, max: 20000, fee: 21.5 },
  skinpay: { gateway: 'skinpay', min: 10, max: 300000, fee: 15 },
  clever: { gateway: 'clever', min: 1, max: 1000000, fee: 0 },
};

// Числовые идентификаторы RuKassa строятся из случайных UUID счёта и игрока.
const rukassaNumericId = (id: string) => String(parseInt(id.replaceAll('-', '').slice(-13), 16) || 1);
const rukassaReady = () => /^[1-9]\d*$/.test(env('RUKASSA_SHOP_ID')) && !!env('RUKASSA_TOKEN');
function rukassaKopecks(value: unknown): number | null {
  const amount = String(value ?? '');
  if (!/^\d+(?:\.\d{1,2}0*)?$/.test(amount)) return null;
  const kopecks = Math.round(Number(amount) * 100);
  return Number.isSafeInteger(kopecks) ? kopecks : null;
}

async function rukassaApi(action: 'create' | 'getPayInfo', fields: Record<string, string>) {
  const shop = env('RUKASSA_SHOP_ID'), token = env('RUKASSA_TOKEN');
  const response = await fetch(`https://lk.rukassa.pro/api/v1/${action}`, {
    method: 'POST',
    headers: { accept: 'application/json' },
    body: new URLSearchParams({ ...fields, shop_id: shop, token }),
    signal: AbortSignal.timeout(10000),
    redirect: 'error',
  }).catch((error: unknown) => {
    if (action === 'create') console.warn('RuKassa create transport error', error instanceof Error ? error.name : 'unknown');
    throw error;
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data || typeof data !== 'object' || data.error) {
    if (action === 'create') {
      const code = String(data?.error ?? '');
      const message = typeof data?.message === 'string'
        ? data.message.replaceAll(token, '[token]').replaceAll(shop, '[shop]').replace(/https?:\/\/\S+/gi, '[url]').replace(/[\r\n\t]/g, ' ').slice(0, 200)
        : 'No API message';
      console.warn('RuKassa create rejected', response.status, /^\d{1,4}$/.test(code) ? code : 'no-code', message);
    }
    throw new Error('RuKassa API error');
  }
  return data;
}

// ---------- адаптеры касс ----------
const PROVIDERS: Record<string, Provider> = {
  // шаблон «как у большинства агрегаторов»: подпись HMAC-SHA256 тела запроса в заголовке, JSON {order_id, payment_id, amount, status}.
  // У конкретной кассы поменять: адрес создания платежа, имена полей и способ подписи — по её документации.
  generic: {
    async createUrl(p) {
      const body = { shop_id: env('PAY_SHOP_ID'), order_id: p.id, amount: p.amount.toFixed(2), currency: 'RUB', method: p.method, success_url: SITE + '?pay=ok', fail_url: SITE + '?pay=fail' };
      const r = await fetch(env('PAY_API_URL'), { method: 'POST', headers: { 'content-type': 'application/json', 'x-signature': await hmac('SHA-256', env('PAY_SECRET'), JSON.stringify(body)) }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.url) throw new Error('provider create failed');
      return j.url;
    },
    async parse(req, raw) {
      const sig = req.headers.get('x-signature') || '';
      if (!safeEq(sig, await hmac('SHA-256', env('PAY_SECRET2') || env('PAY_SECRET'), raw))) return null;
      const j = JSON.parse(raw);
      return { id: j.order_id, ext: String(j.payment_id), amount: +j.amount, paid: j.status === 'paid' || j.status === 'success', ok: () => json({ ok: true }) };
    },
  },
  // 1plata (1plat.cash, документация: https://1plat.cash/docs). Секреты: PAY_PROVIDER=1plat, PAY_SHOP_ID (id магазина), PAY_SECRET (секретный ключ),
  // PAY_METHODS (например sbp,card). Коллбек в настройках магазина: …/functions/v1/payment?action=webhook.
  // Статусы платежа: -2 нет реквизитов, -1 черновик, 0 ждёт оплаты, 1 оплачен (ждёт нашего ответа 200), 2 закрыт.
  // Зачисляем только после перепроверки платежа у 1plata (info по guid): статус 1 или 2, наш номер заказа, сумма — из их ответа.
  '1plat': {
    async createUrl(p) {
      const uid = parseInt(p.id.replace(/-/g, '').slice(0, 7), 16); // user_id у них — число; берём из номера платежа
      const method = p.method === 'card' || p.method === 'intl' ? 'card' : p.method === 'crypto' ? 'crypto' : 'sbp';
      const body: Record<string, unknown> = { merchant_order_id: p.id, user_id: uid, amount: Math.round(p.amount), email: `${uid}@temp.com`, method };
      if (method === 'crypto') body.currency = 'USDT';
      const r = await fetch(`${env('PAY_API_URL') || 'https://1plat.cash'}/api/merchant/order/create/by-api`, { method: 'POST', headers: { 'x-shop': env('PAY_SHOP_ID'), 'x-secret': env('PAY_SECRET'), 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j?.success || !j?.url) { console.log('1plat create', r.status, JSON.stringify(j).slice(0, 400)); throw new Error('provider create failed'); }
      return j.url;
    },
    async parse(_req, raw) {
      const j = JSON.parse(raw);
      // подпись v2: md5(merchant_id + amount + shop_id + secret); v1: hmac-sha256(secret, тело без подписей)
      const amt = rawField(raw, 'amount') ?? String(j.amount);
      const v2 = createHash('md5').update(String(j.merchant_id ?? '') + amt + env('PAY_SHOP_ID') + env('PAY_SECRET')).digest('hex');
      const body = { ...j }; delete body.signature; delete body.signature_v2;
      const v1 = createHmac('sha256', env('PAY_SECRET')).update(JSON.stringify(body)).digest('hex');
      if (!safeEq(String(j.signature_v2 || ''), v2) && !safeEq(String(j.signature || ''), v1)) return null;
      const ok = () => new Response('OK', { status: 200 });
      const id = String(j.merchant_id || ''), st = +j.status;
      if (st < 0) return { id, ext: String(j.guid || ''), amount: 0, paid: false, ok };            // нет реквизитов / отменён
      if (st !== 1 && st !== 2) return { id, ext: '', amount: 0, paid: false, skip: true, ok };   // ждёт оплаты — ничего не делаем
      // перепроверка у 1plata: платёж действительно оплачен
      const r = await fetch(`${env('PAY_API_URL') || 'https://1plat.cash'}/api/merchant/order/info/${encodeURIComponent(String(j.guid || ''))}/by-api`, { headers: { 'x-shop': env('PAY_SHOP_ID'), 'x-secret': env('PAY_SECRET'), accept: 'application/json' } });
      const info = await r.json().catch(() => ({}));
      const pay = info?.payment;
      if (!r.ok || !pay || String(pay.merchant_id) !== id || ![1, 2].includes(+pay.status)) { console.log('1plat not confirmed', r.status, JSON.stringify(info).slice(0, 300)); throw new Error('not confirmed'); }
      return { id, ext: String(j.guid), amount: +pay.amount, paid: true, ok };
    },
  },
  // FreeKassa (документация: https://docs.freekassa.net), магазин rush-case.online. Секреты: PAY_PROVIDER=freekassa, FKC_SHOP_ID, FKC_SECRET1, FKC_SECRET2, FKC_API_KEY.
  // Имена FK_* заняты функцией маркета rush-market: там другой магазин (rush-case.site), ключи не смешивать.
  // URL оповещения в кабинете: https://pay.rush-case.online/fk.php?x=1 (POST) — Netlify передаёт его сюда, ?action=fk_hook.
  // Зачисляем только после перепроверки заказа в API FreeKassa: статус 1, наш номер заказа, рубли; сумма — из их ответа (pay_credit сверит её с заказом).
  freekassa: {
    async createUrl(p) {
      const m = env('FKC_SHOP_ID'), oa = String(Math.round(p.amount));
      const s = createHash('md5').update(`${m}:${oa}:${env('FKC_SECRET1')}:RUB:${p.id}`).digest('hex');
      return 'https://pay.fk.money/?' + new URLSearchParams({ m, oa, currency: 'RUB', o: p.id, s, lang: 'ru' });
    },
    async parse(req, raw) {
      const q = new URLSearchParams(new URL(req.url).search), ct = req.headers.get('content-type') || '';
      if (raw && /form/i.test(ct)) (await new Response(raw, { headers: { 'content-type': ct } }).formData()).forEach((v, k) => q.set(k, String(v)));
      const g = (k: string) => q.get(k) || '', id = g('MERCHANT_ORDER_ID');
      const want = createHash('md5').update(`${g('MERCHANT_ID')}:${g('AMOUNT')}:${env('FKC_SECRET2')}:${id}`).digest('hex');
      if (g('MERCHANT_ID') !== env('FKC_SHOP_ID') || !safeEq(g('SIGN').toLowerCase(), want) || !/^[0-9a-f-]{36}$/i.test(id)) return null;
      const body: Record<string, string | number> = { shopId: +env('FKC_SHOP_ID'), nonce: Date.now(), paymentId: id };
      const signature = createHmac('sha256', env('FKC_API_KEY')).update(Object.keys(body).sort().map(k => body[k]).join('|')).digest('hex');
      const r = await fetch('https://api.fk.life/v1/orders', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ ...body, signature }) });
      const j = await r.json().catch(() => ({}));
      const o = (Array.isArray(j?.orders) ? j.orders : []).find((x: Record<string, unknown>) => String(x.merchant_order_id) === id);
      if (!r.ok || !o || +o.status !== 1 || String(o.currency) !== 'RUB') { console.log('freekassa not confirmed', r.status, JSON.stringify(o || j).slice(0, 300)); throw new Error('not confirmed'); }
      return { id, ext: String(o.fk_order_id ?? g('intid')), amount: +o.amount, paid: true, ok: () => new Response('YES', { status: 200 }) };
    },
  },
  // Prime Payments (primepayments.io, документация: /doc/?page=api_v2 и /doc/?page=accept_callback). Секреты: PRIME_PROJECT (ID проекта), PRIME_SECRET1, PRIME_SECRET2.
  // Основной кассой — PAY_PROVIDER=prime, PAY_METHODS=sbp,card,crypto. URL скрипта-обработчика в кабинете: …/functions/v1/payment?action=prime_hook.
  // Комиссию в кабинете держать 100% на сайте: при доплате покупателя документация не говорит, какая сумма придёт, а pay_credit сверяет её с заказом.
  // Зачисляем только после перепроверки заказа (getOrderInfo): pay_status 1, наш номер заказа; сумма — из их ответа.
  prime: {
    async createUrl(p) {
      const action = 'initPayment', project = env('PRIME_PROJECT'), sum = String(Math.round(p.amount)), currency = 'RUB', innerID = p.id;
      const email = `pay-${p.id.slice(0, 8)}@rush-case.online`; // поле обязательно, а почты игрока у нас нет
      const payWay = p.method === 'sbp' ? '8' : p.method === 'crypto' ? '4' : '1';
      const sign = primeMd5(env('PRIME_SECRET1'), action, project, sum, currency, innerID, email, payWay);
      const { code, j } = await primeApi({ action, project, sum, currency, innerID, email, payWay, comment: 'Пополнение баланса RUSH CASE', sign });
      if (j?.status !== 'OK' || !/^https:\/\//.test(String(j?.result))) { console.log('prime create failed', code, JSON.stringify(j).slice(0, 300)); throw new Error('prime create failed'); }
      return String(j.result);
    },
    async parse(req, raw) {
      const ct = req.headers.get('content-type') || '', multi = /multipart/i.test(ct), q = new URLSearchParams(multi ? '' : raw);
      if (multi) (await new Response(raw, { headers: { 'content-type': ct } }).formData()).forEach((v, k) => q.set(k, String(v)));
      const g = (k: string) => q.get(k) || '', id = g('innerID'), orderID = g('orderID'), project = env('PRIME_PROJECT');
      const want = primeMd5(env('PRIME_SECRET2'), orderID, g('payWay'), id, g('sum'), g('webmaster_profit'));
      if (g('action') !== 'order_payed' || g('project') !== project || g('currency') !== 'RUB' || !safeEq(g('sign').toLowerCase(), want) || !/^[0-9a-f-]{36}$/i.test(id)) return null;
      const action = 'getOrderInfo', { code, j } = await primeApi({ action, project, orderID, sign: primeMd5(env('PRIME_SECRET1'), action, project, orderID) }), o = j?.result;
      if (j?.status !== 'OK' || !o || String(o.order_id) !== orderID || String(o.innerID) !== id || +o.pay_status !== 1) { console.log('prime not confirmed', code, JSON.stringify(j).slice(0, 300)); throw new Error('not confirmed'); }
      return { id, ext: orderID, amount: +o.sum, paid: true, ok: () => new Response('OK', { status: 200 }) };
    },
  },
  // Black Rabbit (brpay.digital). Секреты: BRPAY_TOKEN (ключ из раздела «Интеграция»), BRPAY_MERCHANT (ID мерчанта, uuid из настроек).
  // Основной кассой — PAY_PROVIDER=brpay, PAY_METHODS=sbp,card. Обработчик платежей в кабинете: …/functions/v1/payment?action=brpay_hook
  // (его же передаём в каждом заказе как callback_url). Подписи у уведомлений нет — поэтому уведомлению не верим: берём из него только
  // номер заказа и спрашиваем заказ у Black Rabbit по своему ключу (GET /api/merchant/order/{order_id}); зачисляем только status 'success'.
  // Сумма у них может вырасти на комиссию игрока (1000 → 1040) — зачисляем сумму нашего заказа, если оплачено не меньше.
  brpay: {
    async createUrl(p) {
      const base = { external_id: p.id, amount: Math.round(+p.amount), merchant_id: env('BRPAY_MERCHANT'), currency: 'rub',
        callback_url: `${env('SUPABASE_URL')}/functions/v1/payment?action=brpay_hook`, success_url: SITE + '?pay=ok', fail_url: SITE + '?pay=fail' };
      const type = p.method === 'sbp' ? 'phone' : p.method === 'card' ? 'card' : '';
      let r = await brApi('POST', '/api/merchant/order', type ? { ...base, payment_detail_type: type } : base);
      if (!r.j?.success && type) { console.log('brpay create', type, r.code, JSON.stringify(r.j).slice(0, 300)); r = await brApi('POST', '/api/merchant/order', base); } // нет реквизитов этого вида — пусть выберет касса
      const d = r.j?.data, link = String(d?.payment_link || '');
      if (!r.j?.success || !/^https?:\/\//.test(link)) {
        console.log('brpay create failed', r.code, JSON.stringify(r.j).slice(0, 300));
        throw new Error(/метод|method|лимит|limit|сумм|amount/i.test(JSON.stringify(r.j)) ? 'limits' : 'brpay create failed');
      }
      return { url: link, ext: String(d.order_id || '') };
    },
    async parse(_req, raw, db) {
      let j: Record<string, unknown> = {};
      try { j = JSON.parse(raw); } catch (_) { j = Object.fromEntries(new URLSearchParams(raw)); }
      const w = (j?.data && typeof j.data === 'object' ? j.data : j) as Record<string, unknown>, uuid = /^[0-9a-f-]{36}$/i;
      const id = String(w.external_id || '');
      if (!uuid.test(id)) return null;
      const { data: pay } = await db.from('payments').select('id, amount, ext_id, provider').eq('id', id).maybeSingle();
      if (!pay || pay.provider !== 'brpay') return null;
      const oid = String(pay.ext_id || w.order_id || '');
      if (!uuid.test(oid)) return null;
      const { code, j: o } = await brApi('GET', `/api/merchant/order/${oid}`), d = o?.data;
      if (!o?.success || !d || String(d.order_id) !== oid || String(d.external_id) !== id || (d.merchant_id && String(d.merchant_id) !== env('BRPAY_MERCHANT'))) {
        console.log('brpay not confirmed', code, JSON.stringify(o).slice(0, 300)); throw new Error('not confirmed');
      }
      const ok = () => json({ ok: true });
      if (d.status === 'pending') return { id, ext: oid, amount: 0, paid: false, skip: true, raw: d, ok };
      if (d.status !== 'success') return { id, ext: oid, amount: 0, paid: false, raw: d, ok };   // fail — платёж не прошёл
      const got = +d.amount, want = +pay.amount;
      return { id, ext: oid, amount: got >= want ? want : got, paid: true, raw: d, ok };            // меньше заказа — pay_credit не зачислит (amount mismatch)
    },
  },
  // RuKassa (https://lk.rukassa.pro/api/v1): RUKASSA_SHOP_ID и RUKASSA_TOKEN; основная касса — PAY_PROVIDER=rukassa.
  // RUKASSA_H2H=1 используется после подключения выдачи реквизитов у RuKassa.
  // Адрес уведомлений в кабинете — …/functions/v1/payment?action=rukassa_hook, возвраты — ?pay=ok и ?pay=fail.
  rukassa: {
    async createUrl(p, requestForm) {
      const invoice = await rukassaApi('create', {
        order_id: rukassaNumericId(p.id), user_code: rukassaNumericId(p.uid),
        amount: p.amount.toFixed(2), currency: 'RUB', method: RUKASSA_METHODS[p.method].gateway,
        ...(requestForm ? { json: 'true' } : {}),
      });
      const ext = String(invoice.id ?? '');
      const hasId = /^[1-9]\d*$/.test(ext);
      if (requestForm && hasId) {
        const recipient = String(invoice.card ?? '').replace(/[\s()-]/g, '');
        const amount = rukassaKopecks(invoice.amount);
        const hasRecipient = /^\+?\d{10,19}$/.test(recipient)
          && (typeof invoice.card !== 'number' || Number.isSafeInteger(invoice.card));
        if (hasRecipient && amount !== null && amount >= Math.round(p.amount * 100)) {
          return {
            ext,
            form: {
              recipient, amount: (amount / 100).toFixed(2),
              bank: typeof invoice.bank === 'string' ? invoice.bank.trim().slice(0, 100) : '',
              receiver: typeof invoice.receiver === 'string' ? invoice.receiver.trim().slice(0, 100) : '',
              date: typeof invoice.date === 'string' || typeof invoice.date === 'number' ? String(invoice.date).slice(0, 80) : '',
            },
          };
        }
      }
      const link = String(invoice.url ?? '');
      const url = URL.canParse(link) ? new URL(link) : null;
      if (!hasId || !url || url.protocol !== 'https:' || url.username || url.password) {
        console.warn('RuKassa create invalid invoice format', { hasId, hasUrl: Boolean(link), requestForm });
        throw new Error('invalid RuKassa invoice');
      }
      return { url: url.href, ext };
    },
    async parse(req, raw, db) {
      const contentType = req.headers.get('content-type') || '';
      const form = /^multipart\/form-data/i.test(contentType)
        ? await new Response(raw, { headers: { 'content-type': contentType } }).formData()
        : new URLSearchParams(raw);
      const ext = String(form.get('id') ?? '');
      const createdAt = String(form.get('createdDateTime') ?? '');
      const amount = String(form.get('amount') ?? '');
      const signature = (req.headers.get('signature') || '').trim().toLowerCase();
      if (!/^[1-9]\d*$/.test(ext) || !createdAt || createdAt.includes('|') || form.get('status') !== 'PAID'
          || rukassaKopecks(amount) === null || !/^[0-9a-f]{64}$/.test(signature)) return null;
      const expected = await hmac('SHA-256', env('RUKASSA_TOKEN'), `${ext}|${createdAt}|${amount}`);
      if (!safeEq(signature, expected)) return null;

      const { data: pay, error } = await db.from('payments')
        .select('id, amount').eq('provider', 'rukassa').eq('ext_id', ext).maybeSingle();
      if (error || !pay) throw new Error('RuKassa invoice not recorded');

      // order_id, status и in_amount не входят в подпись уведомления. Сверяем их по API кассы.
      const invoice = await rukassaApi('getPayInfo', { id: ext });
      const localAmount = rukassaKopecks(pay.amount);
      const paidAmount = rukassaKopecks(invoice.in_amount);
      if (String(invoice.id) !== ext || String(invoice.order_id) !== rukassaNumericId(pay.id)
          || invoice.status !== 'PAID' || String(invoice.currency).toUpperCase() !== 'RUB'
          || localAmount === null || rukassaKopecks(amount) !== localAmount || rukassaKopecks(invoice.amount) !== localAmount
          || paidAmount === null || paidAmount < localAmount) throw new Error('RuKassa payment not confirmed');

      return {
        id: pay.id, ext, amount: localAmount / 100, paid: true,
        raw: { id: ext, order_id: invoice.order_id, status: invoice.status, amount: invoice.amount, in_amount: invoice.in_amount, currency: invoice.currency },
        ok: () => new Response('OK'),
      };
    },
  },
  // Enot (enot.io, документация: https://docs.enot.io/e/new). Секреты: PAY_PROVIDER=enot, ENOT_SHOP (id кассы), ENOT_KEY (секретный ключ),
  // ENOT_KEY2 (дополнительный ключ — подпись уведомлений), PAY_METHODS (например sbp,card). URL уведомлений в кассе: …/functions/v1/payment?action=webhook.
  // Зачисляем только после перепроверки счёта у Enot (invoice/info): статус success, наш номер заказа, сумма — из их ответа.
  enot: {
    async createUrl(p) {
      const body = { amount: p.amount, order_id: p.id, currency: 'RUB', shop_id: env('ENOT_SHOP'), hook_url: `${env('SUPABASE_URL')}/functions/v1/payment?action=webhook`,
        success_url: SITE + '?pay=ok', fail_url: SITE + '?pay=fail', expire: 120, comment: 'Пополнение баланса RUSH CASE',
        include_service: p.method === 'sbp' ? ['sbp'] : p.method === 'crypto' ? ['usdt_trc20', 'ton', 'bitcoin'] : ['card', 'mir_card'] };
      const r = await fetch('https://api.enot.io/invoice/create', { method: 'POST', headers: { 'x-api-key': env('ENOT_KEY'), 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j?.data?.url) { console.log('enot create', r.status, JSON.stringify(j).slice(0, 400)); throw new Error('provider create failed'); }
      return j.data.url;
    },
    async parse(req, raw) {
      const j = JSON.parse(raw);
      // подпись: hmac-sha256(дополнительный ключ, тело с ключами по алфавиту). У Enot в примерах два разных формата JSON — проверяем оба;
      // не совпала — не страшно: деньги зачисляем только по ответу самого Enot (запрос с нашим секретным ключом)
      const sort = (o: unknown): unknown => o && typeof o === 'object' && !Array.isArray(o) ? Object.keys(o as Record<string, unknown>).sort().reduce((a, k) => { a[k] = sort((o as Record<string, unknown>)[k]); return a; }, {} as Record<string, unknown>) : o;
      const ser = (o: unknown, sp: boolean): string => Array.isArray(o) ? '[' + o.map(x => ser(x, sp)).join(sp ? ', ' : ',') + ']'
        : o && typeof o === 'object' ? '{' + Object.entries(o as Record<string, unknown>).map(([k, v]) => JSON.stringify(k) + (sp ? ': ' : ':') + ser(v, sp)).join(sp ? ', ' : ',') + '}' : JSON.stringify(o);
      const compact = ser(sort(j), false), spaced = ser(sort(j), true);
      const sig = (req.headers.get('x-api-sha256-signature') || '').toLowerCase(), key = env('ENOT_KEY2');
      if (!key || ![compact, spaced].some(s => safeEq(sig, createHmac('sha256', key).update(s).digest('hex')))) console.log('enot signature mismatch — проверяем счёт у Enot', j.order_id);
      const ok = () => json({ ok: true });
      const id = String(j.order_id || ''), st = String(j.status || '');
      if (!/^[0-9a-f-]{36}$/i.test(id)) return { id, ext: '', amount: 0, paid: false, skip: true, ok };
      if (+j.type === 2 || st === 'refund') { console.log('enot refund', id, j.refund_amount); return { id, ext: '', amount: 0, paid: false, skip: true, ok }; } // возврат — разбираем вручную
      if (st === 'fail' || st === 'expired') return { id, ext: String(j.invoice_id || ''), amount: 0, paid: false, ok };
      if (st !== 'success') return { id, ext: '', amount: 0, paid: false, skip: true, ok };
      // перепроверка у Enot: счёт действительно оплачен
      const r = await fetch(`https://api.enot.io/invoice/info?shop_id=${encodeURIComponent(env('ENOT_SHOP'))}&order_id=${encodeURIComponent(id)}`, { headers: { 'x-api-key': env('ENOT_KEY'), accept: 'application/json' } });
      const info = await r.json().catch(() => ({}));
      const d = info?.data;
      if (!r.ok || !d || String(d.order_id) !== id || d.status !== 'success') { console.log('enot not confirmed', r.status, JSON.stringify(info).slice(0, 300)); throw new Error('not confirmed'); }
      return { id, ext: String(d.invoice_id || j.invoice_id || ''), amount: +d.invoice_amount, paid: true, ok };
    },
  },
  // тестовая касса — только для проверки цепочки на тестовом проекте (PAY_PROVIDER=test): «страница оплаты» сразу шлёт уведомление
  test: {
    async createUrl(p) { return `${env('SUPABASE_URL')}/functions/v1/payment?action=testpay&id=${p.id}`; },
    async parse(req, raw) {
      const j = JSON.parse(raw);
      if (!safeEq(j.sign || '', await sha256(`${j.order_id}:${j.amount}:${env('PAY_SECRET')}`))) return null;
      return { id: j.order_id, ext: 'test-' + j.order_id, amount: +j.amount, paid: true, ok: () => json({ ok: true }) };
    },
  },
};
void md5; void hmac; // запасные помощники для подписей (1plata использует node:crypto)

// ---------- пополнение скинами: SkinsMoney (skinsmoney.gg, API https://doc.skinsmoney.gg) ----------
// Секреты: SM_TOKEN (API-токен из кабинета), SM_SERVICE (Service ID), SM_HASH (Secret Signature Key), SM_ALLOW_TEST=1 — зачислять тестовые депозиты (только на время проверки).
// В кабинете SkinsMoney: IPN URL (deposit) = https://<проект>.supabase.co/functions/v1/payment?action=skins
const SM_API = 'https://api.skinsmoney.gg';
// ссылка на обмен Steam в любом виде (лишние параметры, http) → partner, token и чистая ссылка
const tradeParse = (t: unknown) => { const m = String(t || '').match(/partner=(\d+)&token=([\w-]+)/); return m ? { partner: +m[1], token: m[2], url: 'https://steamcommunity.com/tradeoffer/new/?partner=' + m[1] + '&token=' + m[2] } : null; };
const smOn = () => !!(env('SM_TOKEN') && env('SM_SERVICE') && env('SM_HASH'));
// значение поля так, как оно пришло в теле (без потери формата чисел: 2.50 ≠ 2.5)
function rawField(raw: string, key: string): string | null {
  const m = raw.match(new RegExp('"' + key + '"\\s*:\\s*("(?:[^"\\\\]|\\\\.)*"|[^,}\\s]+)'));
  if (!m) return null;
  let v = m[1];
  if (v.startsWith('"')) { try { v = JSON.parse(v); } catch (_) { v = v.slice(1, -1); } }
  return v;
}
// подпись: sha256( serviceId|minValue|tradedValue|steamId|transactionId|date|status|currency|ipnAttempt|isTest[|custom][|redirectUrl]|hashKey )
async function smVerify(raw: string, j: Record<string, unknown>): Promise<boolean> {
  const keys = ['serviceId', 'minValue', 'tradedValue', 'steamId', 'transactionId', 'date', 'status', 'currency', 'ipnAttempt', 'isTest'];
  if (j.custom !== undefined) keys.push('custom');
  if (j.redirectUrl !== undefined) keys.push('redirectUrl');
  const sig = String(j.signature || '').toLowerCase();
  const fromRaw = keys.map(k => rawField(raw, k) ?? ''), fromJson = keys.map(k => j[k] === undefined || j[k] === null ? '' : String(j[k]));
  for (const parts of [fromRaw, fromJson]) if (safeEq(sig, await sha256([...parts, env('SM_HASH')].join('|')))) return true;
  return false;
}
async function skinsCreate(req: Request, admin: ReturnType<typeof createClient>) {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const { data: u } = await admin.auth.getUser(token);
  if (!u?.user) return json({ error: 'not authenticated' }, 401);
  const b = await req.json().catch(() => ({}));
  const promo = typeof b.promo === 'string' && /^[A-Za-z0-9]{2,24}$/.test(b.promo) ? b.promo.toUpperCase() : null;
  const promoIp = promo ? req.headers.get('cf-connecting-ip') : null;
  if (promo && !promoIp) return json({ error: 'Не удалось проверить IP. Попробуйте позже.' }, 503);
  const { data: cfg } = await admin.from('site_cfg').select('v').eq('k', 'skins').maybeSingle();
  // минимум скинов — в рублях (владелец 18.11: от 1 ₽; поменять без кода — site_cfg 'skins' → min_rub), SkinsMoney ждёт $: 1 ₽ / курс, вверх до цента
  const rate = Math.max(.1, +(cfg?.v?.rate ?? 90) || 90), minRub = Math.max(1, +(cfg?.v?.min_rub ?? 1) || 1);
  const min = Math.max(.01, Math.ceil(minRub / rate * 100) / 100);
  const { data: prof } = await admin.from('profiles').select('data').eq('id', u.user.id).maybeSingle();
  const tp = tradeParse(b.trade) || tradeParse(prof?.data?.trade); // ссылка из окна пополнения, иначе из профиля
  const { data: pay, error } = await admin.from('payments').insert({ uid: u.user.id, amount: 1, method: 'skins', promo, promo_ip: promoIp, provider: 'skinsmoney' }).select('id').single();
  if (error || !pay) return json({ error: 'db error' }, 500);
  const body: Record<string, unknown> = { minValue: min, currencyCode: 'USD', custom: pay.id, redirectUrl: SITE + '?pay=ok' };
  if (tp) body.tradeUrl = tp.url;
  try {
    const r = await fetch(`${SM_API}/v1/services/${env('SM_SERVICE')}/deposits`, { method: 'POST', headers: { authorization: 'Bearer ' + env('SM_TOKEN'), 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j?.data?.url) { console.log('skinsmoney create', r.status, JSON.stringify(j).slice(0, 400)); throw new Error('create failed'); }
    await admin.from('payments').update({ ext_id: String(j.data.id) }).eq('id', pay.id);
    return json({ url: j.data.url, id: pay.id });
  } catch (_) { await admin.rpc('pay_fail', { p_id: pay.id }); return json({ error: 'provider unavailable' }, 502); }
}
// перепроверка у SkinsMoney: депозит действительно завершён и деньги зачислены на наш баланс в их кабинете.
// Только по их ответу (а не по уведомлению) пополняем игрока; сумма — тоже из их ответа.
// тестовые депозиты (Test Mode SkinsMoney) зачисляем только владельцам сайта и только пока задан SM_ALLOW_TEST=1 — игроку тестовый «скин» денег не даст
async function smTestOk(admin: ReturnType<typeof createClient>, payId: string) {
  if (env('SM_ALLOW_TEST') !== '1') return false;
  const { data: p } = await admin.from('payments').select('uid').eq('id', payId).maybeSingle();
  if (!p) return false;
  const { data: pr } = await admin.from('profiles').select('is_admin').eq('id', p.uid).maybeSingle();
  return !!pr?.is_admin;
}
async function smConfirm(depId: string, payId: string, testOk = false): Promise<number | null> {
  const sig = await sha256([depId, env('SM_SERVICE'), env('SM_HASH')].join('|'));
  const r = await fetch(`${SM_API}/v1/services/${env('SM_SERVICE')}/deposits/${depId}?signature=${sig}`, { headers: { authorization: 'Bearer ' + env('SM_TOKEN'), accept: 'application/json' } });
  const j = await r.json().catch(() => ({}));
  const d = j?.data;
  if (!r.ok || !d) { console.log('skinsmoney confirm', r.status, JSON.stringify(j).slice(0, 300)); return null; }
  const usd = +(d.real_usd_value ?? d.end_value ?? 0);
  const okState = d.trade_state == null || +d.trade_state === 3; // 3 — обмен в Steam принят
  if (d.status !== 'success' || !d.traded_at || !okState || String(d.custom || '') !== payId || !(usd > 0)) {
    console.log('skinsmoney not settled', JSON.stringify({ status: d.status, traded_at: d.traded_at, trade_state: d.trade_state, usd })); return null;
  }
  if (+d.test_mode === 1 && !testOk) { console.log('skinsmoney test deposit not credited', payId); return null; }
  return usd;
}
async function skinsIpn(req: Request, admin: ReturnType<typeof createClient>) {
  const raw = await req.text();
  let j: Record<string, unknown>; try { j = JSON.parse(raw); } catch (_) { return new Response('bad json', { status: 400 }); }
  if (String(j.serviceId) !== env('SM_SERVICE') || !(await smVerify(raw, j))) { console.log('skinsmoney bad signature'); return new Response('bad signature', { status: 403 }); }
  const ok = () => new Response('OK', { status: 200, headers: { 'content-type': 'text/plain' } });
  const id = String(j.custom || ''), st = String(j.status || '');
  if (!/^[0-9a-f-]{36}$/i.test(id)) return ok();                              // депозит не с нашего сайта
  const testOk = await smTestOk(admin, id);
  if (+(j.isTest as number) === 1 && !testOk) return ok(); // тестовые депозиты не зачисляем (кроме владельцев при SM_ALLOW_TEST=1)
  if (st === 'failure') { await admin.rpc('pay_fail', { p_id: id, p_raw: j }); return ok(); }
  if (st !== 'success') return ok();                                           // waiting / pending — ждём следующего уведомления
  // уведомлению не верим на слово: спрашиваем SkinsMoney сами. Не подтвердили — не зачисляем, отвечаем ошибкой, они пришлют уведомление повторно
  const usd = await smConfirm(String(j.transactionId || ''), id, testOk);
  if (usd === null) return new Response('not settled yet', { status: 409 });
  const { error } = await admin.rpc('pay_skins', { p_id: id, p_ext: String(j.transactionId || ''), p_usd: usd, p_raw: j });
  if (error) { console.log('skinsmoney credit', error.message); return new Response(error.message, { status: 400 }); } // SkinsMoney повторит
  return ok();
}

// ---------- пополнение скинами: Skinslink (skinslink.com, API https://docs.skinslink.com) ----------
// Секреты: SL_KEY (API key), SL_SECRET (merchant secret — подпись уведомлений). Адрес уведомлений передаём в каждом депозите (result_url).
// Страница Skinslink показывает игроку рубли по нашему курсу (custom_currency RUB). Зачисляем ТОЛЬКО статус completed
// (hold — скины на 7-дневной блокировке Steam, деньги ещё могут откатиться) и только после перепроверки статуса у Skinslink.
const SL_API = 'https://api.skinslink.com/api/v1';
const slOn = () => !!(env('SL_KEY') && env('SL_SECRET'));
const b64 = (hexStr: string) => btoa(String.fromCharCode(...hexStr.match(/../g)!.map(h => parseInt(h, 16))));
async function slCreate(req: Request, admin: ReturnType<typeof createClient>) {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const { data: u } = await admin.auth.getUser(token);
  if (!u?.user) return json({ error: 'not authenticated' }, 401);
  const b = await req.json().catch(() => ({}));
  const promo = typeof b.promo === 'string' && /^[A-Za-z0-9]{2,24}$/.test(b.promo) ? b.promo.toUpperCase() : null;
  const promoIp = promo ? req.headers.get('cf-connecting-ip') : null;
  if (promo && !promoIp) return json({ error: 'Не удалось проверить IP. Попробуйте позже.' }, 503);
  const { data: cfg } = await admin.from('site_cfg').select('v').eq('k', 'skins').maybeSingle();
  const rate = Math.max(.1, +(cfg?.v?.rate ?? 90) || 90);
  const { data: prof } = await admin.from('profiles').select('data').eq('id', u.user.id).maybeSingle();
  const tm = tradeParse(b.trade) || tradeParse(prof?.data?.trade); // ссылка из окна пополнения, иначе из профиля
  const { data: pay, error } = await admin.from('payments').insert({ uid: u.user.id, amount: 1, method: 'skins', promo, promo_ip: promoIp, provider: 'skinslink' }).select('id').single();
  if (error || !pay) return json({ error: 'db error' }, 500);
  const body: Record<string, unknown> = { merchant_tx_id: pay.id, game: 'csgo', result_url: `${env('SUPABASE_URL')}/functions/v1/payment?action=skinslink`,
    success_url: SITE + '?pay=ok', fail_url: SITE + '?pay=fail', custom_currency: 'RUB', custom_currency_multiplier: 1, custom_currency_rate: rate };
  if (tm) { body.partner = tm.partner; body.token = tm.token; }
  try {
    const r = await fetch(`${SL_API}/merchant/create-intent`, { method: 'POST', headers: { 'x-api-key': env('SL_KEY'), 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j?.success || !j?.data?.url) { console.log('skinslink create', r.status, JSON.stringify(j).slice(0, 400)); throw new Error('create failed'); }
    await admin.from('payments').update({ ext_id: String(j.data.id) }).eq('id', pay.id);
    return json({ url: j.data.url, id: pay.id });
  } catch (_) { await admin.rpc('pay_fail', { p_id: pay.id }); return json({ error: 'provider unavailable' }, 502); }
}
// перепроверка у Skinslink: статус completed, наш номер заказа; сумма в рублях — из их ответа (custom_currency_sum)
async function slConfirm(payId: string): Promise<{ usd: number; raw: unknown } | null> {
  const r = await fetch(`${SL_API}/merchant/deposit/status?merchant_tx_id=${encodeURIComponent(payId)}`, { headers: { 'x-api-key': env('SL_KEY'), accept: 'application/json' } });
  const j = await r.json().catch(() => ({}));
  const d = j?.data;
  if (!r.ok || !j?.success || !d) { console.log('skinslink confirm', r.status, JSON.stringify(j).slice(0, 300)); return null; }
  if (d.status !== 'completed' || String(d.merchant_tx_id) !== payId) { console.log('skinslink not completed', d.status); return null; }
  const sum = +d.custom_currency_sum, rate = +d.custom_currency_rate;
  if (d.custom_currency !== 'RUB' || !(sum > 0) || !(rate > 0)) { console.log('skinslink no rub sum', JSON.stringify(d).slice(0, 300)); return null; }
  return { usd: sum / rate, raw: d }; // pay_skins умножит обратно на курс — получится та же сумма в рублях
}
// конец 7-дневного ожидания: перепроверяем у провайдера и только потом зачисляем
async function release(admin: ReturnType<typeof createClient>) {
  const { data: due } = await admin.from('payments').select('id, provider, ext_id, amount, raw').eq('status', 'hold').lte('hold_until', new Date().toISOString()).order('hold_until').limit(30);
  const res = { credited: 0, failed: 0, waiting: 0 };
  for (const p of (due || []) as { id: string; provider: string; ext_id: string; amount: number; raw: unknown }[]) {
    let ok = false, bad = false;
    try {
      if (p.provider === 'skinslink') {
        const r = await fetch(`${SL_API}/merchant/deposit/status?merchant_tx_id=${encodeURIComponent(p.id)}`, { headers: { 'x-api-key': env('SL_KEY'), accept: 'application/json' } });
        const j = await r.json().catch(() => ({})), d = j?.data;
        if (r.ok && j?.success && d && String(d.merchant_tx_id) === p.id) {
          if (['reverted', 'failed', 'canceled'].includes(d.status)) bad = true;
          else ok = d.status === 'completed' && +d.custom_currency_sum >= +p.amount - 0.01;
        }
      } else if (p.provider === 'skinsmoney') {
        ok = (await smConfirm(String(p.ext_id || ''), p.id, await smTestOk(admin, p.id))) !== null;
      }
    } catch (e) { console.log('release check', p.id, String(e)); }
    if (bad) { await admin.rpc('pay_fail', { p_id: p.id, p_raw: p.raw }); res.failed++; continue; }
    if (!ok) { console.log('release: provider did not confirm, keep waiting', p.id, p.provider); res.waiting++; continue; }
    const { error } = await admin.rpc('pay_credit', { p_id: p.id, p_ext: p.ext_id, p_amount: p.amount, p_raw: p.raw });
    if (error) { console.log('release credit', p.id, error.message); res.waiting++; } else res.credited++;
  }
  return json(res);
}
async function slWebhook(req: Request, admin: ReturnType<typeof createClient>) {
  const raw = await req.text();
  let j: Record<string, unknown>; try { j = JSON.parse(raw); } catch (_) { return new Response('bad json', { status: 400 }); }
  // подпись: base64( sha256( trade_id + merchant_secret ) )
  const want = b64(await sha256(String(j.trade_id ?? '') + env('SL_SECRET')));
  if (!safeEq(String(j.sign || ''), want)) { console.log('skinslink bad signature'); return new Response('bad signature', { status: 403 }); }
  const ok = () => new Response('OK', { status: 200 });
  const id = String(j.merchant_tx_id || ''), st = String(j.status || '');
  if (!/^[0-9a-f-]{36}$/i.test(id)) return ok();
  if (st === 'failed' || st === 'canceled') { await admin.rpc('pay_fail', { p_id: id, p_raw: j }); return ok(); }
  if (st === 'reverted') { console.log('skinslink reverted', id); await admin.rpc('pay_fail', { p_id: id, p_raw: j }); return ok(); } // откат обмена — ожидание отменяется, баланс не придёт
  if (st !== 'completed') return ok();                                               // hold — ждём окончания блокировки Steam
  const c = await slConfirm(id);
  if (!c) return new Response('not completed yet', { status: 409 });
  const { error } = await admin.rpc('pay_skins', { p_id: id, p_ext: 'sl-' + String(j.trade_id ?? ''), p_usd: c.usd, p_raw: { webhook: j, status: c.raw } });
  if (error) { console.log('skinslink credit', error.message); return new Response(error.message, { status: 400 }); }
  return ok();
}

// ---------- Coinso (coinso.io, бывший CryptoProc; документация: https://coinso.io/docs) — только крипта, оплата в своём окне на сайте (h2h) ----------
// Секреты (Edge Functions → Secrets): COINSO_PROJECT — ID проекта (Merchant ID из настроек проекта), COINSO_SECRET — Secret Key проекта
//   (им же Coinso подписывает уведомления). Не задано — крипта выключена, остальное работает как раньше.
// В кабинете Coinso, настройки проекта: Webhook URL = https://<проект>.supabase.co/functions/v1/payment?action=coinso_hook;
//   вкладка «Интеграция» → «Повторять при ошибке» — включить (если оплату ещё не видно в статусе, отвечаем 503 — пусть пришлёт снова).
// Как идёт оплата: окно на сайте → ?action=coinso_create {amount, currency, promo?} → Coinso выдаёт адрес кошелька и точную сумму в монете
//   (копейки в сумме — метка именно этого платежа). Окно каждые 6 с спрашивает ?action=coinso_check {id}: мы сами спрашиваем статус счёта
//   у Coinso и зачисляем, не дожидаясь уведомления. Уведомление ?action=coinso_hook — подпись X-Signature (HMAC-SHA256 тела, ключ COINSO_SECRET).
// Зачисляем ТОЛЬКО после перепроверки GET /payment/status: paid, наш номер заказа (custom), сумма не меньше заказа; зачисляется сумма заказа.
// Тестовый режим Coinso (test_mode: true) НЕ зачисляется (владелец 27.11): платёж помечается failed с пометкой test: true —
//   так проверяется вся цепочка без денег, а окно на сайте пишет «тестовая оплата дошла».
const CO_API = () => env('COINSO_API') || 'https://coinso.io/api';
const coOn = () => !!(env('COINSO_PROJECT') && env('COINSO_SECRET'));
const coId = /^[A-Za-z0-9]{4,32}$/, uuidRe = /^[0-9a-f-]{36}$/i;
type CoInfo = { min: number; max: number; coins: { code: string; name: string; symbol: string; network: string; icon: string; group: string | null }[] };
const coMin = (c: CoInfo) => Math.max(PAY_MIN(), Math.ceil(c.min || 0));
const coMax = (c: CoInfo) => (c.max > 0 ? Math.min(1000000, Math.floor(c.max)) : 1000000);
// сумма в монете — строкой и без «1e-7» (у BTC бывают очень маленькие суммы)
const coNum = (v: unknown) => typeof v === 'string' ? v.trim() : typeof v === 'number' && v > 0 ? (v < 1e-6 ? v.toFixed(12).replace(/0+$/, '') : String(v)) : '';
async function coApi(path: string, body?: unknown) {
  const r = await fetch(CO_API() + path, {
    method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(25000),
    headers: { accept: 'application/json', authorization: 'Bearer ' + env('COINSO_SECRET'), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { code: r.status, j: await r.json().catch(() => ({})) as Record<string, any> };
}
// какие монеты включены в проекте и лимиты крипты (GET /payment/methods) — держим 10 минут, при ошибке спросим снова через минуту
let coCache: { t: number; v: CoInfo | null } | null = null;
async function coinsoInfo(): Promise<CoInfo | null> {
  if (coCache && Date.now() - coCache.t < 600000) return coCache.v;
  let v: CoInfo | null = null;
  try {
    const { code, j } = await coApi('/payment/methods?project_id=' + encodeURIComponent(env('COINSO_PROJECT').trim()));
    const c = Array.isArray(j?.methods) ? j.methods.find((x: any) => x?.method === 'crypto' && x?.available !== false) : null;
    const coins = (Array.isArray(c?.currencies) ? c.currencies : []).filter((x: any) => /^[a-z0-9_]{2,24}$/.test(String(x?.code))).map((x: any) => ({
      code: String(x.code), name: String(x.name || x.code).slice(0, 40), symbol: String(x.symbol || '').slice(0, 12), network: String(x.network || '').slice(0, 20),
      icon: /^https:\/\/[\w.-]+\//.test(String(x.icon || '')) ? String(x.icon) : '', group: x.group ? String(x.group).slice(0, 12) : null }));
    if (coins.length) v = { min: +c.min_amount || 0, max: +c.max_amount || 0, coins };
    else console.log('coinso methods', code, JSON.stringify(j).slice(0, 300));
  } catch (e) { console.log('coinso methods', (e as Error).message); }
  coCache = { t: v ? Date.now() : Date.now() - 540000, v };
  return v;
}
async function coinsoCreate(req: Request, admin: ReturnType<typeof createClient>) {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const { data: u } = await admin.auth.getUser(token);
  if (!u?.user) return json({ error: 'not authenticated' }, 401);
  const b = await req.json().catch(() => ({}));
  const co = await coinsoInfo();
  if (!co) return json({ error: 'provider unavailable' }, 502);
  const coin = co.coins.find(x => x.code === b.currency);
  if (!coin) return json({ error: 'bad currency' }, 400);
  const amount = Math.round(+b.amount);
  if (!(amount >= coMin(co) && amount <= coMax(co))) return json({ error: 'limits' }, 400);
  const promo = typeof b.promo === 'string' && /^[A-Za-z0-9]{2,24}$/.test(b.promo) ? b.promo.toUpperCase() : null;
  const promoIp = promo ? req.headers.get('cf-connecting-ip') : null;
  if (promo && !promoIp) return json({ error: 'Не удалось проверить IP. Попробуйте позже.' }, 503);
  const { data: pay, error } = await admin.from('payments').insert({ uid: u.user.id, amount, method: 'crypto', promo, promo_ip: promoIp, provider: 'coinso' }).select('id').single();
  if (error || !pay) return json({ error: 'db error' }, 500);
  const h = (k: string, n: number) => (req.headers.get(k) || '').slice(0, n) || undefined;
  const ip = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || req.headers.get('x-real-ip') || req.headers.get('cf-connecting-ip') || undefined;
  try {
    const { code, j } = await coApi('/payment/create', {
      project_id: /^\d+$/.test(env('COINSO_PROJECT').trim()) ? +env('COINSO_PROJECT').trim() : env('COINSO_PROJECT').trim(),
      amount, method: 'crypto', integration_type: 'h2h', currency: coin.code, description: 'Пополнение баланса RUSH CASE', custom: pay.id,
      client_user_id: u.user.id, client_ip: ip, client_user_agent: h('user-agent', 400), client_language: h('accept-language', 100),
      success_url: SITE + '?pay=ok', fail_url: SITE + '?pay=fail',
    });
    const inv = String(j?.invoice_id || ''), wallet = String(j?.wallet || '').trim(), sum = coNum(j?.amount);
    if (!j?.success || !coId.test(inv) || !wallet || !(+sum > 0)) {
      console.log('coinso create', code, JSON.stringify(j).slice(0, 400));
      throw new Error(j?.error_code === 'amount_out_of_range' ? 'limits' : 'provider unavailable');
    }
    const c = { invoice_id: inv, wallet, amount: sum, currency: coin.code, expires_in: Math.max(60, Math.min(86400, +j.expires_in || 1800)),
      test: !!j.test_mode, test_url: /^https:\/\//.test(String(j.test_url || '')) ? String(j.test_url) : '' };
    await admin.from('payments').update({ ext_id: inv, raw: { coinso: c } }).eq('id', pay.id);
    return json({ id: pay.id, ...c, coin });
  } catch (e) {
    await admin.rpc('pay_fail', { p_id: pay.id });
    return json({ error: (e as Error)?.message === 'limits' ? 'limits' : 'provider unavailable' }, 502);
  }
}
// перепроверка счёта у Coinso и зачисление. Ответ: paid | pending | expired | failed | test | unknown; ошибка — Coinso не ответил
async function coinsoSettle(admin: ReturnType<typeof createClient>, id: string, hook?: Record<string, unknown>): Promise<string> {
  const { data: pay } = await admin.from('payments').select('id, amount, status, ext_id, provider, raw').eq('id', id).maybeSingle();
  if (!pay || pay.provider !== 'coinso' || !coId.test(String(pay.ext_id || ''))) return 'unknown';
  if (hook && String(hook.invoice_id || '') !== pay.ext_id) { console.log('coinso hook: invoice mismatch', id, hook.invoice_id); return 'unknown'; }
  if (pay.status === 'paid') return 'paid';
  if (pay.raw?.test) return 'test';
  const r = await fetch(`${CO_API()}/payment/status?uuid=${encodeURIComponent(pay.ext_id)}`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
  const s = await r.json().catch(() => ({})) as Record<string, any>;
  if (!r.ok || !s?.success || String(s.invoice_id) !== pay.ext_id || String(s.custom ?? '') !== pay.id) {
    console.log('coinso status', r.status, JSON.stringify(s).slice(0, 300)); throw new Error('not confirmed');
  }
  const raw = { coinso: pay.raw?.coinso ?? null, status: s, ...(hook ? { webhook: hook } : {}) };
  if (s.status === 'paid') {
    if (s.test_mode) { await admin.rpc('pay_fail', { p_id: id, p_raw: { ...raw, test: true } }); return 'test'; } // тест — без денег
    const got = +s.amount, want = +pay.amount;
    const { error } = await admin.rpc('pay_credit', { p_id: id, p_ext: pay.ext_id, p_amount: got >= want ? want : got, p_raw: raw }); // меньше заказа — не зачислит (amount mismatch)
    if (error) { console.log('coinso credit', id, error.message); throw new Error('credit'); }
    return 'paid';
  }
  if (s.status === 'failed' || s.status === 'expired') { await admin.rpc('pay_fail', { p_id: id, p_raw: raw }); return s.status; } // поздняя оплата всё равно зачислится: pay_credit не смотрит на failed
  return 'pending';
}
async function coinsoCheck(req: Request, admin: ReturnType<typeof createClient>) {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const { data: u } = await admin.auth.getUser(token);
  if (!u?.user) return json({ error: 'not authenticated' }, 401);
  const b = await req.json().catch(() => ({})), id = String(b.id || '');
  if (!uuidRe.test(id)) return json({ error: 'bad id' }, 400);
  const { data: pay } = await admin.from('payments').select('uid').eq('id', id).maybeSingle();
  if (!pay || pay.uid !== u.user.id) return json({ error: 'not found' }, 404);
  try { return json({ status: await coinsoSettle(admin, id) }); } catch (_) { return json({ status: 'pending' }); }
}
async function coinsoHook(req: Request, admin: ReturnType<typeof createClient>) {
  const raw = await req.text(), sig = (req.headers.get('x-signature') || '').trim().toLowerCase();
  if (!sig || !safeEq(sig, await hmac('SHA-256', env('COINSO_SECRET'), raw))) return new Response('bad signature', { status: 403 });
  let j: Record<string, unknown> = {};
  try { j = JSON.parse(raw); } catch (_) { return new Response('bad json', { status: 400 }); }
  const id = String(j.custom || '');
  if (!uuidRe.test(id)) return json({ ok: true, skip: 'not ours' }); // оплата по ссылке-виджету без нашего заказа — не трогаем
  try {
    const st = await coinsoSettle(admin, id, j);
    if (j.event === 'payment.success' && st === 'pending') return json({ error: 'not confirmed yet' }, 503); // Coinso ещё не показывает оплату — пусть повторит
    return json({ ok: true, status: st });
  } catch (_) { return json({ error: 'not confirmed yet' }, 503); }
}


Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  const url = new URL(req.url), action = url.searchParams.get('action');
  const admin = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
  const rukassaOn = rukassaReady();
  const configuredProvider = env('PAY_PROVIDER');
  // После подключения RuKassa новые счета СБП и карт идут через неё; brpay_hook продолжает принимать старые платежи.
  const provider = configuredProvider === 'brpay' && rukassaOn ? 'rukassa' : configuredProvider;
  const supported = ['sbp', 'card', 'intl', 'crypto'];
  const ruSelected = provider === 'rukassa';
  const METHODS = ruSelected ? Object.keys(RUKASSA_METHODS)
    : (env('PAY_METHODS') || supported.join(',')).split(',').map(x => x.trim()).filter(x => supported.includes(x));
  const P = ruSelected && !rukassaOn ? undefined : PROVIDERS[provider];
  if (action === 'status') {
    let rate = 0; if (smOn()) { const { data } = await admin.from('site_cfg').select('v').eq('k', 'skins').maybeSingle(); rate = +(data?.v?.rate ?? 90) || 90; }
    if (!rate && slOn()) { const { data } = await admin.from('site_cfg').select('v').eq('k', 'skins').maybeSingle(); rate = +(data?.v?.rate ?? 90) || 90; }
    const lim = provider === 'brpay' ? await brLimits() : null; // сумма в окне — в пределах лимитов кассы
    const min = Math.max(PAY_MIN(), lim?.min ? Math.ceil(lim.min) : 0), max = lim?.max ? Math.min(1000000, Math.floor(lim.max)) : 1000000;
    // крипта через Coinso — своя касса со своими лимитами и списком монет; включена — способ «crypto» есть всегда
    const co = coOn() ? await coinsoInfo() : null, methods = P ? [...METHODS] : [];
    if (co && !methods.includes('crypto')) methods.push('crypto');
    const cryptoCfg = co ? { min: coMin(co), max: coMax(co), coins: co.coins } : null;
    const methodTerms = ruSelected && P ? Object.fromEntries(Object.entries(RUKASSA_METHODS).map(([method, { min, max, fee }]) => [method, { min, max, fee }])) : null;
    return json({ live: !!P || !!co, methodTerms, fiatProvider: P ? provider : null, methods: methods.length ? methods : METHODS, skins: smOn(), skinslink: slOn(), skinsRate: rate, min, max: max >= min ? max : 1000000, crypto: cryptoCfg });
  }
  // крипта (Coinso) работает независимо от основной кассы
  if (action === 'coinso_create') return coOn() ? coinsoCreate(req, admin) : json({ error: 'crypto disabled' }, 503);
  if (action === 'coinso_check') return coOn() ? coinsoCheck(req, admin) : json({ error: 'crypto disabled' }, 503);
  if (action === 'coinso_hook') return coOn() ? coinsoHook(req, admin) : new Response('disabled', { status: 503 });
  // пополнение скинами работает независимо от основной кассы
  if (action === 'release') return release(admin);
  if (action === 'skins_create') return smOn() ? skinsCreate(req, admin) : json({ error: 'skins disabled' }, 503);
  if (action === 'skins') return smOn() ? skinsIpn(req, admin) : new Response('disabled', { status: 503 });
  if (action === 'skinslink_create') return slOn() ? slCreate(req, admin) : json({ error: 'skinslink disabled' }, 503);
  if (action === 'skinslink') return slOn() ? slWebhook(req, admin) : new Response('disabled', { status: 503 });
  // уведомления FreeKassa принимаем и когда основной кассой выбрана другая: платёж мог начаться до переключения
  const fkOn = !!(env('FKC_SHOP_ID') && env('FKC_SECRET1') && env('FKC_SECRET2') && env('FKC_API_KEY'));
  if (action === 'fk_hook' && !fkOn) return new Response('disabled', { status: 503 });
  // то же для Prime Payments: уведомления работают независимо от основной кассы
  const primeOn = !!(env('PRIME_PROJECT') && env('PRIME_SECRET1') && env('PRIME_SECRET2'));
  if (action === 'prime_hook' && !primeOn) return new Response('disabled', { status: 503 });
  // и для Black Rabbit
  const brOn = !!(env('BRPAY_TOKEN') && env('BRPAY_MERCHANT'));
  if (action === 'brpay_hook' && !brOn) return new Response('disabled', { status: 503 });
  if (action === 'rukassa_hook' && !rukassaOn) return new Response('disabled', { status: 503 });
  if (action === 'rukassa_hook' && req.method !== 'POST') return new Response('method not allowed', { status: 405 });
  const H = action === 'rukassa_hook' ? PROVIDERS.rukassa : action === 'fk_hook' ? PROVIDERS.freekassa
    : action === 'prime_hook' ? PROVIDERS.prime : action === 'brpay_hook' ? PROVIDERS.brpay : P;
  if (!H) return json({ error: 'payments disabled' }, 503);

  // 1) игрок создаёт платёж
  if (action === 'create') {
    const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    const { data: u } = await admin.auth.getUser(token);
    if (!u?.user) return json({ error: 'not authenticated' }, 401);
    const b = await req.json().catch(() => ({}));
    if (ruSelected && !METHODS.includes(b.method)) return json({ error: 'bad method' }, 400);
    const amount = Math.round(+b.amount), method = METHODS.includes(b.method) ? b.method : METHODS[0] || 'sbp';
    const limits = ruSelected ? RUKASSA_METHODS[method] : { min: PAY_MIN(), max: 1000000 };
    if (!(amount >= limits.min && amount <= limits.max)) return json({ error: 'bad amount', min: limits.min, max: limits.max }, 400);
    const formMethod = ruSelected && (method === 'card' || method === 'sbp_p2p');
    const ownerTest = formMethod && b.site_form === 'owner_test';
    let requestForm = formMethod && (ownerTest || b.site_form === true) && env('RUKASSA_H2H') === '1';
    if (ownerTest && !requestForm) {
      const { data: owner } = await admin.from('staff').select('uid').eq('uid', u.user.id).eq('role', 'owner').maybeSingle();
      requestForm = !!owner;
    }
    const promo = typeof b.promo === 'string' && /^[A-Za-z0-9]{2,24}$/.test(b.promo) ? b.promo.toUpperCase() : null;
    const promoIp = promo ? req.headers.get('cf-connecting-ip') : null;
    if (promo && !promoIp) return json({ error: 'Не удалось проверить IP. Попробуйте позже.' }, 503);
    const { data: pay, error } = await admin.from('payments').insert({ uid: u.user.id, amount, method, promo, promo_ip: promoIp, provider }).select('id, uid, amount, method').single();
    if (error || !pay) return json({ error: 'db error' }, 500);
    try {
      const c = await P.createUrl(pay as Pay, requestForm);
      if (typeof c !== 'string' && c.ext) {
        const { error: saveError } = await admin.from('payments').update({ ext_id: c.ext }).eq('id', pay.id);
        if (provider === 'rukassa' && saveError) {
          console.warn('RuKassa create invoice save error', saveError.code || 'unknown');
          throw new Error('RuKassa invoice not saved');
        }
      }
      if (typeof c !== 'string' && 'form' in c) {
        if (ownerTest) console.info('RuKassa H2H test: requisites received', method);
        const response = json({ form: c.form, id: pay.id });
        response.headers.set('cache-control', 'no-store');
        return response;
      }
      if (ownerTest && requestForm) console.info('RuKassa H2H test: hosted page received', method);
      return json({ url: typeof c === 'string' ? c : c.url, id: pay.id });
    } catch (e) { await admin.rpc('pay_fail', { p_id: pay.id }); return json({ error: (e as Error)?.message === 'limits' ? 'limits' : 'provider unavailable' }, 502); }
  }

  // 2) уведомление кассы
  if (action === 'webhook' || action === 'fk_hook' || action === 'prime_hook' || action === 'brpay_hook' || action === 'rukassa_hook') {
    const raw = await req.text();
    let n: Note | null;
    try { n = await H.parse(req, raw, admin); } catch (_) { return json({ error: 'not confirmed yet' }, 409); } // касса не подтвердила оплату — пусть пришлёт уведомление ещё раз
    if (!n) return json({ error: 'bad signature' }, 403);
    let rawJson: unknown = raw; try { rawJson = JSON.parse(raw); } catch (_) { /* форма */ }
    if (n.raw !== undefined) rawJson = n.raw;
    if (n.skip) return n.ok({ ok: true });
    if (!n.paid) { await admin.rpc('pay_fail', { p_id: n.id, p_raw: rawJson }); return n.ok({ ok: true }); }
    const { data, error } = await admin.rpc('pay_credit', { p_id: n.id, p_ext: n.ext, p_amount: n.amount, p_raw: rawJson });
    if (error) return json({ error: error.message }, 400);   // касса повторит уведомление
    return n.ok(data);
  }

  // тестовая «страница оплаты» (только PAY_PROVIDER=test)
  if (action === 'testpay' && env('PAY_PROVIDER') === 'test') {
    const id = url.searchParams.get('id') || '', { data: pay } = await admin.from('payments').select('id, amount').eq('id', id).maybeSingle();
    if (!pay) return json({ error: 'not found' }, 404);
    const body = JSON.stringify({ order_id: pay.id, amount: pay.amount, sign: await sha256(`${pay.id}:${pay.amount}:${env('PAY_SECRET')}`) });
    await fetch(`${env('SUPABASE_URL')}/functions/v1/payment?action=webhook`, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
    return Response.redirect(SITE + '?pay=ok', 302);
  }
  return json({ error: 'unknown action' }, 400);
});
