-- 物流会社をつくろう：クラウド保存（簡易ログイン 1・2・3）
-- Lecsy の Supabase に「間借り」する。Lecsy のテーブル・ログイン（auth.users）には一切触らない。
-- 名前はすべて lsim_ で始める。テーブルは直接読めない（RLS・権限なし）。下の 4 つの関数だけが入口。
-- 消す時：drop function public.lsim_login, public.lsim_list, public.lsim_load, public.lsim_save; drop table public.lsim_saves, public.lsim_accounts;

create table if not exists public.lsim_accounts (
  id smallint primary key check (id between 1 and 3),
  pw_hash text not null
);

create table if not exists public.lsim_saves (
  account smallint not null references public.lsim_accounts(id),
  slot text not null check (slot in ('quick', 'slot1', 'slot2', 'slot3', 'auto', 'auto-prev')),
  data text not null check (length(data) <= 2000000), -- gzip＋base64。2年遊んで約0.7MB。上限 2MB（Lecsy の容量を守る）
  summary text not null default '' check (length(summary) <= 200),
  saved_at timestamptz not null default now(),
  primary key (account, slot)
);

alter table public.lsim_accounts enable row level security;
alter table public.lsim_saves enable row level security;
revoke all on public.lsim_accounts, public.lsim_saves from anon, authenticated, public;

-- 見せる用の簡易ログイン：ID 1・2・3、パスワードはどれも 123（本当の秘密は置かない）
insert into public.lsim_accounts (id, pw_hash)
select i, extensions.crypt('123', extensions.gen_salt('bf')) from generate_series(1, 3) i
on conflict (id) do nothing;

create or replace function public.lsim_ok(p_id int, p_pw text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.lsim_accounts a where a.id = p_id and a.pw_hash = extensions.crypt(coalesce(p_pw, ''), a.pw_hash));
$$;
revoke all on function public.lsim_ok(int, text) from public, anon, authenticated;

create or replace function public.lsim_login(p_id int, p_pw text) returns boolean
language sql stable security definer set search_path = '' as $$ select public.lsim_ok(p_id, p_pw); $$;

create or replace function public.lsim_list(p_id int, p_pw text)
returns table (slot text, summary text, saved_at timestamptz, size int)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.lsim_ok(p_id, p_pw) then raise exception 'ID かパスワードが違います'; end if;
  return query select s.slot, s.summary, s.saved_at, length(s.data) from public.lsim_saves s where s.account = p_id;
end $$;

create or replace function public.lsim_load(p_id int, p_pw text, p_slot text) returns text
language plpgsql stable security definer set search_path = '' as $$
declare d text;
begin
  if not public.lsim_ok(p_id, p_pw) then raise exception 'ID かパスワードが違います'; end if;
  select s.data into d from public.lsim_saves s where s.account = p_id and s.slot = p_slot;
  return d;
end $$;

create or replace function public.lsim_save(p_id int, p_pw text, p_slot text, p_data text, p_summary text) returns timestamptz
language plpgsql security definer set search_path = '' as $$
begin
  if not public.lsim_ok(p_id, p_pw) then raise exception 'ID かパスワードが違います'; end if;
  if p_slot = 'auto-prev' then raise exception 'この枠には直接保存できません'; end if;
  if p_slot = 'auto' then -- 自動保存は 2 世代：1 つ前を予備に残す
    insert into public.lsim_saves (account, slot, data, summary, saved_at)
    select account, 'auto-prev', data, summary, saved_at from public.lsim_saves where account = p_id and slot = 'auto'
    on conflict (account, slot) do update set data = excluded.data, summary = excluded.summary, saved_at = excluded.saved_at;
  end if;
  insert into public.lsim_saves (account, slot, data, summary) values (p_id, p_slot, p_data, left(coalesce(p_summary, ''), 200))
  on conflict (account, slot) do update set data = excluded.data, summary = excluded.summary, saved_at = now();
  return now();
end $$;

revoke all on function public.lsim_login(int, text), public.lsim_list(int, text), public.lsim_load(int, text, text), public.lsim_save(int, text, text, text, text) from public, authenticated;
grant execute on function public.lsim_login(int, text), public.lsim_list(int, text), public.lsim_load(int, text, text), public.lsim_save(int, text, text, text, text) to anon;
