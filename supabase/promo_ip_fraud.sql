-- После notices.sql, wd_block.sql, promo_admin.sql, journal_player_ip.sql, admin_journal.sql и dep_rcoin.sql.
-- Затем обновить Edge Function payment и статические файлы сайта.
begin;
create table if not exists action_journal.promo_redemptions (
  code text not null,
  ip inet not null,
  uid uuid not null references public.profiles(id) on delete cascade,
  primary key (code, ip)
);
alter table action_journal.promo_redemptions enable row level security;
revoke all on action_journal.promo_redemptions from public, anon, authenticated;
alter table public.payments add column if not exists promo_ip inet;
alter table public.wd_blocks add column if not exists promo_fraud boolean not null default false;
alter table public.player_notices add column if not exists promo_fraud boolean not null default false;

-- Вызывается после проверки права на бонус. Запись об успешной активации
-- и начисление фиксируются одной транзакцией. Отказ возвращаем без исключения.
create or replace function action_journal.allow_promo(p_code text, p_ip inet, p_uid uuid)
returns boolean language plpgsql set search_path = pg_catalog as $$
declare first_uid uuid;
begin
  insert into action_journal.promo_redemptions(code, ip, uid) values (p_code, p_ip, p_uid)
    on conflict (code, ip) do nothing;
  if found then return true; end if;
  select uid into strict first_uid from action_journal.promo_redemptions where code=p_code and ip=p_ip;
  if first_uid = p_uid then return true; end if;
  with blocked as (
    insert into public.wd_blocks(uid,note,promo_fraud)
      select u,'Проверка принадлежности аккаунта. Если это ошибка свяжитесь с поддержкой.',true
      from unnest(array[first_uid,p_uid]) u order by u
    on conflict (uid) do update set note=excluded.note, promo_fraud=true, by_uid=null, at=now()
      where not wd_blocks.promo_fraud
    returning uid
  ), notified as (
    insert into public.player_notices(uid,title,body,promo_fraud)
    select uid,'Блокировка профиля',E'Ваш аккаунт был заблокирован навсегда, вывод невозможен.\n\nПричина: Фрод',true from blocked
    returning uid, id, created_at
  )
  insert into action_journal.events(uid, at, action, details)
    select uid, created_at, 'Блокировка вывода · фрод',
           jsonb_build_object('Причина','Фрод','Промокод',p_code,'IP активации',host(p_ip),'Уведомление',id)
    from notified;
  -- Уведомление и запись владельца фиксируются вместе.
  return false;
end $$;
revoke all on function action_journal.allow_promo(text,inet,uuid) from public,anon,authenticated;

-- Для списка игроков используем те же адреса и права, что и в журнале.
create or replace function public.admin_player_ips(p_ids uuid[]) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
begin
  if not coalesce(public.is_admin(),false) then raise exception 'forbidden'; end if;
  return (select coalesce(jsonb_object_agg(i.id,jsonb_build_object('reg',i.registration_ip,'session',i.session_ip)), '{}'::jsonb)
          from action_journal.player_ips i where i.id=any(p_ids[1:100]));
end $$;

create or replace function public.admin_promo_fraud_feed()
returns table(id bigint, uid uuid, ts timestamptz, code text, ip text)
language plpgsql stable security definer set search_path=pg_catalog as $$
begin
  if not coalesce(public.is_admin(),false) then raise exception 'forbidden'; end if;
  return query select e.id,e.uid,e.at,e.details->>'Промокод',e.details->>'IP активации'
    from action_journal.events e
    where e.action='Блокировка вывода · фрод' and e.at>=now()-interval '24 hours'
    order by e.at desc,e.id desc limit 40;
end $$;
create index if not exists journal_promo_fraud_recent on action_journal.events(at desc,id desc)
  where action='Блокировка вывода · фрод';
revoke all on function public.admin_player_ips(uuid[]), public.admin_promo_fraud_feed() from public,anon;
grant execute on function public.admin_player_ips(uuid[]), public.admin_promo_fraud_feed() to authenticated;

drop function public.my_notices();
create function public.my_notices() returns table (id bigint,title text,body text,created_at timestamptz,promo_fraud boolean)
language sql stable security definer set search_path=pg_catalog as $$
  select n.id,n.title,n.body,n.created_at,n.promo_fraud from public.player_notices n
  where n.uid=auth.uid() and n.accepted_at is null and n.revoked_at is null
  order by n.promo_fraud desc,n.id limit 10
