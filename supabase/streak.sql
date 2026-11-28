-- =====================================================================
-- RUSH CASE — СТРИК: сколько дней подряд игрок открывает кейсы (владелец 29.11.2026).
--   * день засчитывается за любое открытие кейса (обычный, бесплатный из подарка, «Собери сам», за R-COIN);
--   * граница дня — 00:00 по Москве; пропустил день — стрик сгорает в 0;
--   * 7 значков: 10 · 20 · 30 · 40 · 50 · 60 · 70 дней (картинки assets/streak/s1…s7.webp);
--   * за каждый значок — деньги на баланс, если за эти 10 дней игрок потратил на кейсы от 500 ₽
--     (= минимальное пополнение): 50 · 60 · 70 · 80 · 90 · 100 · 110 ₽; после сброса стрика — снова, каждый раз.
-- Почему условие 500 ₽: возврат кейсов 80% → кейс за 29 ₽ раз в день приносит сайту ~6 ₽/день, без условия
--   награды ушли бы в минус (ежедневный бонус и так оплачивает такой кейс).
--
-- Как устроено:
--   * счёт — триггер на profiles: сервер увеличил data → stats.opened, значит открыт кейс (как weekly_drop.sql —
--     журнал site_events не годится, в него может писать браузер). open_case и другие функции не переписываются;
--   * награда сначала записывается в streak_rewards, на баланс её кладёт streak_sync() (сайт зовёт её после открытия
--     и при входе) — так награду не затрёт ни одна функция, которая сохраняет профиль из своей копии;
--   * в ленте LIVE у дропа — стрик автора (live_drops.sk), его ставит триггер при записи дропа;
--   * streak_of(id) — стрик любого игрока (публичный профиль); streak_sync() — свой стрик, правила, награды.
-- Настройки — site_cfg 'streak' (менять без кода):
--   update public.site_cfg set v = '{"step":10,"min":500,"pay":[50,60,70,80,90,100,110]}' where k = 'streak';
-- Запуск: Supabase → SQL Editor → вставить весь файл → Run. Повторный запуск безопасен.
-- =====================================================================

insert into public.site_cfg (k, v) values ('streak', '{"step":10,"min":500,"pay":[50,60,70,80,90,100,110]}'::jsonb)
on conflict (k) do nothing;

-- стрик игрока: читать свою строку игрок может (политика «read own»), менять — только сервер (hardening.sql)
alter table public.profiles add column if not exists sk_days int not null default 0;        -- дней подряд на день sk_last
alter table public.profiles add column if not exists sk_last date;                          -- последний засчитанный день (МСК)
alter table public.profiles add column if not exists sk_spent numeric not null default 0;   -- потрачено на кейсы в текущих 10 днях
alter table public.profiles add column if not exists sk_paid int not null default 0;        -- за какой значок этой серии уже есть награда
alter table public.profiles add column if not exists sk_best int not null default 0;        -- лучший стрик за всё время

-- награды: строка появляется при получении значка, got_at — когда деньги легли на баланс
create table if not exists public.streak_rewards (
  id bigserial primary key,
  uid uuid not null references public.profiles (id) on delete cascade,
  lvl int not null,                 -- номер значка 1…7
  days int not null,                -- стрик в этот момент
  amount numeric not null,          -- сколько ₽
  spent numeric not null default 0, -- сколько потрачено за эти 10 дней
  ts timestamptz not null default now(),
  got_at timestamptz
);
create index if not exists streak_rewards_uid on public.streak_rewards (uid, id desc);
alter table public.streak_rewards enable row level security;
revoke all on public.streak_rewards from anon, authenticated;

-- сегодня по Москве
create or replace function public._sk_today() returns date language sql stable as $$
  select (now() at time zone 'Europe/Moscow')::date
$$;
-- действующий стрик: последний день — сегодня или вчера (сегодня ещё можно продлить), иначе сгорел
create or replace function public._sk_live(p_days int, p_last date) returns int language sql stable as $$
  select case when p_last is not null and p_last >= public._sk_today() - 1 then coalesce(p_days, 0) else 0 end
