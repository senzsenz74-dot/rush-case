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

alter table public.author_cases enable row level security;
alter table public.author_openings enable row level security;
revoke all on public.author_cases,public.author_openings from public,anon,authenticated;

create or replace function public.author_save(p_id uuid,p_revision int,p_title text,p_price numeric,p_design jsonb,p_names text[])
returns int language plpgsql security definer set search_path = '' as $$
declare rev int; sticker jsonb;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if p_id is null or p_title is null or length(p_title)>60 or p_price is null or p_price not between 0 and 100000000 or round(p_price,2)<>p_price
    or p_names is null or cardinality(p_names)>100 or exists(select from unnest(p_names) n where n is null or length(n)>240)
    or p_design is null or jsonb_typeof(p_design)<>'object' or octet_length(p_design::text)>1050000
    or coalesce(p_design->>'color','') !~ '^#[0-9a-fA-F]{6}$' or jsonb_typeof(p_design->'stickers') is distinct from 'array'
    then raise exception 'Проверьте параметры черновика'; end if;
  if jsonb_array_length(p_design->'stickers')>6 or coalesce(p_design->>'preview','') !~ '^(|data:image/jpeg;base64,[A-Za-z0-9+/=]+)$' then raise exception 'Проверьте оформление'; end if;
  for sticker in select value from jsonb_array_elements(p_design->'stickers') loop
    if coalesce(sticker->>'image','') !~ '^data:image/jpeg;base64,[A-Za-z0-9+/=]+$'
      or (sticker ? 'scale' and (jsonb_typeof(sticker->'scale') <> 'number' or (sticker->>'scale')::numeric not between .25 and 3))
      or coalesce(sticker->>'face','') not in ('front','back','left','right','top','bottom')
      or coalesce((sticker->>'u')::numeric,-1) not between 0 and 1 or coalesce((sticker->>'v')::numeric,-1) not between 0 and 1
      then raise exception 'Проверьте расположение фотографии'; end if;
  end loop;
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

-- Equal probability if affordable. Otherwise mix uniform draws with the cheapest
-- tier. Integer tickets rounded down on the uniform component keep EV within budget.
create or replace function public._author_odds(names text[],price numeric) returns jsonb
language plpgsql stable set search_path='' as $$
declare lo numeric; price_sum numeric; cnt int; cheapest int; base numeric; tickets constant numeric:=1000000000000;
begin
  select count(*),min(c.p),sum(c.p) into cnt,lo,price_sum from public.catalog c
    where c.n=any(names) and c.p>0 and c.c not in ('cash','pass','gift');
  if cnt=0 or cnt<>cardinality(names) then raise exception 'Проверьте выбранные предметы'; end if;
  select count(*) into cheapest from public.catalog c where c.n=any(names) and c.p=lo;
  if lo>price*.76 or (lo=price*.76 and cheapest<cnt) then raise exception 'Добавьте более дешёвый предмет или повысьте цену открытия'; end if;
  base:=case when price_sum<=cnt*price*.76 then tickets else div(tickets*cnt*(price*.76-lo),price_sum-cnt*lo) end;
  if base<1 then raise exception 'Добавьте более дешёвый предмет или повысьте цену открытия'; end if;
  return (select jsonb_agg(jsonb_build_object('name',c.n,'price',c.p,'w',base*cheapest+
    case when c.p=lo then (tickets-base)*cnt else 0 end) order by c.n) from public.catalog c where c.n=any(names));
end $$;

