alter table public.barter_proposals
  add column if not exists counteroffer_message text,
  add column if not exists counteroffer_by uuid references public.profiles(id);

alter table public.listings
  add column if not exists location geography(Point, 4326);

create or replace function public.sync_listing_location()
returns trigger
language plpgsql
set search_path = public, extensions, pg_temp
as $$
begin
  if new.latitude is null or new.longitude is null then
    new.location := null;
  else
    new.location := st_setsrid(st_makepoint(new.longitude, new.latitude), 4326)::geography;
  end if;
  return new;
end;
$$;

drop trigger if exists sync_listing_location on public.listings;
create trigger sync_listing_location
before insert or update of latitude, longitude on public.listings
for each row execute function public.sync_listing_location();

update public.listings
set location = st_setsrid(st_makepoint(longitude, latitude), 4326)::geography
where latitude is not null and longitude is not null and location is null;

create index if not exists listings_location_gix on public.listings using gist(location);

create or replace function public.is_barter_admin()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and lower(role) = 'admin' and suspended = false
  );
$$;

revoke all on function public.is_barter_admin() from public;
grant execute on function public.is_barter_admin() to authenticated;

drop policy if exists "Public profiles" on public.profiles;
drop policy if exists "Update own profile" on public.profiles;
drop policy if exists "Insert own profile" on public.profiles;
drop policy if exists "Read own or admin profiles" on public.profiles;
drop policy if exists "Insert own profile" on public.profiles;
drop policy if exists "Update own profile fields" on public.profiles;
create policy "Read own or admin profiles" on public.profiles
  for select using (auth.uid() = id or public.is_barter_admin());
create policy "Insert own profile" on public.profiles
  for insert with check (auth.uid() = id);
create policy "Update own profile fields" on public.profiles
  for update using (auth.uid() = id or public.is_barter_admin())
  with check (auth.uid() = id or public.is_barter_admin());

revoke select, update on public.profiles from anon, authenticated;
grant select (id, email, full_name, display_name, bio, avatar_url, city, barangay, role, verified, suspended, preferred_radius, created_at, updated_at)
  on public.profiles to authenticated;
grant update (full_name, display_name, bio, avatar_url, city, barangay, preferred_radius)
  on public.profiles to authenticated;

create or replace function public.public_profile_summary(p_profile_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'id', p.id,
    'display_name', coalesce(nullif(p.display_name, ''), p.full_name, 'Community member'),
    'full_name', p.full_name,
    'bio', p.bio,
    'avatar_url', p.avatar_url,
    'city', p.city,
    'barangay', p.barangay,
    'verified', p.verified,
    'created_at', p.created_at,
    'average_rating', (select round(avg(r.rating)::numeric, 1) from public.reviews r where r.reviewee_id = p.id),
    'total_reviews', (select count(*) from public.reviews r where r.reviewee_id = p.id),
    'completed_transactions', (
      select count(*) from public.transactions t
      where t.status = 'Completed' and (t.participant_a = p.id or t.participant_b = p.id)
    )
  )
  from public.profiles p
  where p.id = p_profile_id and p.suspended = false;
$$;

revoke all on function public.public_profile_summary(uuid) from public;
grant execute on function public.public_profile_summary(uuid) to anon, authenticated;

