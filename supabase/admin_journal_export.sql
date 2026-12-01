-- One database snapshot for the workbook, independent of the selected player and page.
create or replace function public.admin_action_journal_export()
returns jsonb language plpgsql stable security definer set search_path = pg_catalog as $$
begin
  if not coalesce(public.is_admin(), false) then raise exception 'forbidden'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object(
      'at', e.at, 'pid', p.pid, 'name', p.name, 'action', e.action, 'details', e.details
    ) order by e.at desc, e.id desc), '[]'::jsonb)
    from action_journal.events e left join public.profiles p on p.id=e.uid
    where e.at > statement_timestamp() - interval '48 hours' and e.at <= statement_timestamp());
end $$;
revoke all on function public.admin_action_journal_export() from public, anon;
grant execute on function public.admin_action_journal_export() to authenticated;
