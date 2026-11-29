-- ============================================================
-- RUSH CASE — подарок стримера не сгорает из-за проверки Steam (владелец 29.11.2026, срочно)
--   Было: зритель пришёл по ссылке стримера, но его Steam не прошёл проверку (закрыт профиль, скрыта библиотека игр
--     или время в CS2, меньше 2 ч в CS2) — ₽ и кейс молча обнулялись, а подарок у стримера всё равно списывался.
--   Стало: ₽ и кейс ЖДУТ 7 дней (ref_meta.w_*), подарок у стримера не списывается. Зритель видит причину и кнопку
--     «Проверить снова» (повторный вход через Steam — steam-auth обновит данные). При входе ref_hello перепроверяет
--     и выдаёт подарок (₽ на баланс, кейс — «Открыть бесплатно»), тогда же списывает подарок у стримера.
--   Аккаунт Steam моложе ref_cfg.steam_days — подарка нет (ждать бесполезно), подарок у стримера тоже не списывается.
--   Кто уже пришёл по ссылке стримера и ничего не получил из-за Steam — подарок тоже ждёт (по нынешнему выбору стримера),
--     их подарки возвращены стримеру (раздел 4, один раз).
-- Выполнять ПОСЛЕ referral2.sql. Повторный запуск безопасен.
-- ============================================================

-- ---------- 1. подарок, который ждёт проверки Steam ----------
alter table public.ref_meta add column if not exists w_bal numeric not null default 0;   -- ₽
alter table public.ref_meta add column if not exists w_case text;                        -- кейс
alter table public.ref_meta add column if not exists w_why text;                         -- причина: closed / nogame / hours
alter table public.ref_meta add column if not exists w_until timestamptz;                -- ждёт до