create or replace function public.search_public_listings(
  p_category_id uuid default null,
  p_status text default null,
  p_condition text default null,
  p_barangay text default null,
  p_search text default null,
  p_lat double precision default null,
  p_lng double precision default null,
  p_radius integer default null,
  p_owner_id uuid default null,
  p_sort text default 'newest',
  p_limit integer default 30,
  p_offset integer default 0
)
returns table(listing jsonb)
language sql
stable
security definer
set search_path = public, extensions, pg_temp
as $$
  select jsonb_build_object(
    'id', l.id,
    'owner_id', l.owner_id,
    'category_id', l.category_id,
    'title', l.title,
    'description', l.description,
    'listing_type', l.listing_type,
    'condition', l.condition,
    'quantity', l.quantity,
    'desired_exchange', l.desired_exchange,
    'exchange_conditions', l.exchange_conditions,
    'barangay', l.barangay,
    'status', l.status,
    'created_at', l.created_at,
    'updated_at', l.updated_at,
    'latitude', round(l.latitude::numeric, 2),
    'longitude', round(l.longitude::numeric, 2),
    'distance_km', case
      when p_lat is null or p_lng is null or l.location is null then null
      else round((st_distance(l.location, st_setsrid(st_makepoint(p_lng, p_lat), 4326)::geography) / 1000)::numeric, 1)
    end,
    'profiles', jsonb_build_object(
      'display_name', coalesce(nullif(p.display_name, ''), p.full_name, 'Community member'),
      'avatar_url', p.avatar_url,
      'verified', p.verified
    ),
    'categories', case when c.id is null then null else jsonb_build_object('name', c.name) end,
    'listing_images', coalesce((
      select jsonb_agg(jsonb_build_object('image_url', li.image_url) order by li.created_at)
      from public.listing_images li where li.listing_id = l.id
    ), '[]'::jsonb),
    'wanted_items', coalesce((
      select jsonb_agg(jsonb_build_object('name', wi.name))
      from public.wanted_items wi where wi.listing_id = l.id
    ), '[]'::jsonb)
  )
  from public.listings l
  left join public.categories c on c.id = l.category_id
  left join public.profiles p on p.id = l.owner_id
  where
    (
      (p_owner_id is null and l.status = 'Available' and (p_status is null or p_status = 'Available'))
      or
      (p_owner_id is not null and p_owner_id = auth.uid() and l.owner_id = auth.uid()
        and (p_status is null or l.status = p_status))
    )
    and (p_category_id is null or l.category_id = p_category_id)
    and (p_condition is null or l.condition = p_condition)
    and (p_barangay is null or lower(l.barangay) = lower(p_barangay))
    and (
      p_search is null
      or position(lower(p_search) in lower(l.title || ' ' || l.description || ' ' || l.desired_exchange)) > 0
    )
    and (
      p_radius is null or p_lat is null or p_lng is null
      or (l.location is not null and st_dwithin(
        l.location,
        st_setsrid(st_makepoint(p_lng, p_lat), 4326)::geography,
        least(greatest(p_radius, 1), 10) * 1000
      ))
    )
  order by
    case when p_sort = 'nearest' and p_lat is not null and p_lng is not null and l.location is not null
      then st_distance(l.location, st_setsrid(st_makepoint(p_lng, p_lat), 4326)::geography)
      else null
    end asc nulls last,
    l.created_at desc
  limit least(greatest(coalesce(p_limit, 30), 1), 100)
  offset greatest(coalesce(p_offset, 0), 0);
$$;

revoke all on function public.search_public_listings(uuid, text, text, text, text, double precision, double precision, integer, uuid, text, integer, integer) from public;
grant execute on function public.search_public_listings(uuid, text, text, text, text, double precision, double precision, integer, uuid, text, integer, integer) to anon, authenticated;