$$;
create or replace function public._sk_cfg() returns jsonb language sql stable as $$
  select '{"step":10,"min":500,"pay":[50,60,70,80,90,100,110]}'::jsonb || coalesce((select v from public.site_cfg where k = 'streak'), '{}'::jsonb)
$$;

-- счёт дней: сервер сохранил профиль, и в нём стало больше открытых кейсов
create or replace function public._sk_count() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  n numeric := coalesce((new.data->'stats'->>'opened')::numeric, 0) - coalesce((old.data->'stats'->>'opened')::numeric, 0);
  s numeric := greatest(0, coalesce((new.data->'stats'->>'spent')::numeric, 0) - coalesce((old.data->'stats'->>'spent')::numeric, 0));
  t date := public._sk_today(); c jsonb; stp int; lv int; amt numeric;
begin
  if n <= 0 then return new; end if;
  c := public._sk_cfg(); stp := greatest(1, coalesce((c->>'step')::int, 10));
  if new.sk_last is not distinct from t then
    null;                                                   -- сегодня уже засчитан
  elsif new.sk_last = t - 1 then
    new.sk_days := new.sk_days + 1;                         -- день подряд
    if (new.sk_days - 1) % stp = 0 then new.sk_spent := 0; end if;   -- начались следующие 10 дней
  else
    new.sk_days := 1; new.sk_spent := 0; new.sk_paid := 0;  -- первый день или стрик сгорел
  end if;
  new.sk_last := t;
  new.sk_spent := round(new.sk_spent + s, 2);
  new.sk_best := greatest(new.sk_best, new.sk_days);
  -- значок получен сегодня (10-й, 20-й… день) и за эти 10 дней потрачено от min — награда, один раз за значок в этой серии
  lv := new.sk_days / stp;
  if new.sk_days % stp = 0 and lv >= 1 and lv <= least(7, jsonb_array_length(c->'pay')) and new.sk_paid < lv
     and new.sk_spent >= coalesce((c->>'min')::numeric, 500) then
    amt := coalesce((c->'pay'->>(lv - 1))::numeric, 0);
    new.sk_paid := lv;
    if amt > 0 then
      insert into public.streak_rewards (uid, lvl, days, amount, spent) values (new.id, lv, new.sk_days, amt, new.sk_spent);
    end if;
  end if;
  return new;
end $$;
drop trigger if exists profiles_sk_count on public.profiles;
create trigger profiles_sk_count before update of data on public.profiles for each row execute function public._sk_count();

-- стрик автора у каждого дропа ленты LIVE. Дроп кейса пишется до сохранения профиля, поэтому для кейса
-- считаем «как будет после этого открытия»: вчера — +1, раньше — 1
alter table public.live_drops add column if not exists sk smallint not null default 0;
create or replace function public._sk_drop() returns trigger
language plpgsql security definer set search_path = public as $$
declare p record; t date := public._sk_today();
begin
  select sk_days, sk_last into p from public.profiles where id = new.uid;
  if not found then return new; end if;
  new.sk := least(9999, case
    when new.t = 'case' then case when p.sk_last = t then p.sk_days when p.sk_last = t - 1 then p.sk_days + 1 else 1 end
    else public._sk_live(p.sk_days, p.sk_last) end);
  return new;
end $$;
drop trigger if exists live_drops_sk on public.live_drops;
create trigger live_drops_sk before insert on public.live_drops for each row execute function public._sk_drop();

-- стрик любого игрока (публичный профиль): только число дней
create or replace function public.streak_of(p_id uuid) returns int
language sql stable security definer set search_path = public as $$
  select coalesce((select public._sk_live(sk_days, sk_last) from public.profiles where id = p_id), 0)
$$;

