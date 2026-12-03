-- MainstreetAI: onboarding calls in the prospect's own time. Open times were shown to the rep, and written in the
-- owner's email, in the campaign's time zone (Toronto), so a rep in Alberta or BC had to do the math at the door.
-- A business now has a local time zone, from its city's province (Lloydminster keeps Alberta time). The rep's booking
-- screen and the owner's email use it; the host's email stays in the host's own time zone.

create or replace function public.ms_business_tz(p_business uuid, p_default text default 'America/Toronto') returns text
language sql stable security definer set search_path to 'public' as $function$
  select coalesce((
    select case
      when c.name ilike 'lloydminster%' then 'America/Edmonton'
      when upper(trim(c.province)) in ('BC', 'BRITISH COLUMBIA') then 'America/Vancouver'
      when upper(trim(c.province)) in ('AB', 'ALBERTA') then 'America/Edmonton'
      when upper(trim(c.province)) in ('SK', 'SASKATCHEWAN') then 'America/Regina'
      when upper(trim(c.province)) in ('MB', 'MANITOBA') then 'America/Winnipeg'
      when upper(trim(c.province)) in ('ON', 'ONTARIO', 'QC', 'QUEBEC', 'QUÉBEC') then 'America/Toronto'
      when upper(trim(c.province)) in ('NB', 'NEW BRUNSWICK', 'NS', 'NOVA SCOTIA', 'PE', 'PEI', 'PRINCE EDWARD ISLAND') then 'America/Halifax'
      when upper(trim(c.province)) in ('NL', 'NEWFOUNDLAND AND LABRADOR', 'NEWFOUNDLAND') then 'America/St_Johns'
    end
      from ms_businesses b join ms_cities c on c.id = b.city_id where b.id = p_business), p_default, 'America/Toronto')
$function$;
revoke all on function public.ms_business_tz(uuid, text) from public, anon, authenticated;   -- only used inside the functions below

-- the call (for the app and the emails): the owner's time zone; the business page: its time zone; the rep's visit
-- note for a booking: the time as the owner was told it
do $do$
declare d text; old text; new text;
begin
  d := pg_get_functiondef('public.ms_meeting_json(uuid)'::regprocedure);
  if position('owner_timezone' in d) = 0 then
    old := $o$'timezone', (select x.timezone from ms_rules(m.campaign_id) x),$o$;
    new := $n$'timezone', (select x.timezone from ms_rules(m.campaign_id) x),
    'owner_timezone', ms_business_tz(m.business_id, (select x.timezone from ms_rules(m.campaign_id) x)),$n$;
    if position(old in d) = 0 then raise exception 'ms_meeting_json: the timezone line was not found'; end if;
    execute replace(d, old, new);
  end if;

  d := pg_get_functiondef('public.ms_rep_business(uuid, uuid)'::regprocedure);
  if position($m$'timezone', ms_business_tz$m$ in d) = 0 then
    old := $o$'zone_id', b.zone_id, 'campaign_id', p_campaign,$o$;
    new := $n$'zone_id', b.zone_id, 'campaign_id', p_campaign,
    'timezone', ms_business_tz(b.id, (select x.timezone from ms_rules(p_campaign) x)),$n$;
    if position(old in d) = 0 then raise exception 'ms_rep_business: the zone line was not found'; end if;
    execute replace(d, old, new);
  end if;

  d := pg_get_functiondef('public.ms_book_meeting(uuid, uuid, timestamptz, text, text, text, text, double precision, double precision, numeric)'::regprocedure);
  if position('ms_business_tz' in d) = 0 then
    old := $o$p_start at time zone r.timezone, 'Dy Mon DD, HH12:MI AM')$o$;
    new := $n$p_start at time zone ms_business_tz(p_business, r.timezone), 'Dy Mon DD, HH12:MI AM')$n$;
    if position(old in d) = 0 then raise exception 'ms_book_meeting: the note line was not found'; end if;
    execute replace(d, old, new);
  end if;
end $do$;
