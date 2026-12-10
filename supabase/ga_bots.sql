-- После giveaways.sql, ga_subs.sql, bot_nicks.sql и staff_perms.sql. Применяется одной транзакцией.
-- У старых розыгрышей bots = 0. Боты — номера билетов, без профилей, пополнений и инвентаря.
begin;
alter table public.giveaways
  add column if not exists bots integer not null default 0 check (bots = 0 or (k in ('hour','day','week') and bots between 4 and 30)),
  add column if not exists bot_names text[] not null default '{}' check (cardinality(bot_names) = bots),
  add column if not exists win_bot integer check (win_bot is null or (win_bot between 1 and bots and winner is null and status = 'done')),
  add column if not exists carried_from bigint references public.giveaways(id);

-- Равномерный индекс. Отбрасываем неполный хвост диапазона из 2^48 значений.
create or replace function public._ga_index(p_key text, p_size int) returns integer
language plpgsql immutable strict set search_path = public as $$
declare v bigint; attempt int := 0;
begin
  if p_size < 1 then raise exception 'empty draw'; end if;
  loop
    v := ('x' || left(public._ga_hash(p_key || case when attempt = 0 then '' else ':' || attempt::text end),12))::bit(48)::bigint;
    if v < 281474976710656 - mod(281474976710656::bigint,p_size::bigint) then return mod(v,p_size)::int; end if;
    attempt := attempt + 1;
  end loop;
end
$$;
revoke all on function public._ga_index(text,int) from public, anon, authenticated;

create or replace function public._ga_draw(p_id bigint) returns text
language plpgsql security definer set search_path = public as $$
declare g public.giveaways; v_n int; v_pids text; v_h text; v_idx int; v_win uuid; d jsonb; sd jsonb;
begin
  select * into g from public.giveaways where id = p_id and status = 'live' for update;
  if g.id is null or g.ends_at > now() then return 'skip'; end if;
  delete from public.ga_entries where gid = g.id;
  insert into public.ga_entries (gid, uid, pid, dep)
    select g.id, x.uid, pr.pid, x.dep from public._ga_deps(g) x join public.profiles pr on pr.id = x.uid where x.dep >= g.min_dep;
  select count(*)::int, string_agg(e.pid::text, ',' order by e.pid) into v_n, v_pids from public.ga_entries e where e.gid = g.id;
  if g.bots > 0 then
    -- Сначала ID игроков по возрастанию, затем B1..BN в порядке номера.
    v_pids := concat_ws(',',v_pids,(select string_agg('B' || i::text || '=' || g.bot_names[i], ',' order by i) from generate_series(1,g.bots) i));
    v_idx := public._ga_index(g.seed || ':' || v_pids, v_n + g.bots);
    if v_idx >= v_n then
      update public.giveaways set status='done', n=v_n+g.bots, win_idx=v_idx, win_bot=v_idx-v_n+1, drawn_at=now() where id=g.id;
      return 'bot';
    end if;
    v_n := v_n + g.bots;
  elsif v_n = 0 then
    perform public._ga_return(g);
    update public.giveaways set status = 'empty', n = 0, drawn_at = now() where id = g.id;
    return 'empty';
  else
    v_h := public._ga_hash(g.seed || ':' || v_pids);
    v_idx := (('x' || substr(v_h, 1, 12))::bit(48)::bigint % v_n)::int;
  end if;
  select e.uid into v_win from public.ga_entries e where e.gid = g.id order by e.pid offset v_idx limit 1;
  if g.k = 'str' then -- приз стримера: забираем замороженный скин из его инвентаря
    select public._norm(data) into sd from public.profiles where id = g.by_uid for update;
    if sd is null or not public._ga_has(sd, g.inv_id, 'ga') then
      update public.giveaways set status = 'cancelled', n = v_n, drawn_at = now() where id = g.id;
      return 'no item';
    end if;
    update public.profiles set data = public._ga_inv_st(sd, g.inv_id, 'ga', 'gave'), updated_at = now() where id = g.by_uid;
  end if;
  select public._norm(data) into d from public.profiles where id = v_win for update;
  d := public._give(d, g.item, 'giveaway');
  update public.profiles set data = d, updated_at = now() where id = v_win;
  update public.giveaways set status = 'done', n = v_n, winner = v_win, win_idx = v_idx, drawn_at = now() where id = g.id;
  return 'done';
end
$$;
create or replace function public.ga_tick() returns int
language plpgsql security definer set search_path = public as $$
declare r record; c public.ga_cfg; v_n text; v_p numeric; prev public.giveaways; source_id bigint; cnt int; names text[]; v_s timestamptz; v_seed text; v_k int := 0;
begin
  if not pg_try_advisory_xact_lock(7712017) then return 0; end if; -- уже идёт в другом месте
  for r in select id from public.giveaways where status = 'live' and ends_at <= now() order by ends_at limit 50 loop
    begin
      perform public._ga_draw(r.id); v_k := v_k + 1;
    exception when others then raise warning 'giveaway % draw failed: %', r.id, sqlerrm;
    end;
  end loop;
  for c in select * from public.ga_cfg where active order by k loop
    if not exists (select 1 from public.giveaways g where g.k = c.k and g.status = 'live') then
      -- Отмена или пауза не теряет уже перенесённый скин. Победа игрока завершает цепочку.
      select * into prev from public.giveaways where k=c.k and status in ('done','empty') order by id desc limit 1;
      source_id := null;
      if prev.win_bot is not null then
        source_id := prev.id; v_n := prev.item; v_p := prev.price;
      else
        select x.n, x.p into v_n, v_p from public._ga_pick(c.p_min, c.p_max) x;
      end if;
      if v_n is not null then
        v_s := public._ga_start(c.k); v_seed := public._ga_seed();
        cnt := 4 + public._ga_index(v_seed || ':bots',27);
        select array_agg(n order by h) into names from (
          select n, public._ga_hash(v_seed || ':nick:' || n) h from (select distinct unnest(public._bot_nicks()) n) pool
          order by h limit cnt
        ) roster;
        insert into public.giveaways (k, item, price, min_dep, starts_at, ends_at, seed, hash, bots, bot_names, carried_from)
          values (c.k, v_n, v_p, c.min_dep, v_s, v_s + public._ga_len(c.k), v_seed, public._ga_hash(v_seed || ':roster:' || array_to_string(names,',')), cnt, names, source_id);
      end if;
    end if;
  end loop;
  return v_k;