create or replace function public.update_owned_listing(p_listing_id uuid, p_payload jsonb)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  listing_row public.listings%rowtype;
  next_status text;
  next_lat double precision;
  next_lng double precision;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select * into listing_row from public.listings where id = p_listing_id for update;
  if not found or listing_row.owner_id <> auth.uid() then raise exception 'Listing not found'; end if;

  next_status := coalesce(p_payload->>'status', listing_row.status);
  if next_status not in ('Available', 'Reserved', 'Archived') then
    raise exception 'This listing status is controlled by barter transactions';
  end if;
  if next_status = 'Archived' and exists (
    select 1 from public.barter_proposals
    where status in ('Pending', 'Counteroffered')
      and (offered_listing_id = p_listing_id or requested_listing_id = p_listing_id)
  ) then raise exception 'Resolve active proposals before archiving'; end if;

  next_lat := coalesce(nullif(p_payload->>'latitude', '')::double precision, listing_row.latitude);
  next_lng := coalesce(nullif(p_payload->>'longitude', '')::double precision, listing_row.longitude);
  if next_lat is null or next_lng is null or abs(next_lat) > 90 or abs(next_lng) > 180 then
    raise exception 'Valid listing coordinates are required';
  end if;
  if nullif(trim(coalesce(p_payload->>'title', listing_row.title)), '') is null
    or nullif(trim(coalesce(p_payload->>'description', listing_row.description)), '') is null
    or nullif(trim(coalesce(p_payload->>'desired_exchange', listing_row.desired_exchange)), '') is null then
    raise exception 'Title, description, and desired exchange are required';
  end if;
  if p_payload ? 'quantity' and ((p_payload->>'quantity')::integer < 1 or (p_payload->>'quantity')::integer > 10000) then
    raise exception 'Quantity must be between 1 and 10000';
  end if;
  if p_payload ? 'listing_type' and p_payload->>'listing_type' not in ('Goods', 'Service') then
    raise exception 'Listing type must be Goods or Service';
  end if;

  update public.listings set
    title = left(coalesce(p_payload->>'title', listing_row.title), 120),
    description = left(coalesce(p_payload->>'description', listing_row.description), 3000),
    category_id = case when p_payload ? 'category_id' then nullif(p_payload->>'category_id', '')::uuid else listing_row.category_id end,
    listing_type = case when p_payload ? 'listing_type' then p_payload->>'listing_type' else listing_row.listing_type end,
    condition = case when p_payload ? 'condition' then left(p_payload->>'condition', 30) else listing_row.condition end,
    quantity = case when p_payload ? 'quantity' then (p_payload->>'quantity')::integer else listing_row.quantity end,
    desired_exchange = left(coalesce(p_payload->>'desired_exchange', listing_row.desired_exchange), 500),
    exchange_conditions = case when p_payload ? 'exchange_conditions' then left(p_payload->>'exchange_conditions', 500) else listing_row.exchange_conditions end,
    barangay = case when p_payload ? 'barangay' then left(p_payload->>'barangay', 100) else listing_row.barangay end,
    latitude = next_lat,
    longitude = next_lng,
    status = next_status,
    updated_at = now()
  where id = p_listing_id;
end;
$$;

revoke all on function public.update_owned_listing(uuid, jsonb) from public;
grant execute on function public.update_owned_listing(uuid, jsonb) to authenticated;

