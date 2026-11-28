// Проверка supabase/streak.sql на PGlite (локальный Postgres): в любой папке  npm i @electric-sql/pglite , потом
//   node tools/streak-test.mjs supabase/streak.sql   (запускать из папки, где установлен pglite, указав полные пути)
import { PGlite } from '@electric-sql/pglite';
import fs from 'fs';
const SQL = fs.readFileSync(process.argv[2], 'utf8');
const db = new PGlite();
const q = async (s, p) => (await db.query(s, p)).rows;
const ok = (c, m) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };

await db.exec(`
create role anon; create role authenticated;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
create table public.profiles (id uuid primary key, name text not null, data jsonb not null default '{}', updated_at timestamptz default now());
create table public.site_cfg (k text primary key, v jsonb not null, updated_at timestamptz not null default now());
create table public.live_drops (id bigserial primary key, uid uuid, name text, n text, t text, c text, x numeric, ts timestamptz default now());
create table public.site_events (id bigserial primary key, uid uuid, sid text, kind text, amount numeric default 0, won numeric default 0, x numeric default 0, c text, ts timestamptz default now());
create function public._ms() returns bigint language sql stable as $$ select (extract(epoch from clock_timestamp()) * 1000)::bigint $$;
create function public._norm(d jsonb) returns jsonb language sql immutable as $$ select jsonb_build_object('balance', 0, 'stats', '{}'::jsonb) || coalesce(d, '{}'::jsonb) $$;
create function public._me() returns jsonb language plpgsql as $$ declare d jsonb; begin select public._norm(data) into d from public.profiles where id = auth.uid() for update; return d; end $$;
create function public._save(d jsonb) returns void language sql as $$ update public.profiles set data = d, updated_at = now() where id = auth.uid() $$;
create function public._stat(d jsonb, k text, add numeric) returns jsonb language sql immutable as $$
  select jsonb_set(d, '{stats}', coalesce(d->'stats', '{}'::jsonb) || jsonb_build_object(k, coalesce((d->'stats'->>k)::numeric, 0) + add)) $$;
create function public._bal(d jsonb, add numeric) returns jsonb language sql immutable as $$
  select jsonb_set(d, '{balance}', to_jsonb(round(greatest(0, coalesce((d->>'balance')::numeric, 0) + add), 2))) $$;
create function public._live(p_n text, p_t text, p_c text, p_x numeric) returns void language sql as $$
  insert into public.live_drops (uid, name, n, t, c, x) select auth.uid(), p.name, p_n, p_t, p_c, p_x from public.profiles p where p.id = auth.uid() $$;
-- открытие кейса как в server.sql: дроп в ленту ДО сохранения профиля; rc — без трат и без ленты
create function public.t_open(p_cost numeric, p_n int default 1, p_rc boolean default false) returns void language plpgsql as $$
declare d jsonb := public._me(); i int; begin
  if not p_rc then d := public._bal(d, -p_cost * p_n); end if;
  for i in 1..p_n loop if not p_rc then perform public._live('AK', 'case', 'x', 0); end if; end loop;
  d := public._stat(d, 'opened', p_n);
  if not p_rc then d := public._stat(d, 'spent', p_cost * p_n); end if;
  perform public._save(d);
end $$;
insert into public.profiles (id, name, data) values
  ('11111111-1111-1111-1111-111111111111', 'A', '{"balance":10000}'),
  ('22222222-2222-2222-2222-222222222222', 'B', '{"balance":10000}'),
  ('33333333-3333-3333-3333-333333333333', 'C', '{"balance":10000}');
`);
// история для восстановления стрика у C: 12 дней подряд до вчера (по 100 ₽), и старая серия 3 дня
await db.exec(`insert into public.site_events (uid, kind, amount, ts)
  select '33333333-3333-3333-3333-333333333333', 'open', 100, ((now() at time zone 'Europe/Moscow')::date - g + time '12:00') at time zone 'Europe/Moscow' from generate_series(1, 12) g;
  insert into public.site_events (uid, kind, amount, ts)
  select '33333333-3333-3333-3333-333333333333', 'open', 100, ((now() at time zone 'Europe/Moscow')::date - g + time '12:00') at time zone 'Europe/Moscow' from generate_series(20, 22) g;`);

await db.exec(SQL);
await db.exec(SQL); // повторный запуск безопасен
// тестовый «сегодня»
await db.exec(`create table t_day (d date); insert into t_day values ((now() at time zone 'Europe/Moscow')::date);
create or replace function public._sk_today() returns date language sql stable as $$ select d from t_day $$;`);
const A = '11111111-1111-1111-1111-111111111111', B = '22222222-2222-2222-2222-222222222222', C = '33333333-3333-3333-3333-333333333333';
const as = u => db.exec(`select set_config('test.uid', '${u}', false)`);
const next = (k = 1) => db.exec(`update t_day set d = d + ${k}`);
const prof = async u => (await q(`select sk_days, sk_last, sk_spent::float, sk_paid, sk_best, (data->>'balance')::float bal from public.profiles where id = $1`, [u]))[0];
const sync = async () => (await q(`select public.streak_sync() r`))[0].r;
const lastDrop = async () => (await q(`select sk from public.live_drops order by id desc limit 1`))[0].sk;

// C: восстановлен по журналу
let c = await prof(C);
ok(c.sk_days === 12 && c.sk_paid === 1 && c.sk_best === 12 && c.sk_spent === 200, `восстановление: 12 дней, значок 1 уже оплачен, блок 11–12 = 200 ₽ (${JSON.stringify(c)})`);

