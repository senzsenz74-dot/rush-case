-- Apply in one transaction. Business records keep their own retention policies.
create schema if not exists action_journal;
revoke all on schema action_journal from public, anon, authenticated;
create table action_journal.events (
  id bigint generated always as identity primary key,
  at timestamptz not null, uid uuid not null, action text not null,
  details jsonb not null
);
create index journal_recent on action_journal.events(at desc,id desc);
create index journal_player on action_journal.events(uid,at desc,id desc);
alter table action_journal.events enable row level security;

create function action_journal.add_event(u uuid, t timestamptz, label text, info jsonb)
returns void language sql as $$
  insert into action_journal.events(uid,at,action,details)
  select u,t,label,jsonb_strip_nulls(info) where u is not null and t >= now()-interval '48 hours'
$$;

-- Project only game and money fields. Never copy payment payloads, trade links or tokens.
create function action_journal.capture(src text, r jsonb, prev jsonb, historical boolean)
returns void language plpgsql as $$
declare
  u uuid := (r->>'uid')::uuid;
  t timestamptz := coalesce((r->>'created_at')::timestamptz,(r->>'ts')::timestamptz);
  changed_at timestamptz := case when historical then (r->>'updated_at')::timestamptz else statement_timestamp() end;
  info jsonb; label text;
begin
  if u is null or coalesce((r->>'bot')::boolean,false) then return; end if;
  case src
  when 'site_events' then
    if r->>'kind' in ('hb','dep','out') then return; end if;
    label := case r->>'kind' when 'upg' then 'Апгрейд' when 'open' then 'Открытие кейса' else r->>'kind' end;
    info := jsonb_build_object('Ставка',r->'amount','Выигрыш',r->'won','Цель / кейс',r->'c',
      'Множитель',case when r->>'kind'='upg' then r->'x' end,'Количество',case when r->>'kind'='open' then r->'x' end);
  when 'live_drops' then
    label := 'Выдача предмета'; info := jsonb_build_object('Режим',r->'t','Предмет',r->'n','Кейс',r->'c','Множитель',r->'x');
  when 'crash_bets','jp_bets','tower_games' then
    label := case src when 'crash_bets' then 'Crash' when 'jp_bets' then 'Джекпот' else 'Башня' end;
    info := jsonb_build_object('Раунд',coalesce(r->'round_id',r->'id'),'Поставлено',r->'items','Ставка',coalesce(r->'stake',r->'value'),'С баланса',r->'bal','Автовывод',r->'auto_x');
    if prev is null then perform action_journal.add_event(u,t,label||' · ставка',info); end if;
    if (r->>'settled'='true' and r->'settled' is distinct from prev->'settled')
      or (r->>'status' in ('cash','lost') and r->'status' is distinct from prev->'status') then
      if historical and src='crash_bets' then
        -- Settlement time wasn't stored. Show the known result attached to the original bet.
        info := info || jsonb_build_object('Итог ставки','Расчёт завершён');
        label := label || ' · результат по времени ставки';
      else label := label || ' · результат'; t := coalesce((r->>'ended_at')::timestamptz,changed_at); end if;
      info := info || jsonb_build_object('Выдано',r->'prize','Стоимость выигрыша',r->'prize_p','Множитель вывода',coalesce(r->'cash_x',r->'mult'),'Статус',r->'status');
    else return; end if;
  when 'jp_payouts' then
    label := 'Джекпот · выигрыш'; info := jsonb_build_object('Раунд',r->'round_id','Предметы',r->'items','Сумма',r->'total');
  when 'balance_grants' then
    label := 'Ручная операция'; info := jsonb_build_object('Сумма',r->'amount','Сотрудник',r->'by_uid','Примечание',r->'note');
  when 'payments','withdrawals' then
    label := case src when 'payments' then 'Пополнение' else 'Вывод' end;
    info := jsonb_build_object('Заявка',r->'id','Предмет',r->'n','Сумма',coalesce(r->'amount',r->'price'));
    if prev is null then perform action_journal.add_event(u,t,label||' · заявка',info); end if;
    if historical then
      t := case when src='payments' then (r->>'paid_at')::timestamptz else (r->>'updated_at')::timestamptz end;
      if t is null then
        t := (r->>'created_at')::timestamptz;
        label := label||' · статус по времени заявки';
      else label := label||' · сохранённый статус'; end if;
    elsif prev is not null and prev->'status' is not distinct from r->'status' then return;
    else t := changed_at; label := label||' · статус'; end if;
    info := info || jsonb_build_object('Статус',r->'status','Зачислено',r->'credited');
  when 'mk_ledger' then
    label := 'Кошелёк маркета'; info := jsonb_build_object('Операция',r->'kind','Изменение',r->'delta','Основание',r->'ref');
  when 'mk_orders','mk_sales','mk_deposits' then
    label := case src when 'mk_orders' then 'Маркет · покупка' when 'mk_sales' then 'Маркет · продажа' else 'Маркет · пополнение' end;
    info := jsonb_build_object('Заявка',r->'id','Предмет',coalesce(r->'name',r->'h'),'Сумма',coalesce(r->'price',r->'amount'));
    if prev is null then perform action_journal.add_event(u,t,label||' · заявка',info); end if;
    if prev is not null and r->'status' is not distinct from prev->'status' then return; end if;
    t := coalesce(changed_at,t); info := info || jsonb_build_object('Статус',r->'status');
  else return;
  end case;
  perform action_journal.add_event(u,t,label,info);
