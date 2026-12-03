-- MainstreetAI rep app: "Leads", a list of every business a rep added, and editing one (name, kind, address,
-- phone, website). A rep edits only a lead they added, and not once it is Won. Changing the address moves the pin
-- (and the zone and city it falls in). Every edit is already logged: the audit_edit trigger on ms_businesses writes
-- who changed what, before and after, to audit_log.

-- Won: no more edits by the rep (an admin changes it).
create or replace function public.ms_lead_locked(p_business uuid) returns boolean
language sql stable security definer set search_path to 'public' as $function$
  select exists (select 1 from ms_meetings m where m.business_id = p_business and m.status = 'closed')
      or coalesce((select (ms_biz_state(b.id, b.lead_campaign) ->> 'stage') = 'won' from ms_businesses b
                    where b.id = p_business and b.lead_campaign is not null), false)
$function$;

-- The rep's own leads, newest first: the same ones that show on their map with a teal ring.
create or replace function public.ms_rep_leads() returns jsonb
language plpgsql stable security definer set search_path to 'public' as $function$
begin
  if not ms_is_rep() then raise exception 'Not allowed'; end if;
  return coalesce((
    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
             'id', b.id, 'name', b.name, 'address', b.address, 'lat', round(b.lat::numeric, 5), 'lng', round(b.lng::numeric, 5),
             'kind', b.kind, 'phone', b.phone, 'website', b.website,
             'campaign_id', b.lead_campaign, 'campaign', c.name, 'color', c.color, 'zone', z.name, 'added_at', b.added_at,
             'state', ms_pin_state2(l.outcome, l.resolution, l.deal, l.at, c.retry_days),
             'stage', ms_biz_state(b.id, b.lead_campaign) ->> 'stage',
             'last_at', l.at, 'follow_up_at', l.follow_up_at, 'visits', l.visits,
             'by', ms_biz_owner(b.id, b.lead_campaign, auth.uid()),
             'locked', case when ms_lead_locked(b.id) then true end))
           order by b.added_at desc nulls last, b.name)
      from ms_businesses b
      join ms_campaigns c on c.id = b.lead_campaign and c.is_active
      left join ms_zones z on z.id = b.zone_id
      left join ms_rep_latest_all(auth.uid()) l on l.business_id = b.id and l.campaign_id = b.lead_campaign
     where b.added_by = auth.uid() and b.status <> 'closed' and b.do_not_knock is null
       and coalesce(b.lead_status, 'new') not in ('merged', 'removed')), '[]'::jsonb);
end $function$;

-- Edit a lead the rep added. p_lat / p_lng: where it is now, when the address changed (left out = the pin stays).
create or replace function public.ms_rep_update_lead(p_business uuid, p_name text, p_kind text, p_address text,
  p_lat double precision default null, p_lng double precision default null, p_phone text default null, p_website text default null)
returns jsonb
language plpgsql security definer set search_path to 'public' as $function$
declare b ms_businesses; v_pt geometry; v_moved boolean := false; v_zone ms_zones; v_city uuid; v_dupe text;
  v_name text := nullif(left(trim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')), 120), '');
begin
  if not ms_is_rep() then raise exception 'Not allowed'; end if;
  select * into b from ms_businesses where id = p_business for update;
  if b.id is null or b.added_by is distinct from auth.uid() or b.status = 'closed' or b.do_not_knock is not null
     or coalesce(b.lead_status, 'new') in ('merged', 'removed') then
    raise exception 'You can only edit a lead you added';
  end if;
  if ms_lead_locked(b.id) then raise exception 'This one is Won, so it’s locked. Ask your manager to change it.'; end if;
  if v_name is null then raise exception 'What’s the business called?'; end if;
  if p_kind is null or not (p_kind = any (ms_business_kinds())) then raise exception 'Pick what kind of business it is'; end if;
  if (p_lat is null) <> (p_lng is null) or p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'Where is it? Look up the address again.';
  end if;
  v_pt := b.geom;
  if p_lat is not null then
    v_pt := ST_SetSRID(ST_MakePoint(p_lng, p_lat), 4326);
    v_moved := ST_Distance(v_pt::geography, b.geom::geography) > 2;
    if not v_moved then v_pt := b.geom; end if;
  end if;
  -- renamed or moved onto a business that is already being worked: don't make a second one
  if v_moved or ms_name_norm(v_name) is distinct from b.name_norm then
    select o.name into v_dupe from ms_businesses o
     where o.id <> b.id and o.status <> 'closed' and o.name_norm = ms_name_norm(v_name) and ST_DWithin(o.geom::geography, v_pt::geography, 60)
       and (o.added_by is not null or exists (select 1 from ms_visits v where v.business_id = o.id)) limit 1;
    if v_dupe is not null then raise exception 'It’s already on the map: %', v_dupe; end if;
  end if;
  if v_moved then
    select * into v_zone from ms_zones z where z.status = 'active' and z.geom is not null and ST_Contains(z.geom, v_pt) limit 1;
    v_city := coalesce(v_zone.city_id, (select c.id from ms_cities c where c.geom is not null and ST_Contains(c.geom, v_pt) limit 1), b.city_id);
  end if;
  update ms_businesses set
         name = v_name, name_norm = ms_name_norm(v_name), kind = p_kind,
         address = nullif(left(trim(coalesce(p_address, '')), 240), ''),
         phone = nullif(left(trim(coalesce(p_phone, '')), 40), ''),
         website = nullif(left(trim(coalesce(p_website, '')), 200), ''),
         lat = case when v_moved then p_lat else lat end, lng = case when v_moved then p_lng else lng end,
         geom = case when v_moved then v_pt else geom end,
         zone_id = case when v_moved then v_zone.id else zone_id end,
         city_id = case when v_moved then v_city else city_id end,
         plaza_id = case when v_moved then null else plaza_id end,
         block_id = case when v_moved then null else block_id end,
         updated_at = now()
   where id = b.id;
  return jsonb_build_object('id', b.id, 'moved', v_moved,
    'zone_id', case when v_moved then v_zone.id else b.zone_id end,
    'zone_name', (select z.name from ms_zones z where z.id = case when v_moved then v_zone.id else b.zone_id end));
end $function$;

revoke all on function public.ms_lead_locked(uuid) from public, anon, authenticated;   -- only used inside the functions below
revoke all on function public.ms_rep_leads() from public, anon;
revoke all on function public.ms_rep_update_lead(uuid, text, text, text, double precision, double precision, text, text) from public, anon;
grant execute on function public.ms_rep_leads() to authenticated, service_role;
grant execute on function public.ms_rep_update_lead(uuid, text, text, text, double precision, double precision, text, text) to authenticated, service_role;

-- The business page: is it this rep's own lead (so it can be edited), and is it locked.
do $do$
declare d text; old text := $o$'lead', b.added_by is not null,$o$;
  new text := $n$'lead', b.added_by is not null,
    'mine', (b.added_by = auth.uid() and coalesce(b.lead_status, 'new') not in ('merged', 'removed')), 'locked', ms_lead_locked(b.id),$n$;
begin
  d := pg_get_functiondef('public.ms_rep_business(uuid, uuid)'::regprocedure);
  if position($m$'mine', (b.added_by$m$ in d) > 0 then return; end if;
  if position(old in d) = 0 then raise exception 'ms_rep_business: the lead line was not found'; end if;
  execute replace(d, old, new);
end $do$;