create or replace function public.accept_barter_proposal(p_proposal_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  proposal_row public.barter_proposals%rowtype;
  transaction_id uuid;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select * into proposal_row
  from public.barter_proposals
  where id = p_proposal_id
  for update;
  if not found then raise exception 'Proposal not found'; end if;

  if proposal_row.status = 'Pending' then
    if proposal_row.receiver_id <> auth.uid() then raise exception 'Only the receiver can accept'; end if;
  elsif proposal_row.status = 'Counteroffered' then
    if proposal_row.counteroffer_by = auth.uid() then raise exception 'The recipient of a counteroffer must accept it'; end if;
    if auth.uid() not in (proposal_row.sender_id, proposal_row.receiver_id) then raise exception 'Not authorized'; end if;
  else
    raise exception 'Proposal can no longer be accepted';
  end if;

  perform id from public.listings
  where id in (proposal_row.offered_listing_id, proposal_row.requested_listing_id)
  order by id
  for update;

  if not exists (
    select 1 from public.listings
    where id = proposal_row.offered_listing_id and owner_id = proposal_row.sender_id and status = 'Available'
  ) or not exists (
    select 1 from public.listings
    where id = proposal_row.requested_listing_id and owner_id = proposal_row.receiver_id and status = 'Available'
  ) then
    raise exception 'One or both listings are no longer available';
  end if;

  update public.barter_proposals
  set status = 'Accepted', updated_at = now()
  where id = p_proposal_id;

  insert into public.transactions(proposal_id, participant_a, participant_b, status)
  values (p_proposal_id, proposal_row.sender_id, proposal_row.receiver_id, 'Awaiting Meetup')
  on conflict (proposal_id) do update set proposal_id = excluded.proposal_id
  returning id into transaction_id;

  update public.listings
  set status = 'Pending Exchange', updated_at = now()
  where id in (proposal_row.offered_listing_id, proposal_row.requested_listing_id);

  return transaction_id;
end;
$$;

revoke all on function public.accept_barter_proposal(uuid) from public;
grant execute on function public.accept_barter_proposal(uuid) to authenticated;

create or replace function public.respond_to_barter_proposal(
  p_proposal_id uuid,
  p_status text,
  p_counteroffer_message text default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  proposal_row public.barter_proposals%rowtype;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select * into proposal_row
  from public.barter_proposals where id = p_proposal_id for update;
  if not found then raise exception 'Proposal not found'; end if;
  if auth.uid() not in (proposal_row.sender_id, proposal_row.receiver_id) then raise exception 'Not authorized'; end if;

  if p_status = 'Counteroffered' then
    if proposal_row.status <> 'Pending' or proposal_row.receiver_id <> auth.uid() then
      raise exception 'Only the receiver can counteroffer a pending proposal';
    end if;
    if nullif(trim(p_counteroffer_message), '') is null then raise exception 'Counteroffer message is required'; end if;
    update public.barter_proposals
    set status = 'Counteroffered', counteroffer_message = left(trim(p_counteroffer_message), 1000),
        counteroffer_by = auth.uid(), updated_at = now()
    where id = p_proposal_id;
  elsif p_status = 'Rejected' then
    if proposal_row.status not in ('Pending', 'Counteroffered') then raise exception 'Proposal can no longer be rejected'; end if;
    if proposal_row.status = 'Pending' and proposal_row.receiver_id <> auth.uid() then raise exception 'Only the receiver can reject'; end if;
    if proposal_row.status = 'Counteroffered' and proposal_row.counteroffer_by = auth.uid() then raise exception 'The other participant must respond to the counteroffer'; end if;
    update public.barter_proposals set status = p_status, updated_at = now() where id = p_proposal_id;
  elsif p_status = 'Cancelled' then
    if proposal_row.sender_id <> auth.uid() or proposal_row.status not in ('Pending', 'Counteroffered') then
      raise exception 'Only the sender can cancel an active proposal';
    end if;
    update public.barter_proposals set status = p_status, updated_at = now() where id = p_proposal_id;
  else
    raise exception 'Unsupported proposal response';
  end if;
end;
$$;

revoke all on function public.respond_to_barter_proposal(uuid, text, text) from public;
grant execute on function public.respond_to_barter_proposal(uuid, text, text) to authenticated;

create or replace function public.update_barter_transaction(
  p_transaction_id uuid,
  p_action text,
  p_meetup_date timestamptz default null,
  p_meetup_location text default null,
  p_meetup_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  transaction_row public.transactions%rowtype;
  proposal_row public.barter_proposals%rowtype;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select * into transaction_row from public.transactions
  where id = p_transaction_id for update;
  if not found then raise exception 'Transaction not found'; end if;
  if auth.uid() not in (transaction_row.participant_a, transaction_row.participant_b) then
    raise exception 'Not authorized';
  end if;

  if p_action = 'schedule' then
    if transaction_row.status not in ('Awaiting Meetup', 'Meetup Scheduled') then raise exception 'Meetup cannot be changed in this status'; end if;
    if p_meetup_date is null or nullif(trim(p_meetup_location), '') is null then raise exception 'Meetup date and location are required'; end if;
    update public.transactions
    set status = 'Meetup Scheduled', meetup_date = p_meetup_date,
        meetup_location = left(trim(p_meetup_location), 500),
        meetup_notes = left(coalesce(p_meetup_notes, ''), 1000),
        confirmed_by_a = false, confirmed_by_b = false, updated_at = now()
    where id = p_transaction_id;
  elsif p_action = 'confirm' then
    if transaction_row.status not in ('Meetup Scheduled', 'Awaiting Confirmation') then raise exception 'Exchange is not ready for confirmation'; end if;
    if transaction_row.participant_a = auth.uid() then
      update public.transactions set confirmed_by_a = true, updated_at = now() where id = p_transaction_id;
    else
      update public.transactions set confirmed_by_b = true, updated_at = now() where id = p_transaction_id;
    end if;
    select * into transaction_row from public.transactions where id = p_transaction_id;
    if transaction_row.confirmed_by_a and transaction_row.confirmed_by_b then
      update public.transactions set status = 'Completed', updated_at = now() where id = p_transaction_id;
      select * into proposal_row from public.barter_proposals where id = transaction_row.proposal_id;
      update public.listings set status = 'Exchanged', updated_at = now()
      where id in (proposal_row.offered_listing_id, proposal_row.requested_listing_id);
    else
      update public.transactions set status = 'Awaiting Confirmation', updated_at = now() where id = p_transaction_id;
    end if;
  elsif p_action = 'cancel' then
    if transaction_row.status in ('Completed', 'Cancelled') then raise exception 'Transaction can no longer be cancelled'; end if;
    update public.transactions set status = 'Cancelled', updated_at = now() where id = p_transaction_id;
    select * into proposal_row from public.barter_proposals where id = transaction_row.proposal_id;
    update public.listings set status = 'Available', updated_at = now()
    where id in (proposal_row.offered_listing_id, proposal_row.requested_listing_id)
      and status = 'Pending Exchange';
  elsif p_action = 'dispute' then
    if transaction_row.status in ('Completed', 'Cancelled') then raise exception 'Transaction can no longer be disputed'; end if;
    update public.transactions set status = 'Disputed', updated_at = now() where id = p_transaction_id;
  else
    raise exception 'Unsupported transaction action';
  end if;
  return p_transaction_id;
end;
$$;

revoke all on function public.update_barter_transaction(uuid, text, timestamptz, text, text) from public;
grant execute on function public.update_barter_transaction(uuid, text, timestamptz, text, text) to authenticated;

create or replace function public.get_barter_admin_stats()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.is_barter_admin() then raise exception 'Administrator access required'; end if;
  return jsonb_build_object(
    'users', (select count(*) from public.profiles),
    'activeUsers', (select count(*) from public.profiles where suspended = false),
    'listings', (select count(*) from public.listings),
    'availableListings', (select count(*) from public.listings where status = 'Available'),
    'pendingProposals', (select count(*) from public.barter_proposals where status = 'Pending'),
    'completedTransactions', (select count(*) from public.transactions where status = 'Completed'),
    'pendingReports', (select count(*) from public.reports where status = 'Pending')
  );
end;
$$;

revoke all on function public.get_barter_admin_stats() from public;
grant execute on function public.get_barter_admin_stats() to authenticated;

drop policy if exists "Owners insert listings" on public.listings;
drop policy if exists "Owners update listings" on public.listings;
drop policy if exists "Owners delete listings" on public.listings;
create policy "Owners insert listings" on public.listings
  for insert with check (auth.uid() = owner_id);
create policy "Owners update listings" on public.listings
  for update using (auth.uid() = owner_id or public.is_barter_admin())
  with check (auth.uid() = owner_id or public.is_barter_admin());
create policy "Owners delete listings" on public.listings
  for delete using (auth.uid() = owner_id or public.is_barter_admin());

revoke select on public.listings from anon, authenticated;
grant select (id, owner_id, category_id, title, description, listing_type, condition, quantity, desired_exchange, exchange_conditions, barangay, status, created_at, updated_at)
  on public.listings to anon, authenticated;
grant insert (owner_id, category_id, title, description, listing_type, condition, quantity, desired_exchange, exchange_conditions, barangay, latitude, longitude, status)
  on public.listings to authenticated;
grant update (category_id, title, description, listing_type, condition, quantity, desired_exchange, exchange_conditions, barangay, latitude, longitude, updated_at)
  on public.listings to authenticated;

drop policy if exists "Send messages" on public.messages;
drop policy if exists "Send messages from conversations" on public.messages;
create policy "Send messages from conversations" on public.messages
  for insert with check (
    auth.uid() = sender_id and exists (
      select 1 from public.conversations c
      where c.id = conversation_id and (c.participant_a = auth.uid() or c.participant_b = auth.uid())
    )
  );
revoke update on public.messages from anon, authenticated;
grant update (read) on public.messages to authenticated;

drop policy if exists "Update transaction participants" on public.transactions;
revoke insert, update on public.transactions from anon, authenticated;
drop policy if exists "Update proposals" on public.barter_proposals;
revoke update on public.barter_proposals from anon, authenticated;

drop policy if exists "Create own reviews" on public.reviews;
drop policy if exists "Review own completed barter" on public.reviews;
create policy "Review own completed barter" on public.reviews
  for insert with check (
    auth.uid() = reviewer_id
    and exists (
      select 1 from public.transactions t
      where t.id = transaction_id and t.status = 'Completed'
        and (t.participant_a = auth.uid() or t.participant_b = auth.uid())
        and reviewee_id = case when t.participant_a = auth.uid() then t.participant_b else t.participant_a end
    )
  );

drop policy if exists "Own reports" on public.reports;
drop policy if exists "Reporter and admin can read reports" on public.reports;
drop policy if exists "Admin can moderate reports" on public.reports;
create policy "Reporter and admin can read reports" on public.reports
  for select using (auth.uid() = reporter_id or public.is_barter_admin());
create policy "Admin can moderate reports" on public.reports
  for update using (public.is_barter_admin()) with check (public.is_barter_admin());

drop policy if exists "Own notifications" on public.notifications;
drop policy if exists "Update own notifications" on public.notifications;
create policy "Read own notifications" on public.notifications
  for select using (auth.uid() = user_id);
create policy "Update own notification read state" on public.notifications
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
revoke update on public.notifications from anon, authenticated;
grant update (read) on public.notifications to authenticated;

drop policy if exists "Admins can manage categories" on public.categories;
drop policy if exists "Admins can read audit logs" on public.audit_logs;
create policy "Admins can manage categories" on public.categories
  for all using (public.is_barter_admin()) with check (public.is_barter_admin());
create policy "Admins can read audit logs" on public.audit_logs
  for select using (public.is_barter_admin());

create or replace function public.notify_barter_proposal()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.notifications(user_id, title, description, type)
    values (new.receiver_id, 'New barter proposal', 'A community member sent you a barter proposal.', 'proposal');
  elsif old.status is distinct from new.status then
    if new.status = 'Counteroffered' then
      insert into public.notifications(user_id, title, description, type)
      values (new.sender_id, 'You received a counteroffer', left(coalesce(new.counteroffer_message, ''), 200), 'proposal');
    else
      insert into public.notifications(user_id, title, description, type)
      values (
        case when auth.uid() = new.sender_id then new.receiver_id else new.sender_id end,
        'Barter proposal updated',
        'Proposal status: ' || new.status,
        'proposal'
      );
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists barter_proposal_notification on public.barter_proposals;
create trigger barter_proposal_notification
after insert or update of status on public.barter_proposals
for each row execute function public.notify_barter_proposal();

create or replace function public.notify_new_message()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  recipient uuid;
begin
  select case when c.participant_a = new.sender_id then c.participant_b else c.participant_a end
  into recipient
  from public.conversations c
  where c.id = new.conversation_id;
  if recipient is not null then
    insert into public.notifications(user_id, title, description, type)
    values (recipient, 'New message', left(new.body, 200), 'message');
  end if;
  return new;
end;
$$;

drop trigger if exists message_notification on public.messages;
create trigger message_notification after insert on public.messages
for each row execute function public.notify_new_message();

create or replace function public.notify_transaction_update()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if old.status is distinct from new.status then
    insert into public.notifications(user_id, title, description, type)
    values
      (new.participant_a, 'Barter transaction updated', 'Transaction status: ' || new.status, 'transaction'),
      (new.participant_b, 'Barter transaction updated', 'Transaction status: ' || new.status, 'transaction');
  end if;
  return new;
end;
$$;

drop trigger if exists transaction_notification on public.transactions;
create trigger transaction_notification after update of status on public.transactions
for each row execute function public.notify_transaction_update();

insert into storage.buckets(id, name, public)
values ('listing-images', 'listing-images', true)
on conflict (id) do update set public = true;

drop policy if exists "Barter listing images are public" on storage.objects;
drop policy if exists "Owners upload barter listing images" on storage.objects;
drop policy if exists "Owners delete barter listing images" on storage.objects;
create policy "Barter listing images are public" on storage.objects
  for select using (bucket_id = 'listing-images');
create policy "Owners upload barter listing images" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'listing-images' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "Owners delete barter listing images" on storage.objects
  for delete to authenticated
  using (bucket_id = 'listing-images' and (storage.foldername(name))[1] = auth.uid()::text);