end $$;

create function action_journal.source_changed() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  perform action_journal.capture(tg_table_name,to_jsonb(new),case when tg_op='UPDATE' then to_jsonb(old) end,false);
  return null;
end $$;

-- Source triggers and initial import share one transaction, so no change can fall between them.
do $$
declare s record; r jsonb;
begin
  for s in select * from (values
    ('site_events','ts','insert','new.kind <> ''hb'''),
    ('live_drops','ts','insert','true'),
    ('crash_bets','created_at','insert or update of settled','true'),
    ('jp_bets','created_at','insert','true'),('jp_payouts','created_at','insert','true'),
    ('tower_games','greatest(created_at,ended_at)','insert or update of status','true'),
    ('payments','greatest(created_at,paid_at)','insert or update of status','true'),
    ('withdrawals','greatest(created_at,updated_at)','insert or update of status','true'),
    ('balance_grants','created_at','insert','true'),('mk_ledger','created_at','insert','true'),
    ('mk_orders','greatest(created_at,updated_at)','insert or update of status','true'),
    ('mk_sales','greatest(created_at,updated_at)','insert or update of status','true'),
    ('mk_deposits','greatest(created_at,updated_at)','insert or update of status','true')
  ) v(tbl,clock_expr,ops,guard) loop
    if to_regclass('public.'||s.tbl) is null then continue; end if;
    execute format('create trigger journal_source after %s on public.%I for each row when (%s) execute function action_journal.source_changed()',s.ops,s.tbl,s.guard);
    for r in execute format('select to_jsonb(x) from public.%I x where %s >= now()-interval ''48 hours'' and (%s)',s.tbl,s.clock_expr,replace(s.guard,'new.','x.')) loop
      perform action_journal.capture(s.tbl,r,null,true);
    end loop;
  end loop;
end $$;

create function action_journal.profile_changed() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  info jsonb := '{}'::jsonb; items jsonb; d numeric; stack text; operation text;
  added jsonb;
begin
  foreach operation in array array['balance','rcoin'] loop
    d := coalesce((new.data->>operation)::numeric,0)-coalesce((old.data->>operation)::numeric,0);
    if d <> 0 then info := info || jsonb_build_object(case operation when 'balance' then 'Баланс ₽' else 'R-COIN' end,d); end if;
  end loop;
  if new.data->'promos' is distinct from old.data->'promos' then
    select jsonb_agg(code) into added from jsonb_array_elements_text(new.data->'promos') code where not coalesce(old.data->'promos','[]') ? code;
    info := info || jsonb_strip_nulls(jsonb_build_object('Активирован промокод',added));
  end if;
  if new.data->'inv' is distinct from old.data->'inv' then
    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('Предмет',coalesce(n.v,o.v)->>'n','Было',o.v->>'st','Стало',coalesce(n.v->>'st','удалён'),'Источник',coalesce(n.v,o.v)->>'from')))
      into items from jsonb_array_elements(coalesce(old.data->'inv','[]')) o(v)
      full join jsonb_array_elements(coalesce(new.data->'inv','[]')) n(v) on o.v->>'id'=n.v->>'id'
      where o.v->>'st' is distinct from n.v->>'st';
    if items is not null then info := info || jsonb_build_object('Предметы',items); end if;
  end if;
  if info='{}' then return null; end if;
  get diagnostics stack = pg_context;
  select m[1] into operation from regexp_matches(stack,'function (?:public\.)?([a-z0-9_]+)\(','g') m
    where m[1] not in ('_save','_inv_patch','_rr_bal','_bal') limit 1;
  perform action_journal.add_event(new.id,statement_timestamp(),'Изменение счёта / инвентаря',
    info || jsonb_strip_nulls(jsonb_build_object('Операция',operation,'Сотрудник',case when operation like 'admin_%' then auth.uid() end)));
  return null;
end $$;
create trigger journal_profile after update of data on public.profiles for each row
when (old.data is distinct from new.data) execute function action_journal.profile_changed();

-- Recover item receipts missing from the public drop feed (e.g. giveaways).
insert into action_journal.events(at,uid,action,details)
select t.at,p.id,'Получение из истории инвентаря',jsonb_build_object('Предмет',i->>'n','Источник',i->>'from')
from public.profiles p cross join lateral jsonb_array_elements(p.data->'inv') i
cross join lateral (select case when i->>'ts' ~ '^[0-9]{10,13}$' then to_timestamp((i->>'ts')::numeric/1000) end at) t
where p.updated_at >= now()-interval '48 hours' and t.at between now()-interval '48 hours' and now()
and not exists (select 1 from action_journal.events e where e.uid=p.id and e.action='Выдача предмета'
  and e.details->>'Предмет'=i->>'n' and abs(extract(epoch from e.at-t.at))<1);

