-- Своя аватарка для владельцев и сотрудников (владелец 09.12.2026).
-- Видна всем: пишется в profiles.ava, откуда её берут профиль, лента, краш, рулетка и т.д.
-- Вход через Steam (Edge Function steam-auth) при каждом входе пишет в ava аватарку Steam —
-- поэтому своя хранится отдельно (ava_own), и пока она есть, триггер не даёт её перезаписать.
-- Запускать в Supabase → SQL Editor (Run жмёт владелец). Повторный запуск безопасен.

alter table public.profiles add column if not exists ava_own text;

create or replace function public.profiles_keep_own_ava() returns trigger
language plpgsql as $$
begin
  if new.ava_own is not null then new.ava := new.ava_own; end if;
  return new;
end $$;

drop trigger if exists profiles_keep_own_ava on public.profiles;
create trigger profiles_keep_own_ava before update of ava, ava_own on public.profiles
  for each row execute function public.profiles_keep_own_ava();

-- владелец или сотрудник (любая строка в staff). security definer: обычных пользователей к таблице staff не пускают,
-- а правило загрузки в Storage проверяется от имени пользователя (09.12: «permission denied for table staff»)
create or replace function public.ava_can() returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and (public.is_admin() or exists (select 1 from public.staff where uid = auth.uid()))
$$;
revoke all on function public.ava_can() from public, anon;
grant execute on function public.ava_can() to authenticated;

-- поставить свою (p_url — ссылка на файл в case-img/ava/<свой id>-...) или вернуть Steam (p_url пустой)
create or replace function public.staff_ava_set(p_url text) returns text
language plpgsql security definer set search_path = public as $$
declare
  v text;
  pref text := '/storage/v1/object/public/case-img/ava/' || auth.uid()::text || '-';
begin
  if not public.ava_can() then
    raise exception 'Нет прав';
  end if;
  if coalesce(p_url, '') = '' then
    select nullif(u.raw_user_meta_data->>'avatar', '') into v from auth.users u where u.id = auth.uid();
    update public.profiles set ava_own = null, ava = coalesce(v, ava) where id = auth.uid();
  else
    if left(p_url, 8) <> 'https://' or position(pref in p_url) = 0 or length(p_url) > 300 or p_url ~ '[\s"''<>]' then
      raise exception 'Неверная ссылка на картинку';
    end if;
    update public.profiles set ava_own = p_url, ava = p_url where id = auth.uid();
  end if;
  select ava into v from public.profiles where id = auth.uid();
  return v;
end $$;

revoke all on function public.staff_ava_set(text) from public, anon;
grant execute on function public.staff_ava_set(text) to authenticated;

-- загрузка файла: владелец или сотрудник — только в свою папку ava/<свой id>-...
drop policy if exists "case-img: staff ava upload" on storage.objects;
create policy "case-img: staff ava upload" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'case-img'
    and name like 'ava/' || auth.uid()::text || '-%'
    and public.ava_can()
  );
