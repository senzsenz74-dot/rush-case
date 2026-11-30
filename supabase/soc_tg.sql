-- «Бонус за подписку» — настоящая проверка (владелец 30.11). ВКонтакте убран.
--   Telegram (t.me/rushcasse): сайт выдаёт одноразовый код → игрок открывает бота поддержки по ссылке t.me/<бот>?start=sub_<код> →
--     бот (Edge Function support-bot, должен быть админом канала) сам проверяет getChatMember и вызывает _soc_tg_claim.
--     Один Telegram — один аккаунт на сайте (таблица soc_tg).
--   YouTube: проверить нельзя без входа в Google — на доверии, но забрать можно только через 15 с после открытия канала (soc_open).
-- Нужен уже запущенный server.sql. Файл можно запускать повторно.

create table if not exists public.soc_codes (
  code text primary key,
  uid uuid not null references public.profiles (id) on delete cascade,
  at timestamptz not null default now()
);
create table if not exists public.soc_tg (
  tg_id bigint primary key,
  uid uuid not null unique references public.profiles (id) on delete cascade,
  at timestamptz not null default now()
);
create table if not exists public.soc_open (
  uid uuid not null references public.profiles (id) on delete cascade,
  k text not null,
  at timestamptz not null default now(),
  primary key (uid, k)
);
alter table public.soc_codes enable row level security;
alter table public.soc_tg enable row level security;
alter table public.soc_open enable row level security;
revoke all on public.soc_codes, public.soc_tg, public.soc_open from anon, authenticated;
grant all on public.soc_codes, public.soc_tg, public.soc_open to service_role;

-- игрок нажал «Подписаться» — запоминаем время (YouTube: забрать можно через 15 с)
create or replace function public.soc_open(p_k text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if p_k not in ('tg', 'yt') then raise exception 'bad social'; end if;
  insert into public.soc_open (uid, k) values (auth.uid(), p_k) on conflict (uid, k) do nothing;
end $$;

-- Telegram: одноразовый код для ссылки на бота (живёт 1 час)
create or replace function public.soc_tg_code() returns jsonb
language plpgsql security definer set search_path = public as $$
declare d jsonb := public._me(); v text := substr(replace(gen_random_uuid()::text, '-', ''), 1, 16);
begin
  if d->'socials' ? 'tg' then raise exception 'already claimed'; end if;
  delete from public.soc_codes where uid = auth.uid() or at < now() - interval '1 hour';
  insert into public.soc_codes (code, uid) values (v, auth.uid());
  return jsonb_build_object('code', v);
end $$;

-- сайт ждёт ответа бота: свежие данные игрока
create or replace function public.soc_me() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  return jsonb_build_object('data', public._me());
end $$;

-- бот: игрок в канале → начислить (только service_role)
create or replace function public._soc_tg_claim(p_code text, p_tg bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c public.soc_codes; d jsonb; v_pid bigint;
begin
  select * into c from public.soc_codes where code = p_code and at > now() - interval '1 hour';
  if c.code is null then raise exception 'soc code'; end if;
  if exists (select 1 from public.soc_tg where tg_id = p_tg and uid <> c.uid) then raise exception 'soc tg used'; end if;
  select public._norm(data), pid into d, v_pid from public.profiles where id = c.uid for update;
  if d is null then raise exception 'soc code'; end if;
  if d->'socials' ? 'tg' then raise exception 'already claimed'; end if;
  insert into public.soc_tg (tg_id, uid) values (p_tg, c.uid) on conflict do nothing;
  d := public._bal(jsonb_set(d, '{socials}', coalesce(d->'socials', '[]'::jsonb) || '"tg"'::jsonb), 10);
  update public.profiles set data = d, updated_at = now() where id = c.uid;
  delete from public.soc_codes where uid = c.uid;
  return jsonb_build_object('ok', true, 'pid', v_pid);
end $$;

-- сайт: Telegram — только через бота, ВКонтакте больше нет, YouTube — через 15 с после «Подписаться»
create or replace function public.claim_social(p_k text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d jsonb := public._me();
begin
  if p_k = 'tg' then raise exception 'soc tg bot'; end if;
  if p_k is distinct from 'yt' then raise exception 'bad social'; end if;
  if d->'socials' ? p_k then raise exception 'already claimed'; end if;
  if not exists (select 1 from public.soc_open where uid = auth.uid() and k = p_k and at <= now() - interval '15 seconds') then raise exception 'soc wait'; end if;
  d := public._bal(jsonb_set(d, '{socials}', coalesce(d->'socials', '[]'::jsonb) || to_jsonb(p_k)), 10);
  perform public._save(d);
  return jsonb_build_object('data', d);
end $$;

revoke all on function public.soc_open(text), public.soc_tg_code(), public.soc_me(), public._soc_tg_claim(text, bigint) from public, anon, authenticated;
grant execute on function public.soc_open(text), public.soc_tg_code(), public.soc_me() to authenticated;
grant execute on function public._soc_tg_claim(text, bigint) to service_role;
notify pgrst, 'reload schema';