-- A recent account's undated activations are bounded by its registration time.
-- For spent items the acquisition time bounds the undated sale or stake.
insert into action_journal.events(at,uid,action,details)
select t.at,p.id,'Использование предмета · точное время неизвестно',
  jsonb_build_object('Предмет',i->>'n','Действие',case i->>'st' when 'sold' then 'Продажа'
    when 'con' then 'Контракт' when 'upg' then 'Ставка в апгрейде' when 'gave' then 'Передача' end)
from public.profiles p cross join lateral jsonb_array_elements(p.data->'inv') i
cross join lateral (select case when i->>'ts' ~ '^[0-9]{10,13}$' then to_timestamp((i->>'ts')::numeric/1000) end at) t
where p.updated_at >= now()-interval '48 hours' and t.at between now()-interval '48 hours' and now()
  and i->>'st' in ('sold','con','upg','gave');

insert into action_journal.events(at,uid,action,details)
select t.at,p.id,'Изменение R-COIN',jsonb_strip_nulls(jsonb_build_object('R-COIN',i->'v','Причина',i->'note'))
from public.profiles p cross join lateral jsonb_array_elements(p.data->'rlog') i
cross join lateral (select case when i->>'ts' ~ '^[0-9]{10,13}$' then to_timestamp((i->>'ts')::numeric/1000) end at) t
where p.updated_at >= now()-interval '48 hours' and t.at between now()-interval '48 hours' and now();

-- Use that lower bound for expiry, and display it as a bound rather than as an event time.
insert into action_journal.events(at,uid,action,details)
select created_at,id,'Промокоды до запуска журнала',jsonb_build_object('Активированы',data->'promos')
from public.profiles where created_at>now()-interval '48 hours' and jsonb_array_length(data->'promos')>0;

-- A roulette player's bet may be raised multiple times during one game.
create function action_journal.roulette_changed() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  perform action_journal.add_event(new.uid,statement_timestamp(),'Русская рулетка',
    jsonb_build_object('Комната',new.room_id,'Ставка',new.bet,'Возврат',new.back,'Выигрыш',new.won));
  return null;
end $$;
create trigger journal_roulette after update of bet,back,won on public.rr_players for each row
when (not new.bot and new.bet is not null and (new.bet,new.back,new.won) is distinct from (old.bet,old.back,old.won))
execute function action_journal.roulette_changed();
insert into action_journal.events(at,uid,action,details)
select g.created_at,p.uid,'Русская рулетка · итог по времени начала',jsonb_strip_nulls(jsonb_build_object(
  'Игра',g.id,'Ставка',p.bet,'Возврат',p.back,'Выигрыш',p.won))
from public.rr_rooms r join public.rr_games g on g.id=r.game_id join public.rr_players p on p.room_id=r.id
where not p.bot and p.bet is not null and g.created_at>now()-interval '48 hours' and p.joined_at<=g.created_at;

create function public.admin_action_journal(p_pid bigint default null,p_at timestamptz default null,p_id bigint default null)
returns table(id bigint, at timestamptz,pid bigint,name text,action text,details jsonb)
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare u uuid;
begin
  if not coalesce(public.is_admin(),false) then raise exception 'forbidden'; end if;
  if p_pid is not null then select p.id into u from public.profiles p where p.pid=p_pid; if not found then return; end if; end if;
  return query select e.id,e.at,p.pid,p.name,e.action,e.details from action_journal.events e
  left join public.profiles p on p.id=e.uid
  where e.at>statement_timestamp()-interval '48 hours' and (u is null or e.uid=u)
    and (p_at is null or (e.at,e.id)<(p_at,p_id))
  order by e.at desc,e.id desc limit 51;
end $$;
revoke all on function public.admin_action_journal(bigint,timestamptz,bigint) from public,anon;
grant execute on function public.admin_action_journal(bigint,timestamptz,bigint) to authenticated;

-- An exception aborts its transaction. Return handled refusals to the form so the audit survives.
create function public.journal_use_promo(p_code text) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
declare msg text;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  begin
    return public.use_promo(p_code);
  exception when raise_exception then
    msg := sqlerrm;
    if msg not in ('promo used','Вы уже ввели приветственный промокод. Бонус можно получить только один раз.') then raise; end if;
  end;
  perform action_journal.add_event(auth.uid(),statement_timestamp(),'Промокод · повторный ввод',
    jsonb_build_object('Код',left(upper(trim(p_code)),100)));
  return jsonb_build_object('refusal',msg);
end $$;
revoke all on function public.journal_use_promo(text) from public,anon;
grant execute on function public.journal_use_promo(text) to authenticated;
select cron.schedule('action-journal-48h','* * * * *',
  $job$delete from action_journal.events where at <= now()-interval '48 hours'$job$);
