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
  body text check (char_length(body) <= 5000),
  order_tip text check (char_length(order_tip) <= 600),
  ingredients text check (char_length(ingredients) <= 5000),
  steps text check (char_length(steps) <= 10000),
  link text check (link ~* '^https?://' and char_length(link) <= 600),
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
  cuisine text not null check (char_length(cuisine) between 1 and 60),
  ask text not null check (char_length(ask) <= 400),
  local_phrase text not null default '',
  local_say text not null default '',
  watch_for text not null default '',
  easy_win text not null default '',
  sort int not null default 100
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

-- Starter veggie-ordering guide
insert into public.tips (cuisine, ask, local_phrase, local_say, watch_for, easy_win, sort) values
('Thai', 'Can you make it with no fish sauce and no shrimp paste? Soy sauce instead is perfect.', 'ไม่ใส่น้ำปลา ไม่ใส่กะปิ', 'mai sai nam pla, mai sai kapi (no fish sauce, no shrimp paste)', 'Fish sauce in stir-fries and pad thai, shrimp paste in curry pastes, oyster sauce on veggies.', 'Stir-fries made to order are the easiest swap. Curry paste is often made ahead, so ask about that one first.', 0),
('Vietnamese', 'Is the broth made with meat? And can I get soy sauce instead of fish sauce?', 'Tôi ăn chay. Không nước mắm.', 'toy an chai, khong nuoc mam (I eat vegetarian, no fish sauce)', 'Beef or chicken broth in pho, even the tofu one. Fish sauce in the dipping sauce.', 'Look for the word "chay" on the menu. It means vegetarian.', 1),
('Chinese', 'No oyster sauce, no minced pork and no chicken stock, please.', '我吃素,不要蚝油,不要肉末', 'wǒ chī sù, bú yào háo yóu, bú yào ròu mò (I''m vegetarian, no oyster sauce, no minced meat)', 'Minced pork in mapo tofu and dry-fried green beans, oyster sauce on greens.', 'Mapo tofu and green beans are both easy to make without the pork, but only if you say it.', 2),
('Japanese', 'Is there fish dashi in the broth or sauce?', 'かつおだしは入っていますか？', 'katsuo dashi wa haitte imasu ka? (does it have bonito stock?)', 'Dashi in miso soup, udon, agedashi tofu and dipping sauces. Bonito flakes on top.', 'Avocado, cucumber and pickled radish rolls are usually safe. Ask for tofu with no bonito flakes.', 3),
('Korean', 'No meat, no fish sauce and no anchovy broth, please.', '고기, 액젓, 멸치 육수 빼고 해 주세요', 'gogi, aekjeot, myeolchi yuksu ppaego hae juseyo', 'Fish sauce or salted shrimp in kimchi, anchovy broth in tofu stew.', 'Bibimbap with no meat. Ask if the kimchi has fish sauce before you dig in.', 4),
('Mexican', 'Are the beans made with lard, and is the rice cooked in chicken broth?', '¿Los frijoles llevan manteca? ¿El arroz lleva caldo de pollo?', '', 'Lard in refried beans and some tortillas or tamales, chicken broth in the rice.', 'Black beans are often made without lard, so ask if they can swap them in.', 5),
('Indian', 'Is there any egg in the naan, and is this gravy fully vegetarian?', '', '', 'Egg in some naan and desserts. Meat stock in some mixed-menu kitchens.', 'The easiest cuisine there is. South Indian spots often have fully vegetarian menus.', 6),
('Italian', 'Is there any meat stock, pancetta or anchovy in this?', 'Senza brodo di carne, senza pancetta, senza acciughe', 'no meat broth, no pancetta, no anchovies', 'Chicken stock in risotto and minestrone, anchovy in Caesar and puttanesca. Real Parmesan uses animal rennet.', 'Marinara, aglio e olio and margherita are usually good to go as they are.', 7),
('Middle Eastern', 'Is the lentil soup or the rice made with chicken stock?', '', '', 'Stock in rice and soups, meat in some stuffed grape leaves, falafel sharing a fryer with chicken.', 'A mezze spread of hummus, baba ghanoush, falafel and tabbouleh feeds the table cheap.', 8),
('Ethiopian', 'Can I get the veggie combo, the fasting one?', 'የጾም በያይነቱ', 'yetsom beyaynetu (fasting platter)', 'Spiced butter in some veggie dishes, if you skip dairy.', 'The veggie platter is made for sharing and usually one of the best deals on the menu.', 9);

-- First pick
insert into public.posts (author_id, kind, status, title, place, diet, body, link) values
(null, 'snack', 'tried', 'MorningStar Farms Buffalo Chik''n Nuggets', 'MorningStar Farms', 'vegan', 'Good protein, and a really helpful serving of it if you''re vegetarian. Eat them on a salad, with hot sauce or dressing, or just by themselves.

The label says about 14 g of protein per serving (5 nuggets). Contains wheat and soy.', 'https://www.instacart.com/products/16290822-morning-star-farms-meatless-chicken-wings-plant-based-protein-vegan-meat-buffalo-10-5-oz');
