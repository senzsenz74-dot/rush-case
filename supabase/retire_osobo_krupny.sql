-- Disable the two retired cases without deleting their server data.
begin;

insert into public.case_settings (id, disabled)
values ('osobo-krupny', true), ('osobo-krupny-white', true)
on conflict (id) do update set disabled = excluded.disabled, updated_at = now();

update public.site_cfg
set v = 'false'::jsonb, updated_at = now()
where k = 'special_cases_ready' and v is distinct from 'false'::jsonb;

commit;
