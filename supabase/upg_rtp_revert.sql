-- =====================================================================
-- RUSH CASE — апгрейд: ОТКАТ «окупаемости по иксам» (владелец 29.11.2026: «верни как было»).
--   Снова одно число окупаемости из site_cfg 'upg'.rtp (админка → «Апгрейд», 30–98%), как в upg_rtp_admin.sql.
--   Точки pts из настройки удаляются. Потолок шанса 70% и минимум ×1,7 (upg_min17.sql) остаются.
-- Запуск: Supabase → SQL Editor → вставить весь файл → Run. Повторный запуск безопасен.
-- =====================================================================

create or replace function public._upg_rtp(x numeric) returns numeric language sql stable as $$
  select least(0.98, greatest(0.3, coalesce(
    (select (v->>'rtp')::numeric from public.site_cfg where k = 'upg' and jsonb_typeof(v->'rtp') = 'number'), 0.8)))
$$;

update public.site_cfg set v = v - 'pts', updated_at = now() where k = 'upg' and jsonb_typeof(v) = 'object';

select 'апгрейд: как было — окупаемость ' || round(public._upg_rtp(2) * 100) || '% на всех иксах, шанс на ×2 — '
  || round(least(0.70, public._upg_rtp(2) / 2) * 100, 1) || '%, на ×5 — ' || round(public._upg_rtp(5) / 5 * 100, 1) || '%' as result;
