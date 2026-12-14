-- Фиксированные шансы «ОСОБО КРУПНОГО» для всех игроков.
-- Остальные части боевой open_case сохраняются, включая гарант других кейсов,
-- бесплатные открытия, начисления и статистику.
do $migration$
declare
  definition text := pg_get_functiondef('public.open_case(text,integer)'::regprocedure);
  old_luck constant text := 'luck := luck * coalesce(cl, 1);';
  fixed_luck constant text := $patch$luck := case
    when p_case in ('osobo-krupny', 'osobo-krupny-white') then 1
    else luck * coalesce(cl, 1)
  end; -- special_case_fixed_luck$patch$;
begin
  if strpos(definition, fixed_luck) = 0 then
    if length(definition) - length(replace(definition, old_luck, '')) <> length(old_luck) then
      raise exception 'open_case: expected one luck assignment';
    end if;
    execute replace(definition, old_luck, fixed_luck);
  end if;

  if (
    select count(*)
    from public.cases_srv c
    where c.id in ('osobo-krupny', 'osobo-krupny-white') and c.price = 100000 and c.maxn = 1 and not c.rc
      and (
        select count(*) = 40 and count(distinct e->>'n') = 40
          and min(p.p) >= 70000 and min((e->>'ch')::numeric) > 0
          and abs(sum((e->>'ch')::numeric) - 1) < 0.00000001
          and abs(sum((e->>'ch')::numeric) filter (where p.p > c.price) - 0.2) < 0.00000001
          and abs(sum(p.p * (e->>'ch')::numeric) - 90000) < 0.01
        from jsonb_array_elements(c.items) e
        join public.catalog p on p.n = e->>'n'
      )
  ) <> 2 then
    raise exception 'Special cases: server odds, price or catalog do not match the approved values';
  end if;

  insert into public.site_cfg(k, v) values ('special_cases_ready', 'true'::jsonb)
  on conflict (k) do update set v = excluded.v, updated_at = now();
end;
$migration$;

select strpos(pg_get_functiondef('public.open_case(text,integer)'::regprocedure), 'end; -- special_case_fixed_luck') > 0
  as fixed_luck_for_special_cases;
