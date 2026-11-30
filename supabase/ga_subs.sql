-- Розыгрыш стримера «для подписчиков без пополнения» (владелец 30.11).
-- Стример при запуске ставит галочку — тогда игроки, пришедшие по ЕГО реф-ссылке (profiles.ref_by = стример),
-- участвуют кнопкой «Участвовать» на карточке, без пополнения. Остальные — как раньше, пополнением от суммы.
-- Нужен уже запущенный supabase/giveaways.sql. Файл можно запускать повторно.

alter table public.giveaways add column if not exists subs boolean not null default false;

-- кто нажал «Участвовать»
create table if not exists public.ga_joins (
  gid bigint not null references public.giveaways (id) on delete cascade,
  uid uuid not null references public.profiles (id) on delete cascade,
  at timestamptz not null default now(),
  primary key (gid, uid)
);
alter table public.ga_joins enable row level security;
revoke all on public.ga_joins from anon, authenticated;
grant all on public.ga_joins to service_role;

-- участники: пополнения деньгами + подписчики, нажавшие «Участвовать» (им засчитывается условие — dep = сумма «от»)
create or replace function public._ga_deps(g public.giveaways) returns table (uid uuid, dep numeric) language sql stable as $$
  select x.uid, max(x.dep) from (
    select p.uid, sum(p.amount) dep from public.payments p
    where p.status = 'paid' and p.method <> 'skins' and p.paid_at >= g.starts_at and p.paid_at < g.ends_at
      and p.uid is distinct from g.by_uid
    group by p.uid
    union all
    select j.uid, g.min_dep from public.ga_joins j join public.profiles pr on pr.id = j.uid
    where g.subs and j.gid = g.id and pr.ref_by = g.by_uid and j.uid <> g.by_uid
  ) x group by x.uid
$$;

-- подписчик: «Участвовать»
create or replace function public.ga_join(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); g public.giveaways;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into g from public.giveaways where id = p_id and status = 'live' and ends_at > now();
  if g.id is null then raise exception 'ga not found'; end if;
  if g.k <> 'str' or not g.subs or me = g.by_uid
     or not exists (select 1 from public.profiles where id = me and ref_by = g.by_uid) then raise exception 'ga not sub'; end if;
  insert into public.ga_joins (gid, uid) values (g.id, me) on conflict do nothing;
  return jsonb_build_object('ok', true, 'n', public._ga_count(g));
end $$;

-- список на «Бонусах»: + subs (розыгрыш для подписчиков), me.sub (могу участвовать без пополнения), me.in (уже нажал)
create or replace function public.ga_list() returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); v_live jsonb; v_ref uuid;
begin
  if exists (select 1 from public.giveaways where status = 'live' and ends_at <= now())
     or exists (select 1 from public.ga_cfg c where c.active and not exists (select 1 from public.giveaways g where g.k = c.k and g.status = 'live')) then
    perform public.ga_tick();
  end if;
  if me is not null then select ref_by into v_ref from public.profiles where id = me; end if;
  select coalesce(jsonb_agg(x order by o, e), '[]'::jsonb) into v_live from (
    select jsonb_build_object('id', g.id, 'k', g.k, 'item', g.item, 'price', g.price, 'min', g.min_dep, 'subs', g.subs,
        'start', public._ga_ms(g.starts_at), 'end', public._ga_ms(g.ends_at), 'hash', g.hash,
        'by', case when g.by_uid is null then null else public._ga_who(g.by_uid) end,
        'n', public._ga_count(g),
        'me', case when me is null then null else jsonb_build_object('dep', coalesce((select x.dep from public._ga_deps(g) x where x.uid = me), 0), 'own', g.by_uid is not distinct from me,
          'sub', g.subs and v_ref is not null and v_ref = g.by_uid,
          'in', exists (select 1 from public.ga_joins j where j.gid = g.id and j.uid = me)) end,
        'past', public._ga_past(g)) x,
      case g.k when 'hour' then 1 when 'day' then 2 when 'week' then 3 else 4 end o, g.ends_at e
    from public.giveaways g where g.status = 'live') q;
  return jsonb_build_object('now', public._ga_ms(clock_timestamp()), 'live', v_live);
end $$;

-- стример: окно своего розыгрыша — + subs
create or replace function public.ga_str_me() returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); g public.giveaways; v_live jsonb;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if not exists (select 1 from public.ref_partners where uid = me and active) then return jsonb_build_object('partner', false); end if;
  select * into g from public.giveaways where by_uid = me and k = 'str' and status = 'live';
  if g.id is not null then
    v_live := jsonb_build_object('id', g.id, 'item', g.item, 'price', g.price, 'min', g.min_dep, 'subs', g.subs, 'start', public._ga_ms(g.starts_at), 'end', public._ga_ms(g.ends_at), 'n', public._ga_count(g), 'hash', g.hash);
  end if;
  return jsonb_build_object('partner', true, 'now', public._ga_ms(clock_timestamp()), 'live', v_live,
    'lim', jsonb_build_object('price', 50, 'min', 100, 'from', 10, 'to', 10080),
    'past', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'item', h.item, 'price', h.price, 'status', h.status, 'n', h.n, 'end', public._ga_ms(h.ends_at), 'win', public._ga_who(h.winner)) order by h.ends_at desc)
      from (select * from public.giveaways where by_uid = me and k = 'str' and status <> 'live' order by ends_at desc limit 10) h), '[]'::jsonb));
end $$;

-- стример: запуск — + галочка p_subs
drop function if exists public.ga_str_create(text, numeric, int);
create or replace function public.ga_str_create(p_inv text, p_min numeric, p_minutes int, p_subs boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); d jsonb; v_n text; v_p numeric; v_seed text; v_id bigint;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if not exists (select 1 from public.ref_partners where uid = me and active) then raise exception 'ga not partner'; end if;
  if p_minutes is null or p_minutes < 10 or p_minutes > 10080 then raise exception 'ga bad time'; end if;
  p_min := round(coalesce(p_min, 0), 2);
  if p_min < 100 or p_min > 1000000 then raise exception 'ga bad min'; end if;
  d := public._me();
  if exists (select 1 from public.giveaways where by_uid = me and k = 'str' and status = 'live') then raise exception 'ga busy'; end if;
  select e->>'n' into v_n from jsonb_array_elements(d->'inv') e where e->>'id' = p_inv and e->>'st' = 'own' limit 1;
  if v_n is null then raise exception 'ga bad item'; end if;
  select c.p into v_p from public.catalog c where c.n = v_n and c.c <> 'cash';
  if v_p is null or v_p < 50 then raise exception 'ga bad item'; end if;
  d := public._ga_inv_st(d, p_inv, 'own', 'ga');
  perform public._save(d);
  v_seed := public._ga_seed();
  insert into public.giveaways (k, by_uid, item, price, inv_id, min_dep, subs, starts_at, ends_at, seed, hash)
    values ('str', me, v_n, v_p, p_inv, p_min, coalesce(p_subs, false), now(), now() + make_interval(mins => p_minutes), v_seed, public._ga_hash(v_seed))
    returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id, 'data', d);
end $$;

revoke all on function public._ga_deps(public.giveaways) from public, anon, authenticated;
revoke all on function public.ga_list(), public.ga_str_me(), public.ga_join(bigint), public.ga_str_create(text, numeric, int, boolean) from public, anon;
grant execute on function public.ga_list() to anon, authenticated;
grant execute on function public.ga_str_me(), public.ga_join(bigint), public.ga_str_create(text, numeric, int, boolean) to authenticated;
notify pgrst, 'reload schema';
