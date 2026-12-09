-- Author cases use their own odds. Never copy them into the public cases_srv table.
begin;
create table if not exists public.author_cases (
  id uuid primary key,
  owner_id uuid not null references public.profiles(id),
  title text not null,
  price numeric not null,
  design jsonb not null,
  names text[] not null,
  revision integer not null default 1,
  status text not null default 'draft' check (status in ('draft','pending','published')),
  reason text not null default '',
  reviewed_odds jsonb,
  updated_at timestamptz not null default now()
);
create index if not exists author_cases_owner on public.author_cases(owner_id, updated_at desc);
create index if not exists author_cases_status on public.author_cases(status, updated_at desc);
create table if not exists public.author_openings (
  buyer uuid not null references public.profiles(id), request_id uuid not null,
  case_id uuid not null references public.author_cases(id), item text not null, fee numeric not null,
  primary key(buyer,request_id)
);
-- Published prices were immutable before the paid amount was recorded.
alter table public.author_openings add column if not exists paid numeric;
update public.author_openings o set paid=a.price from public.author_cases a
where o.case_id=a.id and o.paid is null;
alter table public.author_openings alter column paid set not null;
create index if not exists author_openings_case on public.author_openings(case_id);
-- false — открытие игрока со ставкой на этот кейс: не двигает цену выкупа (ставки на бирже, 09.12)
alter table public.author_openings add column if not exists counts boolean not null default true;

alter table public.author_cases enable row level security;
alter table public.author_openings enable row level security;
revoke all on public.author_cases,public.author_openings from public,anon,authenticated;

alter table public.author_cases add column if not exists market_since timestamptz;
alter table public.author_cases add column if not exists history_since timestamptz;
alter table public.author_cases add column if not exists sold_at timestamptz;
alter table public.author_cases add column if not exists sale_price numeric;
-- Legacy openings have no reliable event time; keep them in lifetime statistics.
alter table public.author_openings add column if not exists opened_at timestamptz;
alter table public.author_openings alter column opened_at set default clock_timestamp();
create index if not exists author_openings_time on public.author_openings(opened_at,case_id);

create or replace function public._author_weights(names text[]) returns jsonb
language plpgsql stable set search_path='' as $$
declare weights jsonb;
begin
  select jsonb_agg(jsonb_build_object('name',n,'price',p,'w',div(1000000000000,p)) order by n)
  into weights from public.catalog where n=any(names) and p between .01 and 1000000000000 and c not in ('cash','pass','gift');
  if weights is null or jsonb_array_length(weights)<>cardinality(names) or cardinality(names)>100 then
    raise exception 'Проверьте выбранные предметы';
  end if;
  return weights;
end $$;

create or replace function public._author_price(weights jsonb) returns numeric
language sql immutable set search_path='' as $$
  with sums as (
    select sum((x->>'price')::numeric*(x->>'w')::numeric) cost,.76*sum((x->>'w')::numeric) budget
    from jsonb_array_elements(weights) x
  ) select div(cost,budget)+sign(mod(cost,budget)) from sums
$$;
create or replace function public.author_price(p_names text[]) returns numeric
language sql stable security definer set search_path='' as $$
  select case when cardinality(p_names)=0 then 0 else public._author_price(public._author_weights(p_names)) end
$$;
revoke all on function public._author_price(jsonb),public._author_weights(text[]),public.author_price(text[]) from public,anon,authenticated;
grant execute on function public.author_price(text[]) to anon,authenticated;

-- A delisted drop can temporarily make an entire case unavailable. Other listings still load.
create or replace function public._author_live_price(names text[]) returns numeric
language plpgsql stable set search_path='' as $$
begin
  return public._author_price(public._author_weights(names));
exception when raise_exception then return null;
end $$;
revoke all on function public._author_live_price(text[]) from public,anon,authenticated;

-- Before the exchange, approval was the last update to a published case.
-- Its age is known, but dated exchange history starts with this migration.
update public.author_cases set market_since=least(updated_at,statement_timestamp()),history_since=statement_timestamp(),
  price=coalesce(public._author_live_price(names),price) where status='published' and market_since is null;

