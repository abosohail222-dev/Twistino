-- =====================================================================
-- إعداد قاعدة البيانات لمشروع تويستينو (Twistino) على نفس تصميم "صباح"
-- شغّل الملف ده مرة واحدة في Supabase → SQL Editor على البروجكت الجديد.
-- بيعمل: الجداول، الصلاحيات (RLS)، الدوال، سجل العمليات، ومكان حفظ مرفقات الفواتير.
-- ما فيهوش أي بيانات من صباح.
-- =====================================================================

-- ---------- الجداول ----------
create sequence if not exists public.audit_log_id_seq;

create table if not exists public.branches (
  id uuid default gen_random_uuid() not null,
  name text not null,
  sort integer default 0 not null,
  created_at timestamp with time zone default now() not null,
  constraint branches_name_key UNIQUE (name),
  constraint branches_pkey PRIMARY KEY (id)
);

create table if not exists public.profiles (
  id uuid not null,
  email text,
  full_name text,
  role text,
  branch_id uuid,
  created_at timestamp with time zone default now() not null,
  constraint profiles_pkey PRIMARY KEY (id),
  constraint manager_needs_branch CHECK (((role IS DISTINCT FROM 'manager'::text) OR (branch_id IS NOT NULL))),
  constraint profiles_role_check CHECK ((role = ANY (ARRAY['admin'::text, 'manager'::text, 'owner'::text])))
);

create table if not exists public.settings (
  key text not null,
  value jsonb not null,
  constraint settings_pkey PRIMARY KEY (key)
);

create table if not exists public.month_data (
  branch_id uuid not null,
  y integer not null,
  m integer not null,
  data jsonb not null,
  version integer default 1 not null,
  updated_at timestamp with time zone default now() not null,
  updated_by uuid,
  constraint month_data_pkey PRIMARY KEY (branch_id, y, m),
  constraint month_data_m_check CHECK (((m >= 0) AND (m <= 11)))
);

create table if not exists public.branch_items (
  branch_id uuid not null,
  items jsonb default '[]'::jsonb not null,
  version integer default 1 not null,
  updated_at timestamp with time zone default now() not null,
  updated_by uuid,
  constraint branch_items_pkey PRIMARY KEY (branch_id)
);

create table if not exists public.audit_log (
  id bigint default nextval('audit_log_id_seq'::regclass) not null,
  at timestamp with time zone default now() not null,
  user_id uuid,
  email text,
  branch_id uuid,
  action text not null,
  target text,
  detail jsonb,
  constraint audit_log_pkey PRIMARY KEY (id)
);
alter sequence public.audit_log_id_seq owned by public.audit_log.id;

alter table public.branch_items add constraint branch_items_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE;
alter table public.month_data add constraint month_data_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE;
alter table public.profiles add constraint profiles_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE SET NULL;
alter table public.profiles add constraint profiles_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;

alter table public.audit_log enable row level security;
alter table public.branch_items enable row level security;
alter table public.branches enable row level security;
alter table public.month_data enable row level security;
alter table public.profiles enable row level security;
alter table public.settings enable row level security;

-- ---------- الدوال ----------
CREATE OR REPLACE FUNCTION public.my_role()
 RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$ select role from public.profiles where id = auth.uid() $function$;

CREATE OR REPLACE FUNCTION public.my_branch()
 RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$ select branch_id from public.profiles where id = auth.uid() $function$;