-- почему аккаунт не прошёл проверку Steam (null — прошёл): closed — профиль закрыт, young — аккаунт моложе steam_days,
-- nogame — CS2 не видно (скрыта библиотека или нет игры), hours — меньше cs2_hours часов (или время в игре скрыто)
create or replace function public._ref_steam_why(p_uid uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare p public.profiles; c public.ref_cfg;
begin
  select * into c from public.ref_cfg where id = 1;
  if c.id is null or not c.steam_check then return null; end if;
  select * into p from public.profiles where id = p_uid;
  if p.id is null then return 'closed'; end if;
  if c.steam_days > 0 and p.steam_since is null then return 'closed'; end if;
  if c.steam_days > 0 and p.steam_since > now() - make_interval(days => c.steam_days) then return 'young'; end if;
  if p.steam_cs2h is null then return 'nogame'; end if;
  if p.steam_cs2h < c.cs2_hours then return 'hours'; end if;
  return null;
end $$;

-- ---------- 2. привязка друга (как в referral2.sql, но ₽ и кейс при неудачной проверке Steam — ждут) ----------
create or replace function public._ref_bind(p_ref text, p_sid text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me public.profiles; r public.profiles; c public.ref_cfg; pt public.ref_partners; d jsonb;
  k text := lower(trim(coalesce(p_ref, ''))); sid text := nullif(left(trim(coalesce(p_sid, '')), 64), ''); ip text := public._ref_ip();
  g_pct numeric; g_bal numeric := 0; g_case text; cp numeric; ok_steam boolean; is_pt boolean := false; why text;
  w_bal numeric := 0; w_case text; w_why text; s_why text;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  select * into c from public.ref_cfg where id = 1;
  if not coalesce(c.active, true) then return jsonb_build_object('ok', false, 'why', 'off'); end if;
  select * into me from public.profiles where id = auth.uid() for update;
  if me.ref_by is not null then return jsonb_build_object('ok', false, 'why', 'already'); end if;
  if me.created_at < now() - interval '1 day' then return jsonb_build_object('ok', false, 'why', 'old'); end if;
  if k ~ '^\d{1,12}$' then select * into r from public.profiles where pid::text = k;
  elsif k ~ '^[a-z0-9_]{3,16}$' then select p.* into r from public.ref_users u join public.profiles p on p.id = u.uid where u.code = k;
  end if;
  if r.id is null then return jsonb_build_object('ok', false, 'why', 'not found'); end if;
  if r.id = me.id or r.ref_by = me.id then return jsonb_build_object('ok', false, 'why', 'self'); end if;
  -- одно устройство / IP с пригласившим, или устройство другого его друга — не привязываем
  if coalesce(c.ip_check, true) then
    why := case
      when sid is not null and exists (select 1 from public.ref_seen s where s.uid = r.id and s.k = 's' and s.v = sid) then 'sid'
      when ip is not null and exists (select 1 from public.ref_seen s where s.uid = r.id and s.k = 'i' and s.v = ip and s.ts > now() - interval '30 days') then 'ip'
      when sid is not null and exists (select 1 from public.ref_seen s join public.profiles f on f.id = s.uid
                                       where s.k = 's' and s.v = sid and s.uid <> me.id and f.ref_by = r.id) then 'friend' end;
    if why is not null then
      insert into public.ref_log (kind, uid, ref, info) values ('block', me.id, r.id, jsonb_build_object('why', why));
      return jsonb_build_object('ok', false, 'why', 'device');
    end if;
  end if;
  -- подарок: стример с неистраченными подарками — его выбор (в пределах лимитов), иначе обычный % к первому пополнению
  g_pct := c.friend_pct;
  select * into pt from public.ref_partners where uid = r.id and active and used < least(g_n, max_gifts) for update;
  if pt.uid is not null then
    is_pt := true;
    g_pct := greatest(c.friend_pct, least(coalesce(pt.g_pct, c.friend_pct), pt.max_pct));
    g_bal := greatest(0, least(coalesce(pt.g_bal, 0), pt.max_bal));
    if pt.g_case is not null then cp := public._ref_case_price(pt.g_case); if cp is not null and cp <= pt.max_case then g_case := pt.g_case; end if; end if;
    if g_bal > 0 or g_case is not null then
      s_why := public._ref_steam_why(me.id);
      ok_steam := s_why is null;
      if not ok_steam then
        if s_why <> 'young' then w_bal := g_bal; w_case := g_case; w_why := s_why; end if; -- закрыт профиль / нет CS2 / мало часов — ждём
        g_bal := 0; g_case := null;
      end if;
    end if;
    -- подарок у стримера списываем, если друг его получил или подарок ждёт (резерв на 7 дней; не дождался — вернётся стримеру)
    if ok_steam is distinct from false or w_why is not null then update public.ref_partners set used = used + 1, updated_at = now() where uid = pt.uid; end if;
  end if;
  d := public._norm(me.data);
  if g_bal > 0 then d := public._bal(public._stat(d, 'refGift', g_bal), g_bal); end if;
  update public.profiles set ref_by = r.id, ref_at = now(), data = d, updated_at = now() where id = me.id;
  insert into public.ref_meta (uid, ref, ip, sid, g_pct, g_bal, g_case, steam_ok, partner, w_bal, w_case, w_why, w_until)
    values (me.id, r.id, ip, sid, g_pct, g_bal, g_case, ok_steam, is_pt, w_bal, w_case, w_why, case when w_why is not null then now() + interval '7 days' end)
    on conflict (uid) do update set ref = excluded.ref, ip = excluded.ip, sid = excluded.sid, g_pct = excluded.g_pct, g_bal = excluded.g_bal,
      g_case = excluded.g_case, case_used = false, steam_ok = excluded.steam_ok, partner = excluded.partner, created_at = now(),
      w_bal = excluded.w_bal, w_case = excluded.w_case, w_why = excluded.w_why, w_until = excluded.w_until;
  insert into public.ref_log (kind, uid, ref, amount, info)
    values ('bind', me.id, r.id, g_bal, jsonb_build_object('pct', g_pct, 'bal', g_bal, 'case', g_case, 'steam', ok_steam, 'partner', is_pt, 'code', k)
      || case when s_why is not null then jsonb_build_object('steam_why', s_why, 'w_bal', w_bal, 'w_case', w_case) else '{}'::jsonb end);
  return jsonb_build_object('ok', true, 'name', r.name, 'pct', g_pct, 'bal', g_bal, 'case', g_case,
    'steam', ok_steam, 'steam_why', s_why, 'data', case when g_bal > 0 then d end,
    'wait', case when w_why is not null then jsonb_build_object('bal', w_bal, 'case', w_case, 'why', w_why) end,
    'steam_days', c.steam_days, 'cs2_hours', c.cs2_hours);
end $$;

-- ---------- 3. подарок ждёт: при входе перепроверить Steam и выдать ----------
-- null — ничего не ждёт; {wait, why, bal, case} — всё ещё ждёт; {ok, bal, case, data, name} — выдан сейчас
create or replace function public._ref_late(p_uid uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare m public.ref_meta; c public.ref_cfg; why text; d jsonb; nm text;
begin
  select * into m from public.ref_meta where uid = p_uid for update;
  if m.uid is null or m.w_why is null then return null; end if;
  select * into c from public.ref_cfg where id = 1;
  if m.w_until is not null and m.w_until < now() or not coalesce(c.active, true)
     or not exists (select 1 from public.ref_partners where uid = m.ref and active) then
    update public.ref_meta set w_bal = 0, w_case = null, w_why = null, w_until = null where uid = p_uid; -- срок вышел / стример больше не партнёр
    update public.ref_partners set used = greatest(0, used - 1), updated_at = now() where uid = m.ref;  -- резерв возвращается стримеру
    insert into public.ref_log (kind, uid, ref, info) values ('gift', p_uid, m.ref, jsonb_build_object('expired', true, 'bal', m.w_bal, 'case', m.w_case));
    return null;
  end if;
  why := public._ref_steam_why(p_uid);
  if why is not null then
    if why is distinct from m.w_why then update public.ref_meta set w_why = why where uid = p_uid; end if;
    return jsonb_build_object('wait', true, 'why', why, 'bal', m.w_bal, 'case', m.w_case, 'until', m.w_until,
      'steam_days', c.steam_days, 'cs2_hours', c.cs2_hours);
  end if;
  -- проверка пройдена: выдаём (подарок у стримера уже списан при привязке — резерв)
  if m.w_bal > 0 then
    select public._norm(data) into d from public.profiles where id = p_uid for update;
    d := public._bal(public._stat(d, 'refGift', m.w_bal), m.w_bal);
    update public.profiles set data = d, updated_at = now() where id = p_uid;
  end if;
  update public.ref_meta set g_bal = g_bal + m.w_bal, g_case = coalesce(m.w_case, g_case),
      case_used = case when m.w_case is not null then false else case_used end, steam_ok = true,
      w_bal = 0, w_case = null, w_why = null, w_until = null
    where uid = p_uid;
  insert into public.ref_log (kind, uid, ref, amount, info)
    values ('gift', p_uid, m.ref, m.w_bal, jsonb_build_object('bal', m.w_bal, 'case', m.w_case, 'steam', true, 'partner', true));
  select name into nm from public.profiles where id = m.ref;
  return jsonb_build_object('ok', true, 'name', nm, 'bal', m.w_bal, 'case', m.w_case, 'data', d);
end $$;

-- вызывает сайт при каждом входе (как в referral2.sql) + перепроверка подарка, который ждёт Steam (late)
create or replace function public.ref_hello(p_sid text default null, p_ref text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ip text := public._ref_ip(); sid text := nullif(left(trim(coalesce(p_sid, '')), 64), ''); res jsonb := '{}'::jsonb; m public.ref_meta; late jsonb;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if ip is not null then insert into public.ref_seen (uid, k, v) values (auth.uid(), 'i', ip) on conflict (uid, k, v) do update set ts = now(); end if;
  if sid is not null then insert into public.ref_seen (uid, k, v) values (auth.uid(), 's', sid) on conflict (uid, k, v) do update set ts = now(); end if;
  delete from public.ref_seen where uid = auth.uid() and k = 'i' and ts < now() - interval '90 days';
  if nullif(trim(coalesce(p_ref, '')), '') is not null then res := jsonb_build_object('bind', public._ref_bind(p_ref, sid)); end if;
  late := public._ref_late(auth.uid());
  select * into m from public.ref_meta where uid = auth.uid();
  return res || jsonb_build_object('gift_case', case when m.g_case is not null and not m.case_used then m.g_case end, 'late', late);
end $$;

-- ---------- 4. один раз: кто уже пришёл по ссылке стримера и ничего не получил из-за Steam ----------
-- подарок ждёт 7 дней (по нынешнему выбору стримера, в пределах лимитов; подарок у стримера остаётся списанным — это резерв).
-- Аккаунт Steam моложе нормы или стример сейчас ничего не дарит ₽/кейсом — подарок возвращается стримеру.
alter table public.ref_meta add column if not exists w_fix boolean not null default false; -- уже обработан этим разделом
do $$
declare x record; why text;
begin
  for x in
    select m.uid, m.ref, greatest(0, least(coalesce(pt.g_bal, 0), pt.max_bal)) bal,
      case when pt.g_case is not null and public._ref_case_price(pt.g_case) <= pt.max_case then pt.g_case end gcase
    from public.ref_meta m join public.ref_partners pt on pt.uid = m.ref
    where m.partner and m.steam_ok = false and m.g_bal = 0 and m.g_case is null and m.w_why is null and not m.w_fix
  loop
    why := public._ref_steam_why(x.uid);
    if coalesce(why, '') <> 'young' and (x.bal > 0 or x.gcase is not null) then
      update public.ref_meta set w_bal = x.bal, w_case = x.gcase, w_why = coalesce(why, 'recheck'), w_until = now() + interval '7 days', w_fix = true
        where uid = x.uid;
    else
      update public.ref_meta set w_fix = true where uid = x.uid;
      update public.ref_partners set used = greatest(0, used - 1), updated_at = now() where uid = x.ref;
    end if;
  end loop;
end $$;

-- ---------- 5. права ----------
revoke all on function public._ref_steam_why(uuid), public._ref_late(uuid), public._ref_bind(text, text) from public, anon, authenticated;
revoke all on function public.ref_hello(text, text) from public, anon;
grant execute on function public.ref_hello(text, text) to authenticated;

select 'Подарок стримера ждёт проверки Steam: готово (ждут подарка: ' ||
  (select count(*) from public.ref_meta where w_why is not null) || ')' as result;
