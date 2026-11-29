-- RUSH CASE — проверка рефералки (29.11.2026): почему друзья стримеров не получают подарок (₽ и кейс).
-- ТОЛЬКО ЧТЕНИЕ, ничего не меняет. Supabase → SQL Editor → вставить → Run.
--   cfg      — общие настройки: проверка Steam (steam), дней аккаунту (bal), часов CS2 (cs2h), проверка IP (note)
--   STREAMER — стример: что дарит (bal, case), «скольким друзьям / уже выдано / максимум» (n), лимиты (note)
--   reg7d    — новые аккаунты за 7 дней: всего / Steam отдал дату / Steam отдал часы CS2 / по ссылке
--   bind / block / case — последние 40 записей журнала рефералки: кто пришёл, по чьей ссылке, что получил
select what, ts, name, inviter, bal, "case", n, steam, cs2h, note from (
  select 1 o, now() t, 'cfg' what, '' ts, '' name, '' inviter, c.steam_days::text bal, '' "case", '' n,
         c.steam_check::text steam, c.cs2_hours::text cs2h,
         'ip_check=' || c.ip_check || ' friend_pct=' || c.friend_pct || ' active=' || c.active note
    from public.ref_cfg c where c.id = 1
  union all
  select 2, rp.updated_at, 'STREAMER', to_char(rp.updated_at, 'DD.MM HH24:MI'), p.name || ' #' || p.pid, '',
         rp.g_bal::text, coalesce(rp.g_case, '-') || ' (' || coalesce(public._ref_case_price(rp.g_case)::text, '-') || ')',
         rp.g_n || ' / ' || rp.used || ' / ' || rp.max_gifts, case when rp.active then 'активен' else 'ВЫКЛ' end, '',
         'max_bal=' || rp.max_bal || ' max_case=' || rp.max_case || ' max_pct=' || rp.max_pct
    from public.ref_partners rp join public.profiles p on p.id = rp.uid
  union all
  select 3, now(), 'reg7d', '', count(*)::text, '', '', '', '', count(steam_since)::text, count(steam_cs2h)::text,
         'по ссылке=' || count(ref_by) || ' steam30d=' || count(*) filter (where steam_since <= now() - interval '30 days')
           || ' cs2_2h=' || count(*) filter (where steam_cs2h >= 2)
    from public.profiles where created_at > now() - interval '7 days'
  union all
  select 4, l.ts, l.kind, to_char(l.ts, 'DD.MM HH24:MI'), coalesce(f.name || ' #' || f.pid, '?'), coalesce(r.name, '?'),
         coalesce(l.info->>'bal', l.amount::text), coalesce(l.info->>'case', '-'),
         case when m.case_used then 'кейс открыт' else '' end,
         coalesce(l.info->>'steam', '-') || ' / ' || coalesce(to_char(f.steam_since, 'DD.MM.YY'), 'нет даты'),
         coalesce(f.steam_cs2h::text, 'нет'),
         coalesce('why=' || (l.info->>'why'), '') || coalesce(' partner=' || (l.info->>'partner'), '') || coalesce(' pct=' || (l.info->>'pct'), '')
    from (select * from public.ref_log where kind in ('bind', 'block', 'case') order by ts desc limit 40) l
    left join public.profiles f on f.id = l.uid
    left join public.profiles r on r.id = l.ref
    left join public.ref_meta m on m.uid = l.uid
) x order by o, t desc;