create or replace function public.author_save(p_id uuid,p_revision int,p_title text,p_price numeric,p_design jsonb,p_names text[])
returns int language plpgsql security definer set search_path = '' as $$
declare rev int; sticker jsonb;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if p_id is null or p_title is null or length(p_title)>60
    or p_names is null or cardinality(p_names)>100 or exists(select from unnest(p_names) n where n is null or length(n)>240)
    or p_design is null or jsonb_typeof(p_design)<>'object' or octet_length(p_design::text)>1050000
    or coalesce(p_design->>'color','') !~ '^#[0-9a-fA-F]{6}$' or jsonb_typeof(p_design->'stickers') is distinct from 'array'
    then raise exception 'Проверьте параметры черновика'; end if;
  if jsonb_array_length(p_design->'stickers')>8 or coalesce(p_design->>'preview','') !~ '^(|data:image/jpeg;base64,[A-Za-z0-9+/=]+)$' then raise exception 'Проверьте оформление'; end if;
  for sticker in select value from jsonb_array_elements(p_design->'stickers') loop
    -- наклейка (09.12): ровно одно из трёх — фото jpeg, готовая наклейка сайта (lib = id из js/author-stickers.js) или надпись игрока
    if jsonb_typeof(sticker) is distinct from 'object'
      or (sticker ? 'image')::int+(sticker ? 'lib')::int+(sticker ? 'text')::int<>1
      or (sticker ? 'image' and coalesce(sticker->>'image','') !~ '^data:image/jpeg;base64,[A-Za-z0-9+/=]+$')
      or (sticker ? 'lib' and coalesce(sticker->>'lib','') !~ '^[a-z]{1,3}-[a-z0-9]{1,16}$')
      or (sticker ? 'text' and (jsonb_typeof(sticker->'text')<>'string' or char_length(sticker->>'text') not between 1 and 20 or sticker->>'text' ~ '[[:cntrl:]<>]'
        or coalesce(sticker->>'font','oswald') not in ('oswald','unb','sofia','hand','mono')
        or coalesce(sticker->>'color','#ffffff') !~ '^(#[0-9a-fA-F]{6}|rush)$'))
      or coalesce(sticker->>'fin','paper') not in ('paper','holo','foil','glitter')
      or (sticker ? 'rot' and (jsonb_typeof(sticker->'rot') <> 'number' or (sticker->>'rot')::numeric not between -180 and 180))
      or (sticker ? 'scale' and (jsonb_typeof(sticker->'scale') <> 'number' or (sticker->>'scale')::numeric not between .25 and 3))
      or coalesce(sticker->>'face','') not in ('front','back','left','right','top','bottom')
      or coalesce((sticker->>'u')::numeric,-1) not between 0 and 1 or coalesce((sticker->>'v')::numeric,-1) not between 0 and 1
      then raise exception 'Проверьте наклейки на кейсе'; end if;
  end loop;
  if p_price is distinct from public.author_price(p_names) then
    raise exception 'Изменилась цена открытия. Обновите расчёт';
  end if;
  if p_revision=0 then
    insert into public.author_cases(id,owner_id,title,price,design,names) values(p_id,auth.uid(),trim(p_title),p_price,p_design,p_names)
    on conflict do nothing returning revision into rev;
  else
    update public.author_cases set title=trim(p_title),price=p_price,design=p_design,names=p_names,revision=revision+1,updated_at=now()
    where id=p_id and owner_id=auth.uid() and status='draft' and revision=p_revision returning revision into rev;
  end if;
  if rev is null then raise exception 'Кейс уже изменён. Откройте его заново'; end if;
  return rev;
end $$;

create or replace function public.author_submit(p_id uuid,p_revision int) returns jsonb
language plpgsql security definer set search_path='' as $$
declare a public.author_cases; d jsonb; odds jsonb;
begin
  select * into strict a from public.author_cases where id=p_id and owner_id=auth.uid() for update;
  if a.status<>'draft' or a.revision is distinct from p_revision then raise exception 'Кейс уже отправлен или изменён'; end if;
  if a.price<=0 or a.title='' then raise exception 'Укажите название и выберите предметы'; end if;
  odds:=public._author_weights(a.names);
  if public._author_price(odds)<>a.price then raise exception 'Цены обновились. Сохраните черновик ещё раз'; end if;
  d:=public._me();
  if (d->>'balance')::numeric<500 then raise exception 'not enough balance'; end if;
  d:=public._bal(d,-500); perform public._save(d);
  update public.author_cases set status='pending',reviewed_odds=odds,reason='',updated_at=now(),revision=revision+1 where id=p_id;
  return jsonb_build_object('data',d);
end $$;

create or replace function public.author_review(p_id uuid,p_revision int,p_approve boolean,p_reason text) returns boolean
language plpgsql security definer set search_path='' as $$
declare a public.author_cases;
begin
  if auth.uid() is null or public.has_perm('shop') is not true then raise exception 'Недостаточно прав'; end if;
  select * into strict a from public.author_cases where id=p_id for update;
  if a.status<>'pending' or a.revision is distinct from p_revision or p_approve is null then raise exception 'Заявка уже изменилась'; end if;
  if p_approve then
    if public._author_weights(a.names)<>a.reviewed_odds or public.author_price(a.names)<>a.price then raise exception 'Цены изменились. Верните кейс автору на проверку'; end if;
  else
    update public.profiles set data=public._bal(public._norm(data),500),updated_at=now() where id=a.owner_id;
  end if;
  update public.author_cases set market_since=case when p_approve then clock_timestamp() end,
    status=case when p_approve then 'published' else 'draft' end,
    reason=case when p_approve then '' else left(coalesce(p_reason,''),300) end, revision=revision+1,updated_at=now() where id=p_id;
  return true;
end $$;