create or replace function public.author_submit(p_id uuid,p_revision int) returns jsonb
language plpgsql security definer set search_path='' as $$
declare a public.author_cases; d jsonb; odds jsonb;
begin
  select * into strict a from public.author_cases where id=p_id and owner_id=auth.uid() for update;
  if a.status<>'draft' or a.revision is distinct from p_revision then raise exception 'Кейс уже отправлен или изменён'; end if;
  if a.price<=0 or a.title='' then raise exception 'Укажите название и цену'; end if;
  odds:=public._author_odds(a.names,a.price);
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
    if public._author_odds(a.names,a.price)<>a.reviewed_odds then raise exception 'Цены изменились. Верните кейс автору на проверку'; end if;
  else
    update public.profiles set data=public._bal(public._norm(data),500),updated_at=now() where id=a.owner_id;
  end if;
  update public.author_cases set status=case when p_approve then 'published' else 'draft' end,
    reason=case when p_approve then '' else left(coalesce(p_reason,''),300) end, revision=revision+1,updated_at=now() where id=p_id;
  return true;
end $$;

create or replace function public.author_list(p_scope text,p_id uuid default null) returns setof jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('id',id,'title',title,'price',price,'names',names,'status',status,'revision',revision,
    'design',case when p_id is null then jsonb_build_object('preview',design->'preview') else design end,
    'reason',case when owner_id=auth.uid() then reason else '' end)
    || case when p_scope='review' then jsonb_build_object('odds',reviewed_odds) else '{}'::jsonb end
  from public.author_cases where (p_id is null or id=p_id) and
    ((p_scope='public' and status='published') or (p_scope='mine' and owner_id=auth.uid()) or
     (p_scope='review' and status='pending' and public.has_perm('shop'))) order by updated_at desc
$$;

create or replace function public.author_open(p_id uuid,p_request uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare a public.author_cases; d jsonb; prev public.author_openings; odds jsonb; draw numeric; total numeric; entropy text; space constant numeric:=1152921504606846976; part jsonb; item text; fee numeric:=0;
begin
  d:=public._me();
  select * into prev from public.author_openings where buyer=auth.uid() and request_id=p_request;
  if found then
    if prev.case_id<>p_id then raise exception 'Неверный номер открытия'; end if;
    return jsonb_build_object('data',d,'item',prev.item);
  end if;
  select * into strict a from public.author_cases where id=p_id and status='published';
  if (d->>'balance')::numeric<a.price then raise exception 'not enough balance'; end if;
  -- Lock current prices through issuance, including any concurrent catalog refresh.
  perform 1 from public.catalog where n=any(a.names) order by n for share;
  begin
    odds:=public._author_odds(a.names,a.price);
  exception when raise_exception then
    raise exception 'Открытие временно недоступно после обновления цен';
  end;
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
  if auth.uid()<>a.owner_id then
    fee:=round(a.price*.05,2);
    insert into public.ref_users(uid,bal,earned) values(a.owner_id,fee,fee) on conflict(uid) do update
      set bal=public.ref_users.bal+excluded.bal,earned=public.ref_users.earned+excluded.earned,updated_at=now();
  end if;
  insert into public.author_openings(buyer,request_id,case_id,item,fee,paid)
    values(auth.uid(),p_request,p_id,item,fee,a.price);
  perform public._ev('open',a.price,(part->>'price')::numeric,1,'author-'||a.id);
  return jsonb_build_object('data',d,'item',item);
end $$;
create or replace function public.author_my_stats() returns jsonb
language sql stable security definer set search_path='' as $$
  with mine as (
    select a.id,a.title,a.status,a.updated_at,count(o.case_id) as opens,
           coalesce(sum(o.paid),0) as spent,coalesce(sum(o.fee),0) as earned
    from public.author_cases a left join public.author_openings o on o.case_id=a.id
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
revoke all on function public._author_odds(text[],numeric), public.author_save(uuid,int,text,numeric,jsonb,text[]),public.author_submit(uuid,int),public.author_review(uuid,int,boolean,text),public.author_open(uuid,uuid),public.author_list(text,uuid) from public,anon,authenticated;
grant execute on function public.author_list(text,uuid) to anon,authenticated;
grant execute on function public.author_save(uuid,int,text,numeric,jsonb,text[]),public.author_submit(uuid,int),public.author_review(uuid,int,boolean,text),public.author_open(uuid,uuid) to authenticated;
commit;
