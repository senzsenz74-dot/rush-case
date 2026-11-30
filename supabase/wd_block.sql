-- Блокировка вывода отдельному игроку: админка → «Игроки» → «Вывод».
-- Закрыт вывод скинов (триггер на withdrawals) и перевод из реф-кошелька на баланс (ref_claim). Играть и пополнять можно.
-- Игрок при попытке вывода видит причину. Блокировать и снимать может только владелец (is_admin()).
-- Нужны server.sql, market.sql, referral2.sql, roles.sql, no_reg_bonus.sql. Файл можно запускать повторно.
begin;

create table if not exists public.wd_blocks (
  uid uuid primary key references public.profiles (id) on delete cascade,
  note text not null,
  by_uid uuid,
  at timestamptz not null default now()
);
alter table public.wd_blocks enable row level security;
revoke all on public.wd_blocks from anon, authenticated;
grant all on public.wd_blocks to service_role;

create or replace function public._wd_blocked(p_uid uuid) returns text language sql stable security definer set search_path = public as $$
  select note from public.wd_blocks where uid = p_uid
$$;

-- вывод скинов
create or replace function public.wd_gate() returns jsonb
language sql stable security definer set search_path = public as $$
  select case when note is not null then jsonb_build_object('ok', false, 'note', note)
    else jsonb_build_object('min', min_dep, 'dep', deposited,
      'ok', public._wd_free(auth.uid()) or deposited >= min_dep) end
  from (select public._wd_blocked(auth.uid()) as note, public._wd_min() as min_dep,
               public._wd_dep(auth.uid()) as deposited) gate
$$;
revoke all on function public.wd_gate() from public, anon;
grant execute on function public.wd_gate() to authenticated;

create or replace function public._wd_block_chk() returns trigger
language plpgsql security definer set search_path = public as $$
declare v text := public._wd_blocked(new.uid);
begin
  if v is not null then raise exception 'wd blocked: %', v; end if;
  return new;
end $$;
drop trigger if exists withdrawals_block on public.withdrawals;
create trigger withdrawals_block before insert on public.withdrawals for each row execute function public._wd_block_chk();

-- реф-кошелёк → баланс (как в referral2.sql + проверка блокировки)
create or replace function public.ref_claim() returns jsonb
language plpgsql security definer set search_path = public as $$
declare u public.ref_users; c public.ref_cfg; d jsonb; v numeric; b text;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  b := public._wd_blocked(auth.uid());
  if b is not null then raise exception 'wd blocked: %', b; end if;
  select * into c from public.ref_cfg where id = 1;
  select * into u from public.ref_users where uid = auth.uid() for update;
  v := round(coalesce(u.bal, 0), 2);
  if v <= 0 then raise exception 'ref empty'; end if;
  if u.frozen then raise exception 'ref frozen'; end if;
  if v < coalesce(c.min_claim, 0) then raise exception 'ref min'; end if;
  d := public._me();
  d := public._bal(public._stat(d, 'refEarn', v), v);
  perform public._save(d);
  update public.ref_users set bal = bal - v, claimed = claimed + v, updated_at = now() where uid = u.uid;
  insert into public.ref_log (kind, uid, amount) values ('claim', u.uid, v);
  return jsonb_build_object('data', d, 'amount', v);
end $$;

-- админка (только владелец)
create or replace function public.admin_wd_blocks() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  return coalesce((select jsonb_object_agg(uid, note) from public.wd_blocks), '{}'::jsonb);
end $$;
create or replace function public.admin_wd_block(p_uid uuid, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v text := regexp_replace(coalesce(p_note, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g');
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  if v = '' or length(v) > 300 then raise exception 'wd note'; end if;
  insert into public.wd_blocks (uid, note, by_uid) values (p_uid, v, auth.uid())
    on conflict (uid) do update set note = excluded.note, by_uid = excluded.by_uid, at = now();
  return jsonb_build_object('ok', true);
end $$;
create or replace function public.admin_wd_unblock(p_uid uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  delete from public.wd_blocks where uid = p_uid;
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public._wd_blocked(uuid), public._wd_block_chk() from public, anon, authenticated;
revoke all on function public.admin_wd_blocks(), public.admin_wd_block(uuid, text), public.admin_wd_unblock(uuid) from public, anon;
grant execute on function public.admin_wd_blocks(), public.admin_wd_block(uuid, text), public.admin_wd_unblock(uuid) to authenticated;
notify pgrst, 'reload schema';
commit;