-- Send the same qualitative risk bands as the shop, without exposing odds.
create or replace function public._author_card_terms(names text[]) returns jsonb
language plpgsql stable set search_path='' as $$
declare weights jsonb; opening_price numeric; risk text;
begin
  weights:=public._author_weights(names);
  opening_price:=public._author_price(weights);
  select case when wins<total*.2 then 'High' when wins<total*.4 then 'Medium' else 'Low' end into risk
    from (select coalesce(sum(w) filter(where item.price>=opening_price),0) wins,sum(w) total
      from jsonb_to_recordset(weights) as item(price numeric,w numeric)) totals;
  return jsonb_build_object('price',opening_price,'risk',risk);
exception when raise_exception then return jsonb_build_object('price',null,'risk',null);
end $$;
revoke all on function public._author_card_terms(text[]) from public,anon,authenticated;

-- Витрина (09.12, владелец): у опубликованных — автор (ник, аватар) и популярность pop: High / Medium / Low —
-- по открытиям другими игроками за 30 дней, трети среди всех опубликованных авторских кейсов (без открытий — Low).
-- plpgsql (09.12): тело ссылается на _author_market_quotes, которая объявлена ниже в этом файле
create or replace function public.author_list(p_scope text,p_id uuid default null) returns setof jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  return query with opens as (
    select o.case_id,count(*) n from public.author_openings o join public.author_cases c on c.id=o.case_id
    where p_scope='public' and o.buyer<>c.owner_id and o.counts and o.opened_at>statement_timestamp()-interval '30 days' group by o.case_id
  ), pop as (
    select c.id,coalesce(o.n,0) n,percent_rank() over (order by coalesce(o.n,0) desc) pr
    from public.author_cases c left join opens o on o.case_id=c.id where p_scope='public' and c.status='published'
  )
  select jsonb_build_object('id',a.id,'title',a.title,'names',a.names,'status',a.status,'revision',a.revision,
    'design',case when p_id is null then jsonb_build_object('preview',a.design->'preview') else a.design end,
    'reason',case when a.owner_id=auth.uid() then a.reason else '' end)
    || case when a.status='published' then public._author_card_terms(a.names) else jsonb_build_object('price',a.price) end
    || case when p_scope='review' then jsonb_build_object('odds',a.reviewed_odds) else '{}'::jsonb end
    || case when p_scope='public' then jsonb_build_object('author',coalesce(pr.name,'Игрок'),'ava',pr.ava,'opens30',coalesce(p.n,0),
      'pop',case when coalesce(p.n,0)=0 then 'Low' when p.pr<1/3.0 then 'High' when p.pr<2/3.0 then 'Medium' else 'Low' end) else '{}'::jsonb end
    -- модерация (09.12): автор заявки и когда подана
    || case when p_scope='review' then jsonb_build_object('author',coalesce(pr.name,'Игрок'),'ava',pr.ava,'submitted',a.updated_at) else '{}'::jsonb end
    -- инвентарь (09.12): у моих опубликованных — стоимость сейчас и сутки назад, продан ли сайту
    || case when p_scope='mine' and a.status='published' then jsonb_build_object('sold_at',a.sold_at,'sale_price',a.sale_price,
      'value',(select q.value from public._author_market_quotes(statement_timestamp()) q where q.case_id=a.id),
      'prev',(select q.value from public._author_market_quotes(statement_timestamp()-interval '24 hours') q where q.case_id=a.id)) else '{}'::jsonb end
  from public.author_cases a left join pop p on p.id=a.id left join public.profiles pr on pr.id=a.owner_id
  where (p_id is null or a.id=p_id) and
    ((p_scope='public' and a.status='published') or (p_scope='mine' and a.owner_id=auth.uid()) or
     (p_scope='review' and a.status='pending' and public.has_perm('shop'))) order by a.updated_at desc;
end $$;

