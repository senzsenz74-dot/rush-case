-- Краш: вывод по иксу на момент НАЖАТИЯ (владелец 30.11: «жму — долго ждёт, а икс капает дальше»).
-- Сайт присылает p_x — икс на экране в момент клика. Сервер засчитывает min(p_x, икс сейчас), и только если раунд ещё летит
-- (взорвался к приходу запроса — проигрыш, как раньше). Больше текущего икса не дать, после взрыва не забрать — нечестно не выйдет.
-- Нужен crash.sql. Файл можно запускать повторно.
drop function if exists public.crash_cashout(bigint);
create or replace function public.crash_cashout(p_round bigint, p_x numeric default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.crash_rounds; b public.crash_bets; d jsonb; now_ts timestamptz := clock_timestamp(); x numeric;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  select * into r from public.crash_rounds where id = p_round;
  select * into b from public.crash_bets where round_id = p_round and uid = auth.uid() for update;
  if b.id is null then raise exception 'no bet'; end if;
  if b.settled then
    return jsonb_build_object('win', b.cash_x is not null, 'x', b.cash_x, 'prize', b.prize, 'crash_x', case when now_ts >= r.crash_at then r.crash_x end);
  end if;
  if now_ts < r.start_at then raise exception 'not started'; end if;
  d := public._me();
  x := public._crash_x(extract(epoch from (now_ts - r.start_at)) * 1000);
  if b.auto_x is not null and b.auto_x < r.crash_x and b.auto_x <= x then x := b.auto_x; -- автовывод сработал раньше
  elsif now_ts >= r.crash_at or x >= r.crash_x then
    update public.crash_bets set settled = true where id = b.id;
    return jsonb_build_object('win', false, 'crash_x', r.crash_x);
  end if;
  if p_x is not null and p_x >= 1 and p_x < x and (b.auto_x is null or x <> b.auto_x) then x := floor(p_x * 100) / 100; end if; -- икс на момент клика
  d := public._crash_win(d, b, x);
  perform public._save(d);
  return jsonb_build_object('win', true, 'x', x, 'prize', (select prize from public.crash_bets where id = b.id), 'id', d->'inv'->0->>'id', 'data', d);
end $$;
revoke all on function public.crash_cashout(bigint, numeric) from public, anon;
grant execute on function public.crash_cashout(bigint, numeric) to authenticated;
notify pgrst, 'reload schema';
