-- Email the project manager when a signed-in TradeDesk user assigns them to a job.
-- Off switch: update email_config set active = false where purpose = 'pm_assigned';

insert into public.email_config (purpose, from_address, from_name, active)
values ('pm_assigned', 'tradedesk@renewhomeext.com', 'TradeDesk', true)
on conflict (purpose) do nothing;

alter table public.assignees add column if not exists notify_email text;
comment on column public.assignees.notify_email is
  'Where assignment emails go for this person instead of their login email. Used for people with no TradeDesk login (e.g. Chelsea -> info@renewestimate.com). The subject still names them.';

update public.assignees set notify_email = 'info@renewestimate.com'
where role = 'project_manager' and name = 'Chelsea' and user_id is null and notify_email is null;

create or replace function public.pm_assigned_payload(p_job uuid, p_assignee uuid, p_by uuid)
returns jsonb language sql stable security definer set search_path to 'public'
as $$
  select jsonb_build_object(
    'job_number', j.number,
    'project_ref', nullif(j.ghl_project_display_id, ''),
    'customer_name', j.customer_name,
    'customer_address', nullif(j.customer_address, ''),
    'contract_amount', j.contract_amount,
    'stage', coalesce(st.label, j.stage),
    'trades', j.trades,
    'pm_name', a.name,
    'shared_inbox', nullif(trim(a.notify_email), '') is not null,
    'sent_to', nullif(trim(a.notify_email), ''),
    'assigned_by', coalesce(
      (select s.name from assignees s where s.user_id = p_by order by s.active desc limit 1),
      (select u.raw_user_meta_data->>'full_name' from auth.users u where u.id = p_by),
      (select u.email from auth.users u where u.id = p_by)),
    'assigned_at', now(),
    'app_url', 'https://www.renewhomeext.com')
  from jobs j
  join assignees a on a.id = p_assignee
  left join job_stages st on st.key = j.stage
  where j.id = p_job
$$;
revoke all on function public.pm_assigned_payload(uuid, uuid, uuid) from public, anon, authenticated;

create or replace function public.notify_pm_assigned()
returns trigger language plpgsql security definer set search_path to 'public'
as $$
declare
  v_by uuid := auth.uid();
  v_user uuid;
  v_override text;
  v_to text;
begin
  if new.role <> 'project_manager' then return null; end if;
  if v_by is null then return null; end if;
  if tg_op = 'UPDATE' and (new.assignee_id, new.role) is not distinct from (old.assignee_id, old.role) then
    return null;
  end if;
  if not exists (select 1 from email_config where purpose = 'pm_assigned' and active) then return null; end if;

  select a.user_id, nullif(trim(a.notify_email), '') into v_user, v_override
  from assignees a where a.id = new.assignee_id;

  if v_user is not null and v_user = v_by then return null; end if;

  v_to := coalesce(v_override, (select nullif(trim(u.email), '') from auth.users u where u.id = v_user));
  if v_to is null then return null; end if;

  if exists (select 1 from email_outbound o where o.purpose = 'pm_assigned' and o.job_id = new.job_id
             and o.status = 'pending' and o.to_addresses = array[v_to]
             and o.payload->>'pm_name' = (select name from assignees where id = new.assignee_id)) then
    return null;
  end if;

  insert into email_outbound (purpose, job_id, to_addresses, payload)
  values ('pm_assigned', new.job_id, array[v_to], pm_assigned_payload(new.job_id, new.assignee_id, v_by));

  perform kick_email_outbound();
  return null;
exception when others then
  raise warning 'notify_pm_assigned: %', sqlerrm;
  return null;
end $$;
revoke all on function public.notify_pm_assigned() from public, anon, authenticated;

drop trigger if exists job_assignments_notify_pm on public.job_assignments;
create trigger job_assignments_notify_pm
  after insert or update of assignee_id, role on public.job_assignments
  for each row execute function public.notify_pm_assigned();