drop function if exists public.author_open(uuid,uuid);
create or replace function public.author_open(p_id uuid,p_request uuid,p_expected_price numeric default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare a public.author_cases; d jsonb; prev public.author_openings; odds jsonb; draw numeric; total numeric; entropy text; space constant numeric:=1152921504606846976; part jsonb; item text; fee numeric:=0;
begin
  d:=public._me();
  select * into prev from public.author_openings where buyer=auth.uid() and request_id=p_request;
  if found then
    if prev.case_id<>p_id then raise exception 'Неверный номер открытия'; end if;
    return jsonb_build_object('data',d,'item',prev.item);
  end if;
  select * into strict a from public.author_cases where id=p_id and status='published' for share;
  -- Lock current prices through issuance, including any concurrent catalog refresh.
  perform 1 from public.catalog where n=any(a.names) order by n for share;
  begin
    odds:=public._author_weights(a.names);
  exception when raise_exception then
    raise exception 'Открытие временно недоступно после обновления цен';
  end;
  if public._author_price(odds) is distinct from coalesce(p_expected_price,a.price) then
    raise exception 'Изменилась цена открытия. Подтвердите новую цену';
  end if;
  a.price:=public._author_price(odds);
  if (d->>'balance')::numeric<a.price then raise exception 'not enough balance'; end if;
  select sum((x->>'w')::numeric) into total from jsonb_array_elements(odds) x;
  -- Sample 60 random UUID bits outside the version and variant fields.
  -- Reject the incomplete interval so every ticket has exactly the same chance.
  loop
    entropy:=gen_random_uuid()::text;
    draw:=(('x'||left(entropy,3)||right(entropy,12))::bit(60)::bigint)::numeric;
    exit when draw<space-mod(space,total);
  end loop;
  draw:=mod(draw,total);
  for part in select value from jsonb_array_elements(odds) loop
    item:=part->>'name'; draw:=draw-(part->>'w')::numeric; exit when draw<0;
  end loop;
  d:=public._give(public._bal(d,-a.price),item,'author-'||a.id);
  d:=public._stat(public._stat(d,'opened',1),'spent',a.price);
  perform public._save(d);
  if a.sold_at is null and auth.uid()<>a.owner_id then
    fee:=round(a.price*.05,2);
    insert into public.ref_users(uid,bal,earned) values(a.owner_id,fee,fee) on conflict(uid) do update
      set bal=public.ref_users.bal+excluded.bal,earned=public.ref_users.earned+excluded.earned,updated_at=now();
  end if;
  -- игрок со ставкой на этот кейс не двигает его цену своими открытиями (ставки на бирже, 09.12)
  insert into public.author_openings(buyer,request_id,case_id,item,fee,paid,counts)
    values(auth.uid(),p_request,p_id,item,fee,a.price,not exists(select 1 from public.author_bets b where b.case_id=p_id and b.uid=auth.uid() and b.settled_at is null));
  perform public._ev('open',a.price,(part->>'price')::numeric,1,'author-'||a.id);
  return jsonb_build_object('data',d,'item',item);
end $$;
create or replace function public.author_my_stats() returns jsonb
language sql stable security definer set search_path='' as $$
  with mine as (
    select a.id,a.title,a.status,a.sold_at,a.sale_price,a.updated_at,count(o.case_id) as opens,
           coalesce(sum(o.paid),0) as spent,coalesce(sum(o.fee),0) as earned
    from public.author_cases a left join public.author_openings o on o.case_id=a.id and (a.sold_at is null or o.opened_at is null or o.opened_at<=a.sold_at)
    where a.owner_id=auth.uid()
    group by a.id
  )
  select jsonb_build_object(
    'opens',coalesce(sum(opens),0),'spent',coalesce(sum(spent),0),'earned',coalesce(sum(earned),0),
    'cases',coalesce(jsonb_agg(to_jsonb(mine)-'updated_at' order by updated_at desc,id),'[]'::jsonb)
  ) from mine
$$;
revoke all on function public.author_my_stats() from public,anon,authenticated;
grant execute on function public.author_my_stats() to authenticated;
drop function if exists public._author_odds(text[],numeric);
revoke all on function public.author_save(uuid,int,text,numeric,jsonb,text[]),public.author_submit(uuid,int),public.author_review(uuid,int,boolean,text),public.author_open(uuid,uuid,numeric),public.author_list(text,uuid) from public,anon,authenticated;
grant execute on function public.author_list(text,uuid) to anon,authenticated;
grant execute on function public.author_save(uuid,int,text,numeric,jsonb,text[]),public.author_submit(uuid,int),public.author_review(uuid,int,boolean,text),public.author_open(uuid,uuid,numeric) to authenticated;
-- Current and historical quotes use the same pricing function. Windows are (t - 30 days, t].
create or replace function public._author_quote(listed timestamptz, tick timestamptz, turnover numeric, openings numeric, market_total numeric)
returns numeric language sql immutable set search_path='' as $$
  select round(500*greatest(0,least(1,1-extract(epoch from (tick-listed))/2592000))
    + coalesce(.05*turnover*openings/nullif(market_total,0),0),2)
$$;

create or replace function public._author_market_quotes(tick timestamptz)
returns table(case_id uuid, value numeric) language sql stable set search_path='' as $$
  with activity as (
    select o.case_id,count(*) qty,sum(o.paid) turnover
    from public.author_openings o join public.author_cases a on a.id=o.case_id
    where a.status='published' and o.buyer<>a.owner_id and o.counts and o.opened_at>=a.market_since
      and o.opened_at>tick-interval '720 hours' and o.opened_at<=tick
    group by o.case_id
  ), market as (select sum(qty) total from activity)
  select a.id,public._author_quote(a.market_since,tick,coalesce(v.turnover,0),coalesce(v.qty,0),market.total)
  from public.author_cases a cross join market left join activity v on v.case_id=a.id
  where a.status='published' and a.market_since<=tick
$$;

drop function if exists public.author_market_list();
-- Биржа «как акции» (09.12): к цене добавлены цена сутки назад (prev), открытия другими игроками за сутки (opens),
-- 8 точек цены за неделю для мини-графика (spark), автор и дата выхода на биржу.
create or replace function public.author_market_list(p_search text default '',p_offset integer default 0) returns setof jsonb
language sql stable security definer set search_path='' as $$
  with page as (
    select a.*,q.value from public._author_market_quotes(statement_timestamp()) q join public.author_cases a on a.id=q.case_id
    where strpos(lower(a.title),lower(left(trim(coalesce(p_search,'')),60)))>0
    order by a.market_since desc,a.id limit 25 offset greatest(0,p_offset)
  ), day as (select * from public._author_market_quotes(statement_timestamp()-interval '24 hours')),
  spark as (
    select q.case_id,jsonb_agg(q.value order by g) pts
    from generate_series(0,7) g cross join lateral public._author_market_quotes(statement_timestamp()-interval '24 hours'*(7-g)) q
    where q.case_id in (select id from page) group by q.case_id
  ), opens as (
    select o.case_id,count(*) n from public.author_openings o join page p on p.id=o.case_id
    where o.buyer<>p.owner_id and o.counts and o.opened_at>statement_timestamp()-interval '24 hours' group by o.case_id
  )
  select jsonb_build_object('id',p.id,'title',p.title,'value',p.value,'prev',d.value,'opens',coalesce(o.n,0),'spark',coalesce(s.pts,'[]'),
    'since',p.market_since,'author',coalesce(pr.name,'Игрок'),'design',jsonb_build_object('preview',p.design->'preview'),'sold_at',p.sold_at)
  from page p left join day d on d.case_id=p.id left join spark s on s.case_id=p.id left join opens o on o.case_id=p.id
  left join public.profiles pr on pr.id=p.owner_id
  order by p.market_since desc,p.id
$$;

-- Верх биржи: бегущая строка (до 40 кейсов) и три блока — топ роста, топ падения за сутки, новые (по 5). Проданные сайту не показываем.
create or replace function public.author_market_tops() returns jsonb
language sql stable security definer set search_path='' as $$
  with d as (select * from public._author_market_quotes(statement_timestamp()-interval '24 hours')),
  r as (
    select a.id,a.title,q.value,a.market_since since,a.design->'preview' preview,
      case when d.value>0 then round((q.value-d.value)/d.value*100,2) end pct
    from public._author_market_quotes(statement_timestamp()) q join public.author_cases a on a.id=q.case_id
    left join d on d.case_id=a.id where a.sold_at is null
  )
  select jsonb_build_object(
    'ticker',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'title',title,'value',value,'pct',pct) order by since desc),'[]') from (select * from r order by since desc limit 40) x),
    'up',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'title',title,'value',value,'pct',pct,'preview',preview) order by pct desc),'[]') from (select * from r where pct>0 order by pct desc limit 5) x),
    'down',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'title',title,'value',value,'pct',pct,'preview',preview) order by pct),'[]') from (select * from r where pct<0 order by pct limit 5) x),
    'fresh',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'title',title,'value',value,'pct',pct,'preview',preview) order by since desc),'[]') from (select * from r order by since desc limit 5) x))
