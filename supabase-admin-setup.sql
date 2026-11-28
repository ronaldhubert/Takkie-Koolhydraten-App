-- ============================================================================
-- TAKKIE & SIEP KETO TRACKER: BEHEERDER (ADMIN IMPERSONATIE) SETUP VOOR SUPABASE
-- Plak dit script in de Supabase SQL Editor en klik op "Run"
-- ============================================================================

-- 1. Voeg 'is_admin' en 'email' toe aan de 'profiles' tabel
alter table public.profiles add column if not exists is_admin boolean default false;
alter table public.profiles add column if not exists email text;

-- 2. Vul het e-mailadres in 'profiles' automatisch bij vanuit auth.users (voor bestaande gebruikers)
update public.profiles p
set email = u.email
from auth.users u
where p.id = u.id and (p.email is null or p.email = '');

-- 3. Hulpfunctie om veilig (zonder oneindige RLS-recursie) te controleren of de ingelogde gebruiker beheerder is
create or replace function public.is_current_user_admin()
returns boolean
language sql
security definer
set search_path = public
stable
as $$
    select coalesce(
        (select is_admin from public.profiles where id = auth.uid()),
        false
    );
$$;

-- 4. Functie waarmee een beheerder de lijst van alle gebruikers (inclusief e-mail en weergavenaam) kan ophalen
create or replace function public.admin_list_users()
returns table (
    id uuid,
    email text,
    display_name text,
    is_admin boolean
)
language sql
security definer
set search_path = public
stable
as $$
    select
        u.id,
        u.email::text,
        coalesce(nullif(p.display_name, ''), split_part(u.email::text, '@', 1)) as display_name,
        coalesce(p.is_admin, false) as is_admin
    from auth.users u
    left join public.profiles p on p.id = u.id
    where public.is_current_user_admin() = true
    order by u.email asc;
$$;

-- 5. RLS Policies: geef beheerders volledige lees-, schrijf-, update- en verwijderrechten op alle gebruikerstabellen
-- PROFILES
drop policy if exists "Beheerders hebben volledige toegang tot profiles" on public.profiles;
create policy "Beheerders hebben volledige toegang tot profiles"
on public.profiles for all to authenticated
using (public.is_current_user_admin() or id = auth.uid())
with check (public.is_current_user_admin() or id = auth.uid());

-- DAILY_LOGS
drop policy if exists "Beheerders hebben volledige toegang tot daily_logs" on public.daily_logs;
create policy "Beheerders hebben volledige toegang tot daily_logs"
on public.daily_logs for all to authenticated
using (public.is_current_user_admin() or user_id = auth.uid())
with check (public.is_current_user_admin() or user_id = auth.uid());

-- MEALS
drop policy if exists "Beheerders hebben volledige toegang tot meals" on public.meals;
create policy "Beheerders hebben volledige toegang tot meals"
on public.meals for all to authenticated
using (public.is_current_user_admin() or user_id = auth.uid())
with check (public.is_current_user_admin() or user_id = auth.uid());

-- RECIPES
drop policy if exists "Beheerders hebben volledige toegang tot recipes" on public.recipes;
create policy "Beheerders hebben volledige toegang tot recipes"
on public.recipes for all to authenticated
using (public.is_current_user_admin() or user_id = auth.uid())
with check (public.is_current_user_admin() or user_id = auth.uid());

-- SAVED_ITEMS (FAVORIETEN)
drop policy if exists "Beheerders hebben volledige toegang tot saved_items" on public.saved_items;
create policy "Beheerders hebben volledige toegang tot saved_items"
on public.saved_items for all to authenticated
using (public.is_current_user_admin() or user_id = auth.uid())
with check (public.is_current_user_admin() or user_id = auth.uid());

-- ============================================================================
-- HOE MAAK JE EEN GEBRUIKER BEHEERDER IN DE DATABASE?
-- Voer bijvoorbeeld onderstaande query uit met jouw e-mailadres:
--
-- update public.profiles
-- set is_admin = true
-- where email = 'jouw-email@voorbeeld.nl';
-- ============================================================================
