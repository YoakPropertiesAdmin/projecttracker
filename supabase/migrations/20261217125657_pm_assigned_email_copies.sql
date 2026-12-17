-- PM assignment emails: also copy named teammates.
-- Kenny Pelfrey's assignments copy Sarah Bellet; Sean Kadilak's copy Chelsea (info@renewestimate.com).
-- Each copy goes to that person's notify_email, else their login email. The assigner's own address is dropped.

alter table public.assignees add column if not exists notify_also uuid[] not null default '{}';
comment on column public.assignees.notify_also is
  'Other assignees (by id) who get a copy of this person''s assignment emails, sent to their notify_email or login email.';

update public.assignees k set notify_also = array[s.id]
from public.assignees s
where k.role = 'project_manager' and k.name = 'Kenny Pelfrey'
  and s.role = 'project_manager' and s.name = 'Sarah Bellet';

update public.assignees k set notify_also = array[s.id]
from public.assignees s
where k.role = 'project_manager' and k.name = 'Sean Kadilak'
  and s.role = 'project_manager' and s.name = 'Chelsea';

create or replace function public.assignee_email(p_assignee uuid)
returns text language sql stable security definer set search_path to 'public'
as $$
  select coalesce(nullif(trim(a.notify_email), ''),
                  (select nullif(trim(u.email), '') from auth.users u where u.id = a.user_id))
  from assignees a where a.id = p_assignee
$$;
revoke all on function public.assignee_email(uuid) from public, anon, authenticated;

create or replace function public.notify_pm_assigned()
returns trigger language plpgsql security definer set search_path to 'public'
as $$
declare
  v_by uuid := auth.uid();
  v_by_email text;
  v_user uuid;
  v_also uuid[];
  v_to text[];
begin
  if new.role <> 'project_manager' then return null; end if;
  if v_by is null then return null; end if;
  if tg_op = 'UPDATE' and (new.assignee_id, new.role) is not distinct from (old.assignee_id, old.role) then
    return null;
  end if;
  if not exists (select 1 from email_config where purpose = 'pm_assigned' and active) then return null; end if;

  select a.user_id, a.notify_also into v_user, v_also from assignees a where a.id = new.assignee_id;
  select lower(u.email) into v_by_email from auth.users u where u.id = v_by;

  -- The PM first, then their copies; drop blanks, repeats and the assigner's own address.
  select array_agg(e order by ord) into v_to
  from (
    select distinct on (lower(e)) e, ord
    from (
      select case when v_user is not null and v_user = v_by then null
                  else assignee_email(new.assignee_id) end as e, 0::bigint as ord
      union all
      select assignee_email(x.id), x.n
      from unnest(coalesce(v_also, '{}')) with ordinality as x(id, n)
    ) r
    where e is not null and lower(e) is distinct from v_by_email
    order by lower(e), ord
  ) d;

  if v_to is null or cardinality(v_to) = 0 then return null; end if;

  if exists (select 1 from email_outbound o where o.purpose = 'pm_assigned' and o.job_id = new.job_id
             and o.status = 'pending' and o.to_addresses = v_to
             and o.payload->>'pm_name' = (select name from assignees where id = new.assignee_id)) then
    return null;
  end if;

  insert into email_outbound (purpose, job_id, to_addresses, payload)
  values ('pm_assigned', new.job_id, v_to, pm_assigned_payload(new.job_id, new.assignee_id, v_by));

  perform kick_email_outbound();
  return null;
exception when others then
  raise warning 'notify_pm_assigned: %', sqlerrm;
  return null;
end $$;
revoke all on function public.notify_pm_assigned() from public, anon, authenticated;
