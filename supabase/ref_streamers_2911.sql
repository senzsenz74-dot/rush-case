-- ============================================================
-- RUSH CASE — рефералка: включить подарки стримеров (владелец 29.11.2026, по скриншоту ref_diag.sql)
-- Выполнять ПОСЛЕ ref_steam_wait.sql (нужны поля ref_meta.w_*). Повторный запуск безопасен.
--   1) p3gasus #100008 и V1ncent_play #100012 выбрали 50 ₽ + кейс NUKE (111111, 149 ₽), но «скольким друзьям» осталось 0 —
--      подарок не работал ни разу. Включаем на весь лимит (100).
--   2) on1x_2k #100053, PRIME | Kriezz #100036, kykar.wr #100040, MARIK #100042, нерукопожатный #100026, georgiilegenda99 #100038:
--      лимиты были 0 (ничего, кроме обычных +10%). Ставим как у p3gasus: до 150 ₽, кейс до 150 ₽, 100 друзей.
--      Что именно дарить — стример выбирает сам («Пригласить друзей» → «Настроить подарок»).
--   3) Dutcheste #100060 пришёл по ссылке p3gasus через 2 минуты после настройки подарка и ничего не получил —
--      подарок p3gasus (50 ₽ + кейс) ждёт его 7 дней и выдаётся при следующем входе (окно «Подарок получен»); у p3gasus −1 подарок.
-- ============================================================

-- 1. «скольким друзьям» = лимит
update public.ref_partners pt set g_n = pt.max_gifts, updated_at = now()
  from public.profiles p where p.id = pt.uid and p.pid in (100008, 100012) and pt.g_n = 0;

-- 2. лимиты как у p3gasus
update public.ref_partners pt set max_bal = 150, max_case = 150, max_gifts = 100, updated_at = now()
  from public.profiles p where p.id = pt.uid and p.pid in (100053, 100036, 100040, 100042, 100026, 100038)
    and pt.max_bal = 0 and pt.max_gifts = 0;

-- 3. подарок Dutcheste
do $$
declare f public.profiles; s public.profiles; pt public.ref_partners; c public.ref_cfg; m public.ref_meta;
begin
  select * into f from public.profiles where pid = 100060;
  select * into s from public.profiles where pid = 100008;
  select * into pt from public.ref_partners where uid = s.id;
  select * into c from public.ref_cfg where id = 1;
  select * into m from public.ref_meta where uid = f.id;
  if f.id is null or pt.uid is null or f.ref_by is distinct from s.id or m.uid is null then return; end if;
  if m.partner or m.w_why is not null or m.g_bal > 0 or m.g_case is not null then return; end if; -- уже получил или ждёт
  update public.ref_meta set partner = true,
      g_pct = greatest(coalesce(g_pct, 0), least(coalesce(pt.g_pct, c.friend_pct), pt.max_pct)),
      w_bal = greatest(0, least(pt.g_bal, pt.max_bal)),
      w_case = case when pt.g_case is not null and public._ref_case_price(pt.g_case) <= pt.max_case then pt.g_case end,
      w_why = 'recheck', w_until = now() + interval '7 days', w_fix = true
    where uid = f.id;
  update public.ref_partners set used = used + 1, updated_at = now() where uid = pt.uid;
end $$;

-- итог: стримеры (n = скольким всего / выдано / лимит) и кто ждёт подарка
select what, who, bal, "case", n, note from (
  select 1 o, pt.updated_at t, 'STREAMER' what, p.name || ' #' || p.pid who, pt.g_bal::text bal, coalesce(pt.g_case, '-') "case",
         pt.g_n || ' / ' || pt.used || ' / ' || pt.max_gifts n, 'max_bal=' || pt.max_bal || ' max_case=' || pt.max_case note
    from public.ref_partners pt join public.profiles p on p.id = pt.uid
  union all
  select 2, m.w_until, 'ЖДЁТ ПОДАРКА', p.name || ' #' || p.pid, m.w_bal::text, coalesce(m.w_case, '-'), m.w_why,
         'до ' || to_char(m.w_until, 'DD.MM HH24:MI')
    from public.ref_meta m join public.profiles p on p.id = m.uid where m.w_why is not null
) x order by o, t desc;