-- свой стрик: состояние, правила, история наград; заодно кладёт на баланс полученные награды
create or replace function public.streak_sync() returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); d jsonb; got jsonb; tot numeric; p record; live int; c jsonb := public._sk_cfg();
begin
  if me is null then raise exception 'not authenticated'; end if;
  if exists (select 1 from public.streak_rewards where uid = me and got_at is null) then
    d := public._me();   -- сначала профиль (блокировка), потом награды — тот же порядок, что при открытии кейса
    with g as (update public.streak_rewards set got_at = now() where uid = me and got_at is null returning lvl, days, amount)
    select coalesce(jsonb_agg(jsonb_build_object('lvl', lvl, 'days', days, 'amount', amount) order by lvl), '[]'::jsonb), coalesce(sum(amount), 0)
      into got, tot from g;
    if tot > 0 then d := public._bal(d, tot); perform public._save(d); end if;
  end if;
  select sk_days, sk_last, sk_spent, sk_paid, sk_best into p from public.profiles where id = me;
  live := public._sk_live(p.sk_days, p.sk_last);
  return jsonb_build_object(
    'days', live, 'today', coalesce(p.sk_last = public._sk_today(), false), 'best', coalesce(p.sk_best, 0),
    'spent', case when live > 0 then p.sk_spent else 0 end, 'paid', case when live > 0 then p.sk_paid else 0 end, 'cfg', c,
    'got', coalesce(got, '[]'::jsonb), 'data', d,
    'hist', (select coalesce(jsonb_agg(jsonb_build_object('lvl', lvl, 'days', days, 'amount', amount, 'ts', (extract(epoch from coalesce(got_at, ts)) * 1000)::bigint) order by id desc), '[]'::jsonb)
             from (select * from public.streak_rewards where uid = me and got_at is not null order by id desc limit 20) h));
end $$;

revoke all on function public._sk_count(), public._sk_drop(), public._sk_cfg(), public._sk_today(), public._sk_live(int, date) from public, anon, authenticated;
revoke all on function public.streak_of(uuid), public.streak_sync() from public;
grant execute on function public.streak_of(uuid) to anon, authenticated;
grant execute on function public.streak_sync() to authenticated;

-- стрики, которые уже идут: восстановить по журналу открытий (site_events 'open' пишет только сервер), один раз —
-- только тем, у кого стрика ещё нет. Прошлые значки задним числом не оплачиваются (sk_paid = уже полученный уровень).
with d as (
  select distinct uid, (ts at time zone 'Europe/Moscow')::date as day from public.site_events
   where kind = 'open' and uid is not null and ts > now() - interval '150 days'
), g as (
  select uid, day, day - (row_number() over (partition by uid order by day))::int as grp from d
), runs as (
  select uid, min(day) as s, max(day) as e, count(*)::int as n from g group by uid, grp
), cur as (
  select r.uid, r.s, r.e, r.n, (select max(n) from runs b where b.uid = r.uid) as best from runs r where r.e >= public._sk_today() - 1
)
update public.profiles p set sk_days = c.n, sk_last = c.e, sk_best = greatest(p.sk_best, c.best),
  sk_paid = c.n / (public._sk_cfg()->>'step')::int,
  sk_spent = (select coalesce(round(sum(e.amount), 2), 0) from public.site_events e
               where e.uid = p.id and e.kind = 'open'
                 and (e.ts at time zone 'Europe/Moscow')::date >= c.s + ((c.n - 1) / (public._sk_cfg()->>'step')::int) * (public._sk_cfg()->>'step')::int)
from cur c where p.id = c.uid and p.sk_last is null;

-- проверка: должно быть 4 строки true
select 'триггер счёта стрика' as "что", exists (select 1 from pg_trigger where tgname = 'profiles_sk_count')::text as "есть"
union all select 'триггер стрика в ленте LIVE', exists (select 1 from pg_trigger where tgname = 'live_drops_sk')::text
union all select 'настройки site_cfg streak', exists (select 1 from public.site_cfg where k = 'streak')::text
union all select 'игрок НЕ читает награды напрямую (должно быть true)', (not has_table_privilege('authenticated', 'public.streak_rewards', 'SELECT'))::text;