$$;

create or replace function public.author_market_chart(p_id uuid,p_period text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare a public.author_cases; hi timestamptz:=statement_timestamp(); lo timestamptz; span interval;
  bins int; points jsonb; duration_us numeric;
begin
  select * into a from public.author_cases where id=p_id and status='published' and market_since<=hi;
  if not found then raise exception 'Кейс ещё не торгуется на бирже'; end if;
  span:=case p_period when '7d' then interval '168 hours' when '30d' then interval '720 hours'
    when '90d' then interval '2160 hours' when '180d' then interval '4320 hours'
    when '1y' then interval '8760 hours' when 'all' then hi-a.market_since end;
  if span is null then raise exception 'Неизвестный период'; end if;
  lo:=greatest(a.market_since,a.history_since,hi-span);
  duration_us:=extract(epoch from (hi-lo))*1000000;
  bins:=least(120,greatest(1,ceil(extract(epoch from (hi-lo))/3600)));
  -- Each trade enters and exits the rolling window exactly once. Aggregate these
  -- changes before the running sums so a long chart needs only one ledger scan.
  with ticks as (
    select i,case when i=bins then hi else lo+interval '1 microsecond'*div(duration_us*i,bins)::float8 end at
    from generate_series(0,bins) i
  ), trades as (
    select o.opened_at,o.case_id=p_id target,o.paid
    from public.author_openings o join public.author_cases c on c.id=o.case_id
    where c.status='published' and o.buyer<>c.owner_id and o.counts and o.opened_at>=c.market_since
      and o.opened_at>lo-interval '720 hours' and o.opened_at<=hi
  ), changes as (
    select t.target,t.paid,e.sign,e.when_at,t.opened_at from trades t
    cross join lateral (values(t.opened_at,1),(t.opened_at+interval '720 hours',-1)) e(when_at,sign)
    where e.when_at<=hi
  ), buckets as (
    select case when c.when_at<=lo then 0 else ceil(extract(epoch from (c.when_at-lo))*1000000*bins/nullif(duration_us,0))::int end i,
      sum(sign) market,sum(case when target then sign else 0 end) qty,
      sum(case when target then sign*paid else 0 end) turnover,
      count(*) filter(where target and sign=1 and opened_at>=lo) volume
    from changes c group by 1
  ), series as (
    select t.i,t.at,coalesce(b.volume,0) volume,
      public._author_quote(a.market_since,t.at,sum(coalesce(b.turnover,0)) over w,
        sum(coalesce(b.qty,0)) over w,sum(coalesce(b.market,0)) over w) value
    from ticks t left join buckets b using(i) window w as (order by t.i)
  )
  select jsonb_agg(jsonb_build_object('at',at,'value',value,'volume',volume) order by i) into points from series;
  -- design целиком (09.12): карточка биржи показывает живой 3D-кейс (узор, покрытие, износ, наклейки)
  return jsonb_build_object('id',a.id,'title',a.title,'price',public._author_live_price(a.names),'design',a.design,
    'mine',coalesce(auth.uid()=a.owner_id,false),'sold_at',a.sold_at,'sale_price',a.sale_price,'points',points,
    'names',to_jsonb(a.names),'since',a.market_since,'author',(select coalesce(p.name,'Игрок') from public.profiles p where p.id=a.owner_id));
end $$;

create or replace function public.author_sell(p_id uuid,p_expected numeric) returns jsonb
language plpgsql security definer set search_path='' as $$
declare a public.author_cases; d jsonb; amount numeric; sale_time timestamptz;
begin
  d:=public._me();
  select * into a from public.author_cases where id=p_id and owner_id=auth.uid() and status='published' for update;
  if not found or a.sold_at is not null then raise exception 'Кейс недоступен для продажи'; end if;
  sale_time:=clock_timestamp();
  select q.value into amount from public._author_market_quotes(sale_time) q where q.case_id=p_id;
  if amount is null or amount<=0 or amount is distinct from p_expected then
    raise exception 'Цена выкупа изменилась. Проверьте сумму ещё раз';
  end if;
  update public.author_cases set sold_at=sale_time,sale_price=amount,updated_at=sale_time where id=p_id;
  d:=public._bal(d,amount); perform public._save(d);
  return jsonb_build_object('data',d,'amount',amount);
end $$;
revoke all on function public._author_quote(timestamptz,timestamptz,numeric,numeric,numeric), public._author_market_quotes(timestamptz),
  public.author_market_list(text,integer),public.author_market_tops(),public.author_market_chart(uuid,text),public.author_sell(uuid,numeric) from public,anon,authenticated;
grant execute on function public.author_market_list(text,integer),public.author_market_tops(),public.author_market_chart(uuid,text) to anon,authenticated;
grant execute on function public.author_sell(uuid,numeric) to authenticated;
-- ---------- Ставки на бирже «вырастет / упадёт» (09.12, решения владельца) ----------
-- Общий банк по кейсу и раунду: угадавшие делят ставки проигравших пропорционально своей ставке, сайт берёт 10% банка проигравших.
-- Раунды по расписанию: '1h' — каждый час, '24h' — сутки с 00:00 МСК. Ставка — всегда на СЛЕДУЮЩИЙ раунд, приём закрывается
-- за 5 мин (1h) / за 1 ч (24h) до его начала. Итог — цена выкупа (_author_market_quotes) в конце раунда против начала.
-- Ничья, кейс выкуплен сайтом до конца раунда или ставки только с одной стороны — всем возврат без комиссии.
-- Защита: автор не ставит на свой кейс; ставки только на кейсы с 10+ открытиями другими игроками за 7 дней; одна ставка игрока
-- на кейс за раунд; пока у игрока есть нерассчитанная ставка на кейс, его открытия этого кейса не двигают цену (author_openings.counts).
-- Расчёт — author_bets_settle(): вызывается при каждом просмотре/ставке; на сервере можно добавить pg_cron раз в 5 минут.
create table if not exists public.author_bets (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.author_cases(id) on delete cascade,
  uid uuid not null references public.profiles(id),
  span text not null check (span in ('1h','24h')),
  round_at timestamptz not null,
  side text not null check (side in ('up','down')),
  amount numeric not null check (amount between 10 and 5000),
  payout numeric, settled_at timestamptz, created_at timestamptz not null default now(),
  unique (case_id,uid,span,round_at)
);
create index if not exists author_bets_open on public.author_bets(round_at) where settled_at is null;
create index if not exists author_bets_uid on public.author_bets(uid,created_at desc);
create table if not exists public.author_bet_rounds (
  case_id uuid not null references public.author_cases(id) on delete cascade, span text not null, round_at timestamptz not null,
  p0 numeric, p1 numeric, result text not null, pool_up numeric not null, pool_down numeric not null, fee numeric not null,
  settled_at timestamptz not null default now(), primary key (case_id,span,round_at)
);
alter table public.author_bets enable row level security;
alter table public.author_bet_rounds enable row level security;
revoke all on public.author_bets,public.author_bet_rounds from public,anon,authenticated;

create or replace function public._author_span(p_span text) returns interval language sql immutable as $$
  select case p_span when '1h' then interval '1 hour' when '24h' then interval '24 hours' end $$;
create or replace function public._author_cutoff(p_span text) returns interval language sql immutable as $$
  select case p_span when '1h' then interval '5 minutes' when '24h' then interval '1 hour' end $$;
-- начало раунда, в котором лежит момент t
create or replace function public._author_round(p_span text,t timestamptz) returns timestamptz language sql stable as $$
  select case p_span when '1h' then date_trunc('hour',t)
    when '24h' then date_trunc('day',t at time zone 'Europe/Moscow') at time zone 'Europe/Moscow' end $$;
-- «живой» кейс: открытия другими игроками за 7 дней (только те, что двигают цену)
create or replace function public._author_bet_live(p_id uuid) returns int language sql stable set search_path='' as $$
  select count(*)::int from public.author_openings o join public.author_cases c on c.id=o.case_id
  where o.case_id=p_id and o.buyer<>c.owner_id and o.counts and o.opened_at>statement_timestamp()-interval '7 days' $$;
-- банк раунда и ставка текущего игрока
create or replace function public._author_pool(p_id uuid,p_span text,p_at timestamptz) returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object('up',coalesce(sum(amount) filter(where side='up'),0),'down',coalesce(sum(amount) filter(where side='down'),0),
    'bets',count(*),'my_side',max(side) filter(where uid=auth.uid()),'my_amount',max(amount) filter(where uid=auth.uid()))
  from public.author_bets where case_id=p_id and span=p_span and round_at=p_at $$;

create or replace function public.author_bets_settle() returns int
language plpgsql security definer set search_path='' as $$
declare r record; q0 numeric; q1 numeric; res text; up numeric; dn numeric; win numeric; lose numeric; fee numeric:=0; fin timestamptz; n int:=0;
begin
  for r in select b.case_id,b.span,b.round_at from public.author_bets b
      where b.settled_at is null and b.round_at+public._author_span(b.span)<=statement_timestamp()
      group by 1,2,3 order by 3 limit 200 loop
    perform pg_advisory_xact_lock(hashtext('author_bet:'||r.case_id||r.span||r.round_at));
    if not exists(select 1 from public.author_bets where case_id=r.case_id and span=r.span and round_at=r.round_at and settled_at is null) then continue; end if;
    fin:=r.round_at+public._author_span(r.span);
    select value into q0 from public._author_market_quotes(r.round_at) where case_id=r.case_id;
    select value into q1 from public._author_market_quotes(fin) where case_id=r.case_id;
    if exists(select 1 from public.author_cases where id=r.case_id and sold_at is not null and sold_at<fin) then q1:=null; end if;
    res:=case when q0 is null or q1 is null or q1=q0 then 'flat' when q1>q0 then 'up' else 'down' end;
    select coalesce(sum(amount) filter(where side='up'),0),coalesce(sum(amount) filter(where side='down'),0) into up,dn
      from public.author_bets where case_id=r.case_id and span=r.span and round_at=r.round_at;
    win:=case res when 'up' then up when 'down' then dn else 0 end; lose:=up+dn-win;
    if win=0 or lose=0 then   -- ничья или ставки только с одной стороны — возврат
      fee:=0;
      update public.author_bets set payout=amount,settled_at=statement_timestamp()
        where case_id=r.case_id and span=r.span and round_at=r.round_at;
    else
      fee:=round(lose*.1,2);
      update public.author_bets set payout=case when side=res then round(amount+(lose-fee)*amount/win,2) else 0 end,settled_at=statement_timestamp()
        where case_id=r.case_id and span=r.span and round_at=r.round_at;
    end if;
    update public.profiles p set data=public._bal(p.data,x.s),updated_at=now()
      from (select uid,sum(payout) s from public.author_bets where case_id=r.case_id and span=r.span and round_at=r.round_at and payout>0 group by uid) x
      where p.id=x.uid;
    insert into public.author_bet_rounds(case_id,span,round_at,p0,p1,result,pool_up,pool_down,fee)
      values(r.case_id,r.span,r.round_at,q0,q1,res,up,dn,fee) on conflict do nothing;
    n:=n+1;
  end loop;
  return n;
end $$;

-- всё для панели ставок в карточке биржи: раунды 1h/24h (следующий — приём ставок, текущий — идёт), прошлый итог, мои ставки
create or replace function public.author_bets_view(p_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare res jsonb:='{}'; s text; cur timestamptz; nxt timestamptz; a public.author_cases;
begin
  perform public.author_bets_settle();
  select * into a from public.author_cases where id=p_id and status='published';
  if not found then raise exception 'Кейс не найден'; end if;
  foreach s in array array['1h','24h'] loop
    cur:=public._author_round(s,statement_timestamp()); nxt:=cur+public._author_span(s);
    res:=res||jsonb_build_object(s,jsonb_build_object(
      'next',jsonb_build_object('at',nxt,'closes',nxt-public._author_cutoff(s),'ends',nxt+public._author_span(s))||public._author_pool(p_id,s,nxt),
      'cur',jsonb_build_object('at',cur,'ends',nxt,'p0',(select q.value from public._author_market_quotes(cur) q where q.case_id=p_id))||public._author_pool(p_id,s,cur),
      'last',(select jsonb_build_object('at',r.round_at,'result',r.result,'p0',r.p0,'p1',r.p1,'up',r.pool_up,'down',r.pool_down)
              from public.author_bet_rounds r where r.case_id=p_id and r.span=s order by r.round_at desc limit 1)));
  end loop;
  return jsonb_build_object('rounds',res,'live',public._author_bet_live(p_id),'need',10,'fee',.1,'min',10,'max',5000,
    'author',coalesce(a.owner_id=auth.uid(),false),'open',a.sold_at is null,'now',statement_timestamp(),
    'dep',coalesce((select coalesce((p.data->'stats'->>'dep')::numeric,0)>0 from public.profiles p where p.id=auth.uid()),false),
    'mine',(select coalesce(jsonb_agg(jsonb_build_object('span',x.span,'at',x.round_at,'side',x.side,'amount',x.amount,'payout',x.payout,'settled',x.settled_at is not null) order by x.round_at desc,x.span),'[]'::jsonb)
            from (select * from public.author_bets b where b.case_id=p_id and b.uid=auth.uid() order by b.round_at desc limit 8) x));
end $$;

create or replace function public.author_bet(p_id uuid,p_span text,p_side text,p_amount numeric) returns jsonb
language plpgsql security definer set search_path='' as $$
declare d jsonb; a public.author_cases; nxt timestamptz; amt numeric:=round(coalesce(p_amount,0),2);
begin
  perform public.author_bets_settle();
  d:=public._me();
  -- участвовать в бирже могут только игроки, которые хоть раз реально пополняли баланс (stats.dep — пополнения через кассу; владелец 09.12)
  if coalesce((d->'stats'->>'dep')::numeric,0)<=0 then raise exception 'Прогнозы доступны после пополнения баланса'; end if;
  if p_span is null or p_span not in ('1h','24h') or p_side is null or p_side not in ('up','down') then raise exception 'Неверная ставка'; end if;
  if amt<10 or amt>5000 then raise exception 'Ставка — от 10 до 5000 ₽'; end if;
  select * into a from public.author_cases where id=p_id and status='published' and sold_at is null for share;
  if not found then raise exception 'Ставки на этот кейс не принимаются'; end if;
  if a.owner_id=auth.uid() then raise exception 'На свой кейс ставить нельзя'; end if;
  if public._author_bet_live(p_id)<10 then raise exception 'Ставки открываются, когда у кейса 10+ открытий за неделю'; end if;
  nxt:=public._author_round(p_span,statement_timestamp())+public._author_span(p_span);
  if statement_timestamp()>=nxt-public._author_cutoff(p_span) then raise exception 'Приём ставок на этот раунд закрыт — подождите следующий'; end if;
  if coalesce((d->>'balance')::numeric,0)<amt then raise exception 'Недостаточно средств на балансе'; end if;
  insert into public.author_bets(case_id,uid,span,round_at,side,amount) values(p_id,auth.uid(),p_span,nxt,p_side,amt)
    on conflict (case_id,uid,span,round_at) do nothing;
  if not found then raise exception 'Вы уже поставили на этот раунд'; end if;
  d:=public._bal(d,-amt); perform public._save(d);
  return jsonb_build_object('data',d)||public.author_bets_view(p_id);
end $$;

revoke all on function public._author_span(text),public._author_cutoff(text),public._author_round(text,timestamptz),public._author_bet_live(uuid),
  public._author_pool(uuid,text,timestamptz),public.author_bets_settle(),public.author_bets_view(uuid),public.author_bet(uuid,text,text,numeric) from public,anon,authenticated;
grant execute on function public.author_bets_view(uuid) to anon,authenticated;
grant execute on function public.author_bet(uuid,text,text,numeric) to authenticated;

-- Обновить снимок кейса для витрины (09.12, кнопка «Обновить снимки» в модерации): только модератор (право «Витрина» / владелец);
-- меняет только design.preview (jpeg), опубликованным и ожидающим модерации; ревизию не трогает.
create or replace function public.author_set_preview(p_id uuid,p_preview text) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  if not public.has_perm('shop') then raise exception 'Нет прав на модерацию'; end if;
  if coalesce(p_preview,'') !~ '^data:image/jpeg;base64,[A-Za-z0-9+/=]+$' or octet_length(p_preview)>400000 then raise exception 'Неверный снимок'; end if;
  update public.author_cases set design=jsonb_set(design,'{preview}',to_jsonb(p_preview)) where id=p_id and status in ('published','pending');
  return found;
end $$;
revoke all on function public.author_set_preview(uuid,text) from public,anon,authenticated;
grant execute on function public.author_set_preview(uuid,text) to authenticated;

commit;
