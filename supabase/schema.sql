create extension if not exists postgis;

create table if not exists profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  full_name text,
  display_name text,
  bio text,
  avatar_url text,
  city text default 'Cagayan de Oro',
  barangay text,
  role text not null default 'User',
  verified boolean not null default false,
  suspended boolean not null default false,
  preferred_radius integer not null default 5,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists categories (
  id uuid primary key default gen_random_uuid(),
  name text unique not null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

insert into categories(name) values
  ('Electronics'), ('Home'), ('Clothing'), ('Books'), ('Sports'), ('Food'), ('Services'), ('Others')
on conflict(name) do nothing;

create table if not exists listings (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references profiles(id) on delete cascade,
  category_id uuid references categories(id),
  title text not null,
  description text not null,
  listing_type text not null default 'Goods',
  condition text,
  quantity integer not null default 1,
  desired_exchange text not null,
  exchange_conditions text,
  barangay text,
  latitude double precision,
  longitude double precision,
  status text not null default 'Available',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists listings_owner_idx on listings(owner_id);
create index if not exists listings_status_idx on listings(status);
create index if not exists listings_location_idx on listings(latitude, longitude);

create table if not exists listing_images (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references listings(id) on delete cascade,
  image_url text not null,
  created_at timestamptz not null default now()
);

create table if not exists wanted_items (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references listings(id) on delete cascade,
  name text not null
);

create table if not exists barter_proposals (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references profiles(id) on delete cascade,
  receiver_id uuid not null references profiles(id) on delete cascade,
  offered_listing_id uuid not null references listings(id) on delete cascade,
  requested_listing_id uuid not null references listings(id) on delete cascade,
  message text,
  status text not null default 'Pending',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists proposals_participants_idx on barter_proposals(sender_id, receiver_id);

create table if not exists transactions (
  id uuid primary key default gen_random_uuid(),
  proposal_id uuid not null unique references barter_proposals(id) on delete cascade,
  participant_a uuid not null references profiles(id) on delete cascade,
  participant_b uuid not null references profiles(id) on delete cascade,
  status text not null default 'Awaiting Meetup',
  meetup_date timestamptz,
  meetup_location text,
  meetup_notes text,
  confirmed_by_a boolean not null default false,
  confirmed_by_b boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists conversations (
  id uuid primary key default gen_random_uuid(),
  participant_a uuid not null references profiles(id) on delete cascade,
  participant_b uuid not null references profiles(id) on delete cascade,
  proposal_id uuid references barter_proposals(id),
  last_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(participant_a, participant_b)
);

create table if not exists messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references conversations(id) on delete cascade,
  sender_id uuid not null references profiles(id) on delete cascade,
  body text not null,
  read boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists messages_conversation_idx on messages(conversation_id, created_at);

create table if not exists reviews (
  id uuid primary key default gen_random_uuid(),
  transaction_id uuid not null references transactions(id) on delete cascade,
  reviewer_id uuid not null references profiles(id) on delete cascade,
  reviewee_id uuid not null references profiles(id) on delete cascade,
  rating integer not null check (rating between 1 and 5),
  comment text,
  created_at timestamptz not null default now(),
  unique(transaction_id, reviewer_id)
);

create table if not exists reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references profiles(id) on delete cascade,
  reported_user_id uuid references profiles(id) on delete set null,
  listing_id uuid references listings(id) on delete set null,
  reason text not null,
  status text not null default 'Pending',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(id) on delete cascade,
  title text not null,
  description text,
  type text,
  read boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references profiles(id),
  action text not null,
  details text,
  created_at timestamptz not null default now()
);

alter table profiles enable row level security;
alter table categories enable row level security;
alter table listings enable row level security;
alter table listing_images enable row level security;
alter table wanted_items enable row level security;
alter table barter_proposals enable row level security;
alter table transactions enable row level security;
alter table conversations enable row level security;
alter table messages enable row level security;
alter table reviews enable row level security;
alter table reports enable row level security;
alter table notifications enable row level security;
alter table audit_logs enable row level security;

create policy "Public profiles" on profiles for select using (true);
create policy "Update own profile" on profiles for update using (auth.uid() = id);
create policy "Insert own profile" on profiles for insert with check (auth.uid() = id);

create policy "Public categories" on categories for select using (active = true);
create policy "Public listings" on listings for select using (status <> 'Archived');
create policy "Owners insert listings" on listings for insert with check (auth.uid() = owner_id);
create policy "Owners update listings" on listings for update using (auth.uid() = owner_id);
create policy "Owners delete listings" on listings for delete using (auth.uid() = owner_id);

create policy "Public listing images" on listing_images for select using (true);
create policy "Owner listing images" on listing_images for all using (
  exists (select 1 from listings l where l.id = listing_id and l.owner_id = auth.uid())
);

create policy "Proposal participants" on barter_proposals for select using (auth.uid() = sender_id or auth.uid() = receiver_id);
create policy "Create proposals" on barter_proposals for insert with check (auth.uid() = sender_id);
create policy "Update proposals" on barter_proposals for update using (auth.uid() = sender_id or auth.uid() = receiver_id);

create policy "Transaction participants" on transactions for select using (auth.uid() = participant_a or auth.uid() = participant_b);
create policy "Update transaction participants" on transactions for update using (auth.uid() = participant_a or auth.uid() = participant_b);

create policy "Conversation participants" on conversations for select using (auth.uid() = participant_a or auth.uid() = participant_b);
create policy "Create conversations" on conversations for insert with check (auth.uid() = participant_a or auth.uid() = participant_b);
create policy "Update conversations" on conversations for update using (auth.uid() = participant_a or auth.uid() = participant_b);

create policy "Message participants" on messages for select using (
  exists (select 1 from conversations c where c.id = conversation_id and (c.participant_a = auth.uid() or c.participant_b = auth.uid()))
);
create policy "Send messages" on messages for insert with check (auth.uid() = sender_id);
create policy "Read own received messages" on messages for update using (
  exists (select 1 from conversations c where c.id = conversation_id and (c.participant_a = auth.uid() or c.participant_b = auth.uid()))
);

create policy "Public completed reviews" on reviews for select using (true);
create policy "Create own reviews" on reviews for insert with check (auth.uid() = reviewer_id);

create policy "Create reports" on reports for insert with check (auth.uid() = reporter_id);
create policy "Own reports" on reports for select using (auth.uid() = reporter_id);

create policy "Own notifications" on notifications for select using (auth.uid() = user_id);
create policy "Update own notifications" on notifications for update using (auth.uid() = user_id);

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles(id, email, display_name)
  values (new.id, new.email, split_part(new.email, '@', 1))
  on conflict(id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute procedure public.handle_new_user();