$$;
revoke all on function public.my_notices() from public,anon;
grant execute on function public.my_notices() to authenticated;
create or replace function public.use_promo(p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d jsonb; ip inet; pr public.promo_codes;
begin
  select * into pr from public.promo_codes where code = upper(trim(p_code)) for update;
  d := public._me();
  if upper(trim(p_code)) in ('WELCOME', 'PREMIER') and (d->'promos') ?| array['WELCOME', 'PREMIER'] then
    raise exception 'Вы уже ввели приветственный промокод. Бонус можно получить только один раз.';
  end if;
  if pr.code is null or not public._promo_ok(pr, auth.uid()) then raise exception 'promo not found'; end if;
  if d->'promos' ? pr.code then raise exception 'promo used'; end if;
  ip := nullif(current_setting('request.headers',true)::jsonb->>'cf-connecting-ip','')::inet;
  if ip is null then return jsonb_build_object('refusal','Не удалось проверить IP. Попробуйте позже.'); end if;
  if not action_journal.allow_promo(pr.code,ip,auth.uid()) then
    return jsonb_build_object('refusal','Активация промокода отклонена.','promo_fraud',true);
  end if;
  d := jsonb_set(d, '{promos}', (d->'promos') || to_jsonb(pr.code));
  if pr.t = 'bal' then d := public._bal(d, pr.v); else d := jsonb_set(d, '{depBonus}', to_jsonb(pr.v)); end if;
  update public.promo_codes set used = used + 1 where code = pr.code;
  perform public._save(d);
  return jsonb_build_object('t', pr.t, 'v', pr.v, 'data', d);
end $$;
create or replace function public.pay_credit(p_id uuid, p_ext text, p_amount numeric, p_raw jsonb default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pay public.payments; d jsonb; bonus numeric := 0; pr public.promo_codes; total numeric;
begin
  select * into pay from public.payments where id = p_id for update;
  if pay.id is null then raise exception 'payment not found'; end if;
  if pay.status = 'paid' then return jsonb_build_object('ok', true, 'repeat', true); end if;  -- повторное уведомление
  if round(p_amount, 2) <> round(pay.amount, 2) then
    update public.payments set raw = p_raw where id = p_id;
    raise exception 'amount mismatch';
  end if;
  if pay.promo is not null then
    select * into pr from public.promo_codes where code = upper(pay.promo) and t = 'dep' for update;
  end if;
  select data into d from public.profiles where id = pay.uid for update;
  d := public._norm(d);
  bonus := coalesce((d->>'depBonus')::numeric, 0);
  if pr.code is not null and public._promo_ok(pr,pay.uid) and not (d->'promos' ? pr.code) then
    -- Счета, созданные до обновления, обслуживаются по прежним условиям.
    if pay.promo_ip is null or action_journal.allow_promo(pr.code,pay.promo_ip,pay.uid) then
      bonus := greatest(bonus,pr.v);
      d := jsonb_set(d,'{promos}',(d->'promos') || to_jsonb(pr.code));
      update public.promo_codes set used=used+1 where code=pr.code;
    end if;
  end if;
  bonus := greatest(bonus, public._ref_first_bonus(pay.uid, (d->'stats'->>'dep')::numeric));  -- пришёл по ссылке друга: бонус к первому пополнению
  total := round(pay.amount * (1 + bonus / 100), 2);
  d := public._bal(jsonb_set(d, '{depBonus}', '0'), total);
  d := jsonb_set(d, '{stats}', coalesce(d->'stats', '{}') || jsonb_build_object('dep', coalesce((d->'stats'->>'dep')::numeric, 0) + pay.amount));
  d := public._rc(d, pay.amount * 0.05, 'Пополнение');
  update public.profiles set data = d, updated_at = now() where id = pay.uid;
  perform public._ref_reward(pay.uid, pay.amount);  -- 5% пригласившему (если срок не вышел)
  update public.payments set status = 'paid', ext_id = coalesce(p_ext, ext_id), credited = total, raw = p_raw, paid_at = now() where id = p_id;
  insert into public.site_events (uid, sid, kind, amount, won, x) values (pay.uid, 'pay-' || left(p_id::text, 8), 'dep', pay.amount, 0, 0);
  return jsonb_build_object('ok', true, 'credited', total);
end $$;

notify pgrst, 'reload schema';
commit;
