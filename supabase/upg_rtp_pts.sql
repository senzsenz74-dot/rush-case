-- =====================================================================
-- RUSH CASE — окупаемость апгрейда по иксам (владелец 29.11.2026): ×2 → 70%, ×5 → 55%, ×10 → 10%.
--   site_cfg 'upg' → {"rtp": 0.76, "pts": [[2, 0.70], [5, 0.55], [10, 0.10]]} — точки «икс → окупаемость», правятся в админке
--   (вкладка «Апгрейд», карточка «Окупаемость апгрейда по иксам»).
--   Ниже первой точки — как у первой, между точками — плавно (по прямой), выше последней — как у последней.
--   Нет точек — старое одно число rtp (upg_rtp_admin.sql). Всегда в пределах 1–98%.
--   Шанс = min(70%, окупаемость(икс) / икс × срез после ×20 × удача) — upgrade() из upg_min17.sql не меняется.
--   Сайт (js/app.js, upgRtp) считает так же.
-- Запуск: Supabase → SQL Editor → вставить весь файл → Run. Сразу ставит точки ×2 70%, ×5 55%, ×10 10%.
-- =====================================================================

create or replace function public._upg_rtp(x numeric) returns numeric language plpgsql stable as $$
declare c jsonb; lo_x numeric; lo_r numeric; hi_x numeric; hi_r numeric; r numeric;
begin
  select v into c from public.site_cfg where k = 'upg';
  if jsonb_typeof(c) = 'object' and jsonb_typeof(c->'pts') = 'array' then
    with p as (
      select (e->>0)::numeric px, least(0.98, greatest(0.01, (e->>1)::numeric)) pr
      from jsonb_array_elements(c->'pts') e
      where jsonb_typeof(e) = 'array' and jsonb_typeof(e->0) = 'number' and jsonb_typeof(e->1) = 'number' and (e->>0)::numeric > 1)
    select (select px from p where px <= x order by px desc limit 1), (select pr from p where px <= x order by px desc limit 1),
           (select px from p where px >= x order by px limit 1),      (select pr from p where px >= x order by px limit 1)
      into lo_x, lo_r, hi_x, hi_r;
    if lo_x is not null and hi_x is not null then
      r := case when hi_x = lo_x then lo_r else lo_r + (hi_r - lo_r) * (x - lo_x) / (hi_x - lo_x) end;
    else
      r := coalesce(lo_r, hi_r);   -- ниже первой точки / выше последней
    end if;
  end if;
  if r is null then   -- точек нет: одно число, как раньше
    r := case when jsonb_typeof(c) = 'object' and jsonb_typeof(c->'rtp') = 'number' then (c->>'rtp')::numeric else 0.8 end;
  end if;
  return least(0.98, greatest(0.01, r));
end $$;

-- точки владельца: ×2 → 70%, ×5 → 55%, ×10 → 10% (одно число rtp остаётся как запасное)
insert into public.site_cfg (k, v, updated_at) values ('upg', '{"rtp": 0.8, "pts": [[2, 0.70], [5, 0.55], [10, 0.10]]}'::jsonb, now())
  on conflict (k) do update set v = (case when jsonb_typeof(public.site_cfg.v) = 'object' then public.site_cfg.v else '{}'::jsonb end)
    || '{"pts": [[2, 0.70], [5, 0.55], [10, 0.10]]}'::jsonb, updated_at = now();

select 'апгрейд: окупаемость ×1,7 — ' || round(public._upg_rtp(1.7) * 100) || '%, ×2 — ' || round(public._upg_rtp(2) * 100)
  || '%, ×3 — ' || round(public._upg_rtp(3) * 100) || '%, ×5 — ' || round(public._upg_rtp(5) * 100)
  || '%, ×7 — ' || round(public._upg_rtp(7) * 100) || '%, ×10 — ' || round(public._upg_rtp(10) * 100)
  || '%, ×20 — ' || round(public._upg_rtp(20) * 100) || '%' as result;
