-- Job address is TradeDesk's once the job exists (2026-11-30).
-- Admins edit it on the job card. GHL only fills an address that is still
-- blank; it never overwrites one. A TradeDesk edit still goes out to the GHL
-- Jobs/Projects records through jobs_ghl_object_upd.
--
-- Patches the one line in each GHL inbound function that wrote the address,
-- in place, so the rest of each function stays exactly as it is live.
do $$
declare
  fn  regprocedure;
  d   text;
  n   text;
  old text;
  new text;
begin
  -- 1. Opportunity webhook + sweep path.
  fn  := 'public.ghl_sync_opportunities_core(jsonb,uuid,boolean,boolean)'::regprocedure;
  old := $o$customer_address = coalesce(nullif(r ->> 'address', ''), customer_address),$o$;
  new := $n$/* TradeDesk owns the address once the job exists: GHL only fills a blank one. */
        customer_address = case when coalesce(btrim(customer_address), '') = ''
                                then coalesce(nullif(r ->> 'address', ''), customer_address)
                                else customer_address end,$n$;
  d := pg_get_functiondef(fn);
  n := replace(d, old, new);
  if n = d then raise exception 'address line not found in %', fn; end if;
  execute n;

  -- 2. Legacy inbound mapper (no longer called by an edge function; kept consistent).
  fn  := 'public.map_ghl_inbound(uuid)'::regprocedure;
  old := $o$customer_address = coalesce(public.ghl_text(p, 'opportunity address'), customer_address),$o$;
  new := $n$customer_address = case when coalesce(btrim(customer_address), '') = ''
                                then coalesce(public.ghl_text(p, 'opportunity address'), customer_address)
                                else customer_address end,$n$;
  d := pg_get_functiondef(fn);
  n := replace(d, old, new);
  if n = d then raise exception 'address line not found in %', fn; end if;
  execute n;
end $$;
