-- When a signed-in TradeDesk user assigns a project manager, make that PM the
-- assigned user on the job's GHL contact.
--
-- The trigger only queues; the ghl-outbound edge function does the write, confirms it
-- and retries. Kept apart from ghl_outbound because that table is about opportunities.
-- The latest assignment wins, including when one contact has several jobs. Removing a
-- PM changes nothing in GHL.
--
-- Off switch: alter table public.job_assignments disable trigger job_assignments_ghl_contact_owner;

alter table public.assignees add column if not exists ghl_user_id text;
comment on column public.assignees.ghl_user_id is
  'GHL user for this person when they have no TradeDesk login to match on (e.g. Chelsea). Wins over the login''s link.';

update public.assignees a set ghl_user_id = u.ghl_user_id
from public.ghl_users u
where a.role = 'project_manager' and a.name = 'Chelsea' and a.user_id is null and a.ghl_user_id is null
  and u.name = 'Chelsea Stover' and not u.deleted;

create table if not exists public.ghl_contact_owner_queue (
  id           uuid primary key default gen_random_uuid(),
  job_id       uuid not null references public.jobs(id) on delete cascade,
  contact_id   text not null,
  ghl_user_id  text,
  pm_name      text,
  status       text not null default 'pending' check (status in ('pending', 'sent', 'skipped', 'failed')),
  attempts     integer not null default 0,
  last_error   text,
  note         text,
  created_at   timestamptz not null default now(),
  sent_at      timestamptz
);
comment on table public.ghl_contact_owner_queue is
  'Project manager assignments to write to GHL as the contact''s assigned user. Drained by the ghl-outbound edge function.';
-- One waiting write per contact: a newer assignment replaces it.
create unique index if not exists ghl_contact_owner_queue_pending_uniq
  on public.ghl_contact_owner_queue (contact_id) where status = 'pending';

alter table public.ghl_contact_owner_queue enable row level security;
revoke all on public.ghl_contact_owner_queue from anon, authenticated;
grant select on public.ghl_contact_owner_queue to authenticated;
grant all on public.ghl_contact_owner_queue to service_role;
create policy ghl_contact_owner_queue_read on public.ghl_contact_owner_queue
  for select to authenticated using (public.is_admin());

-- The GHL user for an assignee: set by hand, else linked to their login, else same email.
create or replace function public.assignee_ghl_user(p_assignee uuid)
returns text language sql stable security definer set search_path to 'public'
as $$
  select u.ghl_user_id
  from assignees a
  left join ghl_user_links l on l.user_id = a.user_id
  left join auth.users au on au.id = a.user_id
  join ghl_users u on not u.deleted and (
       u.ghl_user_id = nullif(trim(a.ghl_user_id), '')
    or u.ghl_user_id = l.ghl_user_id
    or lower(u.email) = lower(au.email))
  where a.id = p_assignee
  order by (u.ghl_user_id = nullif(trim(a.ghl_user_id), '')) desc nulls last,
           (u.ghl_user_id = l.ghl_user_id) desc nulls last
  limit 1
$$;
revoke all on function public.assignee_ghl_user(uuid) from public, anon, authenticated;

create or replace function public.queue_ghl_contact_owner()
returns trigger language plpgsql security definer set search_path to 'public'
as $$
declare
  v_contact text;
  v_user text;
  v_name text;
begin
  if new.role <> 'project_manager' then return null; end if;
  if auth.uid() is null then return null; end if;
  if tg_op = 'UPDATE' and (new.assignee_id, new.role) is not distinct from (old.assignee_id, old.role) then
    return null;
  end if;

  select nullif(trim(ghl_contact_id), '') into v_contact from jobs where id = new.job_id;
  if v_contact is null then return null; end if;

  select name into v_name from assignees where id = new.assignee_id;
  v_user := assignee_ghl_user(new.assignee_id);

  if v_user is null then
    -- An earlier PM's write that is still waiting must not land after this assignment.
    update ghl_contact_owner_queue set status = 'skipped', note = 'replaced by a newer assignment'
     where contact_id = v_contact and status = 'pending';
    insert into ghl_contact_owner_queue (job_id, contact_id, pm_name, status, note)
    values (new.job_id, v_contact, v_name, 'skipped', 'no GHL user matches this project manager');
    return null;
  end if;

  insert into ghl_contact_owner_queue (job_id, contact_id, ghl_user_id, pm_name)
  values (new.job_id, v_contact, v_user, v_name)
  on conflict (contact_id) where status = 'pending'
  do update set job_id = excluded.job_id, ghl_user_id = excluded.ghl_user_id, pm_name = excluded.pm_name,
                attempts = 0, last_error = null, created_at = now();

  perform kick_ghl_outbound();
  return null;
exception when others then
  -- Assigning the PM must never fail because of GHL.
  raise warning 'queue_ghl_contact_owner: %', sqlerrm;
  return null;
end $$;
revoke all on function public.queue_ghl_contact_owner() from public, anon, authenticated;

create or replace trigger job_assignments_ghl_contact_owner
  after insert or update of assignee_id, role on public.job_assignments
  for each row execute function public.queue_ghl_contact_owner();
