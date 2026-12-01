create table action_journal.registration_ips (
  uid uuid primary key references auth.users(id) on delete cascade,
  ip inet not null
);
alter table action_journal.registration_ips enable row level security;

create function public.save_registration_ip(p_uid uuid, p_ip inet) returns void
language sql security definer set search_path=pg_catalog as $$
  insert into action_journal.registration_ips(uid,ip) values(p_uid,p_ip)
  on conflict (uid) do nothing
$$;
revoke all on function public.save_registration_ip(uuid,inet) from public,anon,authenticated;
grant execute on function public.save_registration_ip(uuid,inet) to service_role;

create view action_journal.player_ips as
select p.id,p.pid,host(i.ip) registration_ip,host(s.ip) session_ip
from public.profiles p left join action_journal.registration_ips i on i.uid=p.id
left join lateral (select ip from auth.sessions where user_id=p.id and ip is not null
  order by created_at desc,id desc limit 1) s on true;

create function public.admin_journal_player_ip(p_pid bigint) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
begin
  if not coalesce(public.is_admin(),false) then raise exception 'forbidden'; end if;
  return (select jsonb_build_object('registration_ip',registration_ip,'session_ip',session_ip)
    from action_journal.player_ips where pid=p_pid);
end $$;
revoke all on function public.admin_journal_player_ip(bigint) from public,anon;
grant execute on function public.admin_journal_player_ip(bigint) to authenticated;

create or replace function public.admin_action_journal_export()
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
begin
  if not coalesce(public.is_admin(),false) then raise exception 'forbidden'; end if;
  return (with players as materialized (
    select i.id,i.pid,p.name,i.registration_ip,i.session_ip
    from action_journal.player_ips i join public.profiles p on p.id=i.id
  ) select coalesce(jsonb_agg(jsonb_build_object(
      'at',e.at,'pid',p.pid,'name',p.name,'action',e.action,'details',e.details,
      'registration_ip',p.registration_ip,'session_ip',p.session_ip
    ) order by e.at desc,e.id desc),'[]'::jsonb)
    from action_journal.events e left join players p on p.id=e.uid
    where e.at>statement_timestamp()-interval '48 hours' and e.at<=statement_timestamp());
end $$;
