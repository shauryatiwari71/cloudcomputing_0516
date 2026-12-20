-- CloudWise Supabase Schema
-- Run this SQL inside your Supabase project's SQL Editor to enable cloud persistence.

create table if not exists public.scenarios (
    id uuid primary key default gen_random_uuid(),
    name text not null check (char_length(name) between 1 and 120),
    users integer not null check (users >= 1),
    storage numeric not null check (storage >= 0),
    transfer numeric not null check (transfer >= 0),
    traffic jsonb not null,
    os_control boolean not null default false,
    on_campus boolean not null default false,
    service_model text not null,
    deployment_model text not null,
    scaling_strategy text not null default 'reactive',
    instance_type text,
    cheapest_option text,
    cheapest_cost numeric,
    peak_traffic numeric,
    monthly_saving numeric,
    breach_hours integer,
    created_at timestamptz not null default now()
);

-- Index for newest-first listing
create index if not exists scenarios_created_at_idx
    on public.scenarios (created_at desc);

-- Optional: Row Level Security (enable and adjust for public hackathon demo or auth)
alter table public.scenarios enable row level security;

-- Public read/insert/delete policies for hackathon demo usage
create policy "Allow public read scenarios"
    on public.scenarios for select
    using (true);

create policy "Allow public insert scenarios"
    on public.scenarios for insert
    with check (true);

create policy "Allow public delete scenarios"
    on public.scenarios for delete
    using (true);