CREATE OR REPLACE FUNCTION public.can_read(b uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$ select coalesce(public.my_role() in ('admin','owner'), false)
       or (public.my_role() = 'manager' and public.my_branch() = b) $function$;

CREATE OR REPLACE FUNCTION public.can_write(b uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$ select coalesce(public.my_role() = 'admin', false)
       or (public.my_role() = 'manager' and public.my_branch() = b) $function$;

CREATE OR REPLACE FUNCTION public.can_read_folder(folder text)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$ select coalesce((select public.can_read(b.id) from public.branches b where b.id::text = folder), false) $function$;

CREATE OR REPLACE FUNCTION public.can_write_folder(folder text)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$ select coalesce((select public.can_write(b.id) from public.branches b where b.id::text = folder), false) $function$;

CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
begin
  insert into public.profiles (id, email) values (new.id, new.email)
  on conflict (id) do nothing;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.jsonb_diff_count(a jsonb, b jsonb)
 RETURNS integer LANGUAGE plpgsql IMMUTABLE
AS $function$
declare n int := 0; i int; k text;
begin
  if jsonb_typeof(a) = 'array' and jsonb_typeof(b) = 'array' then
    for i in 0 .. greatest(jsonb_array_length(a), jsonb_array_length(b)) - 1 loop
      if (a -> i) is distinct from (b -> i) then n := n + 1; end if;
    end loop;
  elsif jsonb_typeof(a) = 'object' and jsonb_typeof(b) = 'object' then
    for k in select jsonb_object_keys(a) union select jsonb_object_keys(b) loop
      if (a -> k) is distinct from (b -> k) then n := n + 1; end if;
    end loop;
  end if;
  return n;
end $function$;

CREATE OR REPLACE FUNCTION public.jsonb_len(v jsonb)
 RETURNS integer LANGUAGE sql IMMUTABLE
AS $function$
  select case jsonb_typeof(v)
    when 'array' then jsonb_array_length(v)
    when 'object' then (select count(*)::int from jsonb_object_keys(v))
    else null end
$function$;

CREATE OR REPLACE FUNCTION public.jsonb_summary(v jsonb)
 RETURNS jsonb LANGUAGE sql IMMUTABLE
AS $function$
  select case
    when jsonb_typeof(v) in ('array','object') then to_jsonb(public.jsonb_len(v))
    when jsonb_typeof(v) in ('number','string') then v
    else null end
$function$;

CREATE OR REPLACE FUNCTION public.audit_row()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare
  em text; k text; ch jsonb := '[]'::jsonb; o jsonb; nw jsonb;
  b uuid; tgt text; act text;
begin
  select email into em from public.profiles where id = auth.uid();
  if tg_table_name = 'month_data' then
    b := coalesce(new.branch_id, old.branch_id);
    tgt := coalesce(new.y, old.y) || '-' || lpad((coalesce(new.m, old.m) + 1)::text, 2, '0');
    if tg_op = 'UPDATE' then
      for k in select jsonb_object_keys(new.data) union select jsonb_object_keys(old.data) loop
        o := old.data -> k; nw := new.data -> k;
        if o is distinct from nw then
          ch := ch || jsonb_build_array(jsonb_build_object(
            'k', k, 'from', public.jsonb_summary(o),
            'to',   public.jsonb_summary(nw),
            'n', public.jsonb_diff_count(o, nw)));
        end if;
      end loop;
      if jsonb_array_length(ch) = 0 then return new; end if;
    end if;
  else
    b := coalesce(new.branch_id, old.branch_id);
    tgt := 'items';
    if tg_op = 'UPDATE' then
      if new.items is not distinct from old.items then return new; end if;
      ch := jsonb_build_array(jsonb_build_object('k','items','from',public.jsonb_len(old.items),'to',public.jsonb_len(new.items),'n',public.jsonb_diff_count(old.items,new.items)));
    end if;
  end if;
  act := lower(tg_op);
  insert into public.audit_log (user_id, email, branch_id, action, target, detail)
  values (auth.uid(), em, b, act, tgt, jsonb_build_object('changed', ch));
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.keep_one_admin()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
begin
  if (tg_op = 'DELETE' and old.role = 'admin')
     or (tg_op = 'UPDATE' and old.role = 'admin' and new.role is distinct from 'admin') then
    if not exists (select 1 from public.profiles where role = 'admin' and id <> old.id) then
      raise exception 'لا يمكن إزالة آخر مدير للنظام';
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.log_event(p_action text, p_detail jsonb DEFAULT '{}'::jsonb)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
begin
  if public.my_role() is null then return; end if;
  insert into public.audit_log (user_id, email, branch_id, action, detail)
  select auth.uid(), p.email, p.branch_id, left(p_action, 40), p_detail from public.profiles p where p.id = auth.uid();
end $function$;

CREATE OR REPLACE FUNCTION public.save_items(p_branch uuid, p_items jsonb, p_ver integer)
 RETURNS integer LANGUAGE plpgsql SET search_path TO 'public'
AS $function$
declare nv int;
begin
  if p_ver = 0 then
    insert into public.branch_items (branch_id, items) values (p_branch, p_items)
    on conflict do nothing returning version into nv;
    return nv;
  end if;
  update public.branch_items set items = p_items, version = version + 1
   where branch_id = p_branch and version = p_ver
  returning version into nv;
  return nv;
end $function$;

CREATE OR REPLACE FUNCTION public.save_month(p_branch uuid, p_y integer, p_m integer, p_data jsonb, p_ver integer)
 RETURNS integer LANGUAGE plpgsql SET search_path TO 'public'
AS $function$
declare nv int;
begin
  if p_ver = 0 then
    insert into public.month_data (branch_id, y, m, data) values (p_branch, p_y, p_m, p_data)
    on conflict do nothing returning version into nv;
    return nv;
  end if;
  update public.month_data set data = p_data, version = version + 1
   where branch_id = p_branch and y = p_y and m = p_m and version = p_ver
  returning version into nv;
  return nv;
end $function$;

CREATE OR REPLACE FUNCTION public.stamp_row()
 RETURNS trigger LANGUAGE plpgsql
AS $function$
begin
  new.updated_by := auth.uid();
  new.updated_at := now();
  return new;
end $function$;

-- ---------- التريجرز ----------
CREATE TRIGGER audit_items AFTER INSERT OR DELETE OR UPDATE ON public.branch_items FOR EACH ROW EXECUTE FUNCTION audit_row();
CREATE TRIGGER audit_month AFTER INSERT OR DELETE OR UPDATE ON public.month_data FOR EACH ROW EXECUTE FUNCTION audit_row();
CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION handle_new_user();
CREATE TRIGGER keep_one_admin_trg BEFORE DELETE OR UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION keep_one_admin();
CREATE TRIGGER stamp_items BEFORE INSERT OR UPDATE ON public.branch_items FOR EACH ROW EXECUTE FUNCTION stamp_row();
CREATE TRIGGER stamp_month BEFORE INSERT OR UPDATE ON public.month_data FOR EACH ROW EXECUTE FUNCTION stamp_row();

-- ---------- الصلاحيات (RLS) ----------
create policy "audit_select" on public.audit_log as PERMISSIVE for SELECT to authenticated using ((my_role() = 'admin'::text));
create policy "items_select" on public.branch_items as PERMISSIVE for SELECT to authenticated using (can_read(branch_id));
create policy "items_write" on public.branch_items as PERMISSIVE for ALL to authenticated using (can_write(branch_id)) with check (can_write(branch_id));
create policy "branches_admin" on public.branches as PERMISSIVE for ALL to authenticated using ((my_role() = 'admin'::text)) with check ((my_role() = 'admin'::text));
create policy "branches_select" on public.branches as PERMISSIVE for SELECT to authenticated using (can_read(id));
create policy "month_select" on public.month_data as PERMISSIVE for SELECT to authenticated using (can_read(branch_id));
create policy "month_write" on public.month_data as PERMISSIVE for ALL to authenticated using (can_write(branch_id)) with check (can_write(branch_id));
create policy "profiles_admin_update" on public.profiles as PERMISSIVE for UPDATE to authenticated using ((my_role() = 'admin'::text)) with check ((my_role() = 'admin'::text));
create policy "profiles_select" on public.profiles as PERMISSIVE for SELECT to authenticated using (((id = auth.uid()) OR (my_role() = 'admin'::text)));
create policy "settings_admin" on public.settings as PERMISSIVE for ALL to authenticated using ((my_role() = 'admin'::text)) with check ((my_role() = 'admin'::text));
create policy "settings_select" on public.settings as PERMISSIVE for SELECT to authenticated using ((my_role() IS NOT NULL));

-- ---------- مرفقات الفواتير (Storage) ----------
insert into storage.buckets (id, name, public) values ('invoices', 'invoices', false) on conflict (id) do nothing;
create policy "inv_delete" on storage.objects as PERMISSIVE for DELETE to authenticated using (((bucket_id = 'invoices'::text) AND can_write_folder((storage.foldername(name))[1])));
create policy "inv_insert" on storage.objects as PERMISSIVE for INSERT to authenticated with check (((bucket_id = 'invoices'::text) AND can_write_folder((storage.foldername(name))[1])));
create policy "inv_select" on storage.objects as PERMISSIVE for SELECT to authenticated using (((bucket_id = 'invoices'::text) AND can_read_folder((storage.foldername(name))[1])));
create policy "inv_update" on storage.objects as PERMISSIVE for UPDATE to authenticated using (((bucket_id = 'invoices'::text) AND can_write_folder((storage.foldername(name))[1])));

grant usage, select on sequence public.audit_log_id_seq to authenticated;

-- ---------- البيانات الأولية (غيّر الأسماء براحتك) ----------
insert into public.settings (key, value) values
  ('company', to_jsonb('تويستينو'::text)),
  ('currency', to_jsonb('ر.س'::text))
on conflict (key) do nothing;

insert into public.branches (name, sort) values ('فرع 1', 1), ('فرع 2', 2) on conflict (name) do nothing;

-- ---------- بعد ما تعمل حساب الأدمن من Authentication → Users ----------
-- شيل علامتي -- من أول السطر اللي تحت وحط إيميلك، وشغّله لوحده:
-- update public.profiles set role = 'admin' where email = 'your@email.com';
