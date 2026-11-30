-- История розыгрышей стримера (владелец 30.11): вкладка «История» в окне «Розыгрыш для зрителей».
-- Итог за всё время + по каждому прошедшему розыгрышу: приз, даты, итог, победитель,
-- участники (из них подписчиков без пополнения) и сколько участники пополнили деньгами за время розыгрыша.
-- Нужны уже запущенные supabase/giveaways.sql и supabase/ga_subs.sql. Файл можно запускать повторно.

-- пополнения участников розыгрыша деньгами за его время (подписчикам «dep» засчитан условно — здесь только настоящие деньги)
create or replace function public._ga_money(g public.giveaways) returns numeric language sql stable as $$
  select coalesce(sum(p.amount), 0) from public.payments p
  join public.ga_entries e on e.gid = g.id and e.uid = p.uid
  where p.status = 'paid' and p.method <> 'skins' and p.paid_at >= g.starts_at and p.paid_at < g.ends_at
$$;

create or replace function public.ga_str_hist(p_off int default 0) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); v_off int := greatest(coalesce(p_off, 0), 0);
begin
  if me is null then raise exception 'not authenticated'; end if;
  if not exists (select 1 from public.ref_partners where uid = me) then raise exception 'ga not partner'; end if;
  return jsonb_build_object(
    'tot', (select jsonb_build_object(
        'cnt', count(*),
        'done', count(*) filter (where g.status = 'done'),
        'prize', coalesce(sum(g.price) filter (where g.status = 'done'), 0),
        'players', coalesce(sum(g.n), 0),
        'money', coalesce(sum(public._ga_money(g)), 0))
      from public.giveaways g where g.by_uid = me and g.k = 'str' and g.status <> 'live'),
    'list', coalesce((select jsonb_agg(q.x order by q.e desc) from (select jsonb_build_object('id', h.id, 'item', h.item, 'price', h.price, 'status', h.status, 'subs', h.subs, 'min', h.min_dep,
        'start', public._ga_ms(h.starts_at), 'end', public._ga_ms(h.ends_at), 'n', coalesce(h.n, 0),
        'nsub', (select count(*) from public.ga_entries e join public.ga_joins j on j.gid = e.gid and j.uid = e.uid where e.gid = h.id),
        'money', public._ga_money(h), 'win', public._ga_who(h.winner)) x, h.ends_at e
      from public.giveaways h where h.by_uid = me and h.k = 'str' and h.status <> 'live' order by h.ends_at desc offset v_off limit 20) q), '[]'::jsonb),
    'more', (select count(*) > v_off + 20 from public.giveaways where by_uid = me and k = 'str' and status <> 'live'));
end $$;

revoke all on function public._ga_money(public.giveaways) from public, anon, authenticated;
revoke all on function public.ga_str_hist(int) from public, anon;
grant execute on function public.ga_str_hist(int) to authenticated;
notify pgrst, 'reload schema';