// A: дни 1–9 по кейсу 29 ₽
await as(A);
for (let i = 1; i <= 9; i++) { await db.exec(`select public.t_open(29)`); ok(await lastDrop() === i, `день ${i}: в ленте стрик ${i}`); if (i < 9) await next(); }
await db.exec(`select public.t_open(29)`); // второй раз в тот же день
let a = await prof(A);
ok(a.sk_days === 9 && a.sk_spent === 290, `9 дней, потрачено 290 (${JSON.stringify(a)})`);
await next();
await db.exec(`select public.t_open(29)`);
a = await prof(A);
ok(a.sk_days === 10 && a.sk_paid === 0, `10-й день, 319 ₽ < 500 — награды нет`);
ok((await q(`select count(*)::int n from public.streak_rewards where uid = $1`, [A]))[0].n === 0, 'в streak_rewards пусто');
await db.exec(`select public.t_open(200)`);
a = await prof(A);
ok(a.sk_paid === 1 && a.sk_spent === 519, `тот же 10-й день, 519 ₽ — значок 1 оплачен (${JSON.stringify(a)})`);
await db.exec(`select public.t_open(200)`);
ok((await q(`select count(*)::int n from public.streak_rewards where uid = $1`, [A]))[0].n === 1, 'повторно в тот же день награды нет');
let bal0 = (await prof(A)).bal, r = await sync();
ok(r.got.length === 1 && +r.got[0].amount === 50 && r.days === 10 && r.data, `streak_sync: зачислено 50 ₽ (${JSON.stringify(r.got)})`);
ok((await prof(A)).bal === bal0 + 50, 'баланс +50');
r = await sync();
ok(r.got.length === 0 && r.data === null && r.hist.length === 1, 'второй вызов — ничего не начисляет, история 1');
// день 11 — новый блок
await next(); await db.exec(`select public.t_open(29)`);
a = await prof(A); ok(a.sk_days === 11 && a.sk_spent === 29, `день 11: блок начался заново (${a.sk_spent})`);
// R-COIN кейс тоже засчитывает день
await next(); await db.exec(`select public.t_open(0, 1, true)`);
a = await prof(A); ok(a.sk_days === 12, 'день 12 засчитан кейсом за R-COIN');
// дни 13–20 по 60 ₽ → блок 29+0+8*60 = 509 → значок 2 (60 ₽)
for (let i = 13; i <= 20; i++) { await next(); await db.exec(`select public.t_open(60)`); }
a = await prof(A); ok(a.sk_days === 20 && a.sk_paid === 2, `день 20: значок 2 (${JSON.stringify(a)})`);
r = await sync(); ok(+r.got[0].amount === 60, 'награда за значок 2 = 60 ₽');
// пропуск дня: вчера не открывал → стрик в 0
await next(2);
ok((await sync()).days === 0, 'пропустил день — стрик 0 (до открытия)');
ok((await q(`select public.streak_of($1) s`, [A]))[0].s === 0, 'streak_of тоже 0');
await db.exec(`select public.t_open(600)`);
a = await prof(A); ok(a.sk_days === 1 && a.sk_paid === 0 && a.sk_best === 20, `после сброса: 1 день, лучший 20`);
// снова до 10 дней — награда снова
for (let i = 2; i <= 10; i++) { await next(); await db.exec(`select public.t_open(29)`); }
a = await prof(A); ok(a.sk_paid === 1, 'после сброса значок 1 оплачивается снова');
r = await sync(); ok(+r.got[0].amount === 50 && r.hist.length === 3, 'снова +50, в истории 3 награды');
// апгрейд/контракт в ленте — текущий стрик без +1
await db.exec(`insert into public.live_drops (uid, name, n, t) values ('${A}', 'A', 'AK', 'upg')`);
ok(await lastDrop() === 10, 'дроп апгрейда: стрик 10');
// вчерашний стрик у C, сегодня (тест-день сдвинут) — проверим streak_of для B (никогда не открывал)
ok((await q(`select public.streak_of($1) s`, [B]))[0].s === 0, 'B без стрика — 0');
// 7 значков максимум: 80-й день без награды
await db.exec(`update public.profiles set sk_days = 79, sk_paid = 7, sk_spent = 1000 where id = '${A}'`);
await next(); await db.exec(`select public.t_open(29)`);
a = await prof(A); ok(a.sk_days === 80 && (await q(`select count(*)::int n from public.streak_rewards where uid = $1 and got_at is null`, [A]))[0].n === 0, '80-й день — 8-го значка нет, награды нет');
// права
const pr = await q(`select has_function_privilege('anon', 'public.streak_sync()', 'EXECUTE') s, has_function_privilege('anon', 'public.streak_of(uuid)', 'EXECUTE') o, has_table_privilege('authenticated', 'public.streak_rewards', 'SELECT') t`);
ok(!pr[0].s && pr[0].o && !pr[0].t, `права: anon не зовёт streak_sync, streak_of — всем, streak_rewards закрыта (${JSON.stringify(pr[0])})`);
// без входа
await db.exec(`select set_config('test.uid', '', false)`);
try { await sync(); ok(false, 'streak_sync без входа должен падать'); } catch (e) { ok(/not authenticated/.test(e.message), 'streak_sync без входа — not authenticated'); }
console.log(process.exitCode ? 'ЕСТЬ ОШИБКИ' : 'ВСЁ ОК');
