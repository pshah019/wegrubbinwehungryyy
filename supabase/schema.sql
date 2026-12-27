-- WeGrubbinWeHungryyy database. Run once in the Supabase SQL editor.
-- Rules: anyone can read; only invited people can sign up; the owner's posts take no comments.

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  role text not null default 'member' check (role in ('owner','member')),
  created_at timestamptz not null default now()
);
create unique index one_owner on public.profiles (role) where role = 'owner';

create table public.invites (
  code text primary key default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  label text check (char_length(label) <= 60),
  role text not null default 'member' check (role in ('owner','member')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '14 days',
  used_by uuid references auth.users(id) on delete set null,
  used_at timestamptz
);

create table public.posts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid default auth.uid() references public.profiles(id) on delete cascade,  -- empty = waiting for the owner's login
  kind text not null check (kind in ('restaurant','snack','food','recipe')),
  status text not null default 'tried' check (status in ('tried','want')),
  title text not null check (char_length(title) between 1 and 120),
  place text check (char_length(place) <= 120),
  cuisine text check (char_length(cuisine) <= 60),
  price text check (char_length(price) <= 40),
  verdict text check (verdict in ('worth','fair','deal','skip')),
  diet text check (diet in ('vegetarian','vegan','ask')),
  healthy boolean not null default false,
  recommend boolean not null default false,
  rec_by text check (char_length(rec_by) <= 60),
  body text check (char_length(body) <= 5000),
  order_tip text check (char_length(order_tip) <= 600),
  ingredients text check (char_length(ingredients) <= 5000),
  steps text check (char_length(steps) <= 10000),
  link text check (link ~* '^https?://' and char_length(link) <= 600),
  stores text check (char_length(stores) <= 400),
  media text[] not null default '{}' check (cardinality(media) <= 10),
  created_at timestamptz not null default now()
);
create index posts_recent on public.posts (created_at desc);
create index posts_author on public.posts (author_id);

create table public.comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts(id) on delete cascade,
  author_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index comments_post on public.comments (post_id);
create index comments_author on public.comments (author_id);

create table public.tips (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 80),
  body text not null check (char_length(body) between 1 and 1000),
  phrase text not null default '' check (char_length(phrase) <= 300),
  created_at timestamptz not null default now()
);

-- Who is asking?
create function public.my_role() returns text
language sql stable security definer set search_path = '' as
$$ select role from public.profiles where id = (select auth.uid()) $$;

create function public.takes_comments(p uuid) returns boolean
language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.posts x join public.profiles a on a.id = x.author_id
                  where x.id = p and a.role <> 'owner') $$;

-- Sign-up needs an unused invite code. No code, no account.
create function public.redeem_invite() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r text;
begin
  update public.invites set used_by = new.id, used_at = now()
   where code = new.raw_user_meta_data->>'invite_code' and used_at is null and expires_at > now()
   returning role into r;
  if r is null then raise exception 'invite_invalid'; end if;
  insert into public.profiles (id, name, role)
  values (new.id, left(coalesce(nullif(trim(new.raw_user_meta_data->>'name'), ''), 'Friend'), 40), r);
  if r = 'owner' then update public.posts set author_id = new.id where author_id is null; end if;
  return new;
end $$;
create trigger on_signup after insert on auth.users
  for each row execute function public.redeem_invite();
revoke execute on function public.redeem_invite() from public, anon, authenticated;

alter table public.profiles enable row level security;
alter table public.invites  enable row level security;
alter table public.posts    enable row level security;
alter table public.comments enable row level security;
alter table public.tips     enable row level security;

revoke all on public.profiles, public.invites, public.posts, public.comments, public.tips from anon, authenticated;
grant select on public.profiles, public.posts, public.comments, public.tips to anon, authenticated;
grant insert, update, delete on public.posts, public.tips to authenticated;
grant insert, delete on public.comments to authenticated;
grant select, delete on public.invites to authenticated;
grant insert (label) on public.invites to authenticated;   -- role always 'member' from the site
grant update (name) on public.profiles to authenticated;   -- nobody can change their own role
grant delete on public.profiles to authenticated;

create policy "read" on public.profiles for select using (true);
create policy "rename self" on public.profiles for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));
create policy "owner removes crew" on public.profiles for delete to authenticated using ((select public.my_role()) = 'owner' and role = 'member');

create policy "owner reads" on public.invites for select to authenticated using ((select public.my_role()) = 'owner');
create policy "owner invites" on public.invites for insert to authenticated with check ((select public.my_role()) = 'owner' and role = 'member');
create policy "owner cancels" on public.invites for delete to authenticated using ((select public.my_role()) = 'owner');