end
$$;
create or replace function public._ga_past(g public.giveaways, p_lim int default 5) returns jsonb
language sql stable as $$
  select coalesce(jsonb_agg(x order by t desc), '[]'::jsonb) from (
    select jsonb_build_object('id', h.id, 'item', h.item, 'price', h.price, 'end', public._ga_ms(h.ends_at), 'n', h.n, 'bots', h.bots, 'win_bot', h.win_bot, 'bot_name', h.bot_names[h.win_bot], 'win', public._ga_who(h.winner)) x, h.ends_at t
    from public.giveaways h
    where h.status = 'done' and h.k = g.k and (g.k <> 'str' or h.by_uid = g.by_uid)
    order by h.ends_at desc limit p_lim) q
$$;
create or replace function public.ga_verify(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare g public.giveaways;
begin
  select * into g from public.giveaways where id = p_id;
  if g.id is null then raise exception 'ga not found'; end if;
  return jsonb_build_object('id', g.id, 'k', g.k, 'item', g.item, 'price', g.price, 'status', g.status, 'hash', g.hash,
    'seed', case when g.status = 'live' then null else g.seed end,
    'n', g.n, 'bots', g.bots, 'bot_names', g.bot_names, 'win_bot', g.win_bot, 'carried_from', g.carried_from, 'idx', g.win_idx, 'win', public._ga_who(g.winner), 'end', public._ga_ms(g.ends_at),
    'pids', coalesce((select jsonb_agg(e.pid order by e.pid) from public.ga_entries e where e.gid = g.id), '[]'::jsonb));
end
$$;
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
        'n', public._ga_count(g) + g.bots, 'bots', g.bots, 'carried_from', g.carried_from,
        'me', case when me is null then null else jsonb_build_object('dep', coalesce((select x.dep from public._ga_deps(g) x where x.uid = me), 0), 'own', g.by_uid is not distinct from me,
          'sub', g.subs and v_ref is not null and v_ref = g.by_uid,
          'in', exists (select 1 from public.ga_joins j where j.gid = g.id and j.uid = me)) end,
        'past', public._ga_past(g)) x,
      case g.k when 'hour' then 1 when 'day' then 2 when 'week' then 3 else 4 end o, g.ends_at e
    from public.giveaways g where g.status = 'live') q;
  return jsonb_build_object('now', public._ga_ms(clock_timestamp()), 'live', v_live);
end
$$;
create or replace function public.admin_ga() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_any_perm(array['ga']) then raise exception 'forbidden'; end if;
  return jsonb_build_object(
    'cfg', (select coalesce(jsonb_agg(to_jsonb(c) order by case c.k when 'hour' then 1 when 'day' then 2 else 3 end), '[]'::jsonb) from public.ga_cfg c),
    'live', (select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'k', g.k, 'item', g.item, 'price', g.price, 'min', g.min_dep,
        'start', public._ga_ms(g.starts_at), 'end', public._ga_ms(g.ends_at), 'n', public._ga_count(g) + g.bots, 'bots', g.bots, 'carried_from', g.carried_from,
        'by', case when g.by_uid is null then null else public._ga_who(g.by_uid) end) order by case g.k when 'hour' then 1 when 'day' then 2 when 'week' then 3 else 4 end, g.ends_at), '[]'::jsonb)
      from public.giveaways g where g.status = 'live'),
    'past', (select coalesce(jsonb_agg(jsonb_build_object('id', h.id, 'k', h.k, 'item', h.item, 'price', h.price, 'min', h.min_dep, 'status', h.status, 'n', h.n, 'bots', h.bots, 'win_bot', h.win_bot, 'bot_name', h.bot_names[h.win_bot],
        'end', public._ga_ms(h.ends_at), 'win', public._ga_who(h.winner), 'by', case when h.by_uid is null then null else public._ga_who(h.by_uid) end) order by h.ends_at desc), '[]'::jsonb)
      from (select * from public.giveaways where status <> 'live' order by ends_at desc limit 60) h),
    'tot', (select jsonb_build_object('n', count(*), 'sum', coalesce(sum(price), 0), 'sum_site', coalesce(sum(price) filter (where k <> 'str'), 0))
      from public.giveaways where status = 'done' and win_bot is null and ends_at > now() - interval '30 days'),
    'streamers', (select coalesce(jsonb_agg(public._ga_who(r.uid) order by r.created_at), '[]'::jsonb) from public.ref_partners r where r.active));
end
$$;

commit;
