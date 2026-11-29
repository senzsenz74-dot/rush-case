-- =====================================================================
-- RUSH CASE — апгрейд (владелец 29.11.2026): минимум ×1,7 убран — цель снова от ×1,05 ставки, как раньше.
--   Нужно для кнопок выбора по шансу 70% / 50% / 10% (70% — это примерно ×1,14 при окупаемости 80%).
--   Потолок шанса 70% остаётся. Стандартные кнопки — x2, x3, x5, x10 (x2,5 и x7 убраны); свои множители игрока —
--   от 1 до 6 чисел (было ровно 6), каждое от ×1,7 до ×20.
--   Остальное — как в upg_min17.sql. Сайт: js/app.js (UPG_MIN_X = 1.05, UPG_CH).
-- Запуск: Supabase → SQL Editor → вставить весь файл → Run. Повторный запуск безопасен.
-- =====================================================================

create or replace function public.upgrade(p_ids text[], p_bal numeric, p_target text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d jsonb := public._me(); m jsonb; v numeric; tp numeric := public._price(p_target); x numeric; ch numeric; win boolean;
begin
  p_bal := round(coalesce(p_bal, 0));
  if p_bal < 0 or p_bal > coalesce((d->>'balance')::numeric, 0) then raise exception 'bad balance'; end if;
  if tp is null or (select c from public.catalog where n = p_target) = 'cash' then raise exception 'bad target'; end if;
  m := public._mark(d->'inv', coalesce(p_ids, '{}'), 'upg');
  if (m->>'n')::int <> coalesce(array_length(p_ids, 1), 0) then raise exception 'items unavailable'; end if;
  v := (m->>'sum')::numeric + p_bal;
  if v <= 0 then raise exception 'empty stake'; end if;
  if tp <= v * 1.05 then raise exception 'target too cheap'; end if;   -- цель дороже ставки хотя бы на 5% (как до 29.11)
  x := tp / v;
  ch := least(0.70, public._upg_rtp(x) / x * (case when x > 20 then power(20 / x, 3) else 1 end) * public._luck());   -- максимум 70%
  win := random() < ch;
  d := public._bal(jsonb_set(d, '{inv}', m->'inv'), -p_bal);
  d := public._stat(d, 'upg', 1);
  if win then
    d := public._stat(public._give(d, p_target, 'upgrade'), 'upgWin', 1);
    perform public._live(p_target, 'upg', null, x);
  else
    d := public._rc(d, v * 0.005, 'Утешительный бонус: апгрейд');
  end if;
  perform public._ev('upg', v, case when win then tp else 0 end, x, p_target);
  perform public._save(d);
  return jsonb_build_object('win', win, 'chance', ch, 'id', case when win then d->'inv'->0->>'id' end, 'data', d);
end $$;

-- свои множители: от 1 до 6 значений (стандартных теперь 4: x2, x3, x5, x10), каждое от 1.7 до 20; пустой массив — вернуть стандартные
create or replace function public.save_umults(p_m numeric[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d jsonb := public._me(); v numeric; res numeric[] := '{}';
begin
  if coalesce(array_length(p_m, 1), 0) = 0 then d := d - 'umults'; perform public._save(d); return jsonb_build_object('data', d); end if;
  if array_length(p_m, 1) > 6 then raise exception 'bad mults'; end if;
  foreach v in array p_m loop
    if v is null or v < 1.7 or v > 20 then raise exception 'bad mults'; end if;
    res := res || round(v, 1);
  end loop;
  d := jsonb_set(d, '{umults}', to_jsonb(res));
  perform public._save(d);
  return jsonb_build_object('data', d);
end $$;
revoke execute on function public.save_umults(numeric[]) from public, anon;
grant execute on function public.save_umults(numeric[]) to authenticated;

select 'апгрейд: цель от ×1,05, максимум 70%; шанс на ×1,14 — ' || round(least(0.70, public._upg_rtp(1.143) / 1.143) * 100, 1)
  || '%, на ×1,6 — ' || round(public._upg_rtp(1.6) / 1.6 * 100, 1) || '%, на ×8 — ' || round(public._upg_rtp(8) / 8 * 100, 1) || '%' as result;