create policy "read" on public.posts for select using (true);
create policy "crew posts" on public.posts for insert to authenticated with check (author_id = (select auth.uid()) and (select public.my_role()) is not null);
create policy "edit own" on public.posts for update to authenticated using (author_id = (select auth.uid())) with check (author_id = (select auth.uid()));
create policy "delete own or owner" on public.posts for delete to authenticated using (author_id = (select auth.uid()) or (select public.my_role()) = 'owner');

create policy "read" on public.comments for select using (true);
create policy "comment on crew posts only" on public.comments for insert to authenticated
  with check (author_id = (select auth.uid()) and (select public.my_role()) is not null and public.takes_comments(post_id));
create policy "delete own or owner" on public.comments for delete to authenticated using (author_id = (select auth.uid()) or (select public.my_role()) = 'owner');

create policy "read" on public.tips for select using (true);
create policy "owner writes" on public.tips for all to authenticated using ((select public.my_role()) = 'owner') with check ((select public.my_role()) = 'owner');

-- Photos and videos: public to view, each person uploads into their own folder.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('media', 'media', true, 52428800, array['image/jpeg','image/png','image/webp','image/gif','video/mp4','video/quicktime','video/webm']);
create policy "crew uploads" on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid())::text and (select public.my_role()) is not null);
create policy "see own files" on storage.objects for select to authenticated
  using (bucket_id = 'media' and ((storage.foldername(name))[1] = (select auth.uid())::text or (select public.my_role()) = 'owner'));
create policy "delete own files" on storage.objects for delete to authenticated
  using (bucket_id = 'media' and ((storage.foldername(name))[1] = (select auth.uid())::text or (select public.my_role()) = 'owner'));

-- First pick
insert into public.posts (author_id, media, kind, status, title, place, diet, body, link, stores) values
(null, '{nuggets.webp}', 'snack', 'tried', 'MorningStar Farms Buffalo Chik''n Nuggets', 'MorningStar Farms', 'vegan', 'Good protein, and a helpful serving of it for a vegetarian. Eat them with salads, hot sauces, dressings, or by themselves.

About 14 g of protein per 5 nuggets. Contains wheat and soy.', 'https://www.instacart.com/products/16290822-morning-star-farms-meatless-chicken-wings-plant-based-protein-vegan-meat-buffalo-10-5-oz', 'Target, Kroger, Publix, Stop & Shop, H-E-B, Wegmans, ShopRite, Food Lion, Ralphs');

-- Posts from anyone, no login. They wait in "submissions" until the owner approves them.
alter table public.posts add column initials text check (initials ~ '^[A-Z]{2,4}$');
alter table public.tips add column initials text check (initials ~ '^[A-Z]{2,4}$');

create table public.submissions (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('restaurant','snack','food','recipe','tip')),
  status text not null default 'tried' check (status in ('tried','want')),
  title text not null check (char_length(title) between 1 and 80),
  body text not null check (char_length(body) between 1 and 1000),
  initials text not null check (initials ~ '^[A-Z]{2,4}$'),
  photo text check (photo ~ '^[0-9a-f-]{36}\.jpg$'),
  created_at timestamptz not null default now()
);

-- Spam brakes: 30 an hour, 100 waiting, 150 photos waiting.
create function public.inbox_open() returns boolean
language sql stable security definer set search_path = '' as
$$ select count(*) < 100 and count(*) filter (where created_at > now() - interval '1 hour') < 30 from public.submissions $$;
create function public.inbox_photos_open() returns boolean
language sql stable security definer set search_path = '' as
$$ select count(*) < 150 from storage.objects where bucket_id = 'inbox' $$;

alter table public.submissions enable row level security;
revoke all on public.submissions from anon, authenticated;
grant insert (kind, status, title, body, initials, photo) on public.submissions to anon, authenticated;
grant select, delete on public.submissions to authenticated;
create policy "anyone sends" on public.submissions for insert to anon, authenticated with check ((select public.inbox_open()));
create policy "owner reads" on public.submissions for select to authenticated using ((select public.my_role()) = 'owner');
create policy "owner clears" on public.submissions for delete to authenticated using ((select public.my_role()) = 'owner');

-- Waiting photos are private. Only the owner can see them.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('inbox', 'inbox', false, 3145728, array['image/jpeg']);
create policy "anyone sends a photo" on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'inbox' and name ~ '^[0-9a-f-]{36}\.jpg$' and (select public.inbox_photos_open()));
create policy "owner sees waiting photos" on storage.objects for select to authenticated
  using (bucket_id = 'inbox' and (select public.my_role()) = 'owner');
create policy "owner clears waiting photos" on storage.objects for delete to authenticated
  using (bucket_id = 'inbox' and (select public.my_role()) = 'owner');
