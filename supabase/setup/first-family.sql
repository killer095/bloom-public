-- Run as the database owner after creating and confirming the first Auth user.
-- Set owner_email and family_name with psql -v.
\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('bloom_setup.owner_email', :'owner_email', true) AS setup_owner,
       set_config('bloom_setup.family_name', :'family_name', true) AS setup_family \gset

DO $$
DECLARE
    owner_email text := lower(btrim(current_setting('bloom_setup.owner_email')));
    family_name text := btrim(current_setting('bloom_setup.family_name'));
    owner_user uuid;
    family uuid;
BEGIN
    SELECT id INTO STRICT owner_user FROM auth.users
    WHERE lower(email) = owner_email AND email_confirmed_at IS NOT NULL
        AND coalesce(banned_until, '-infinity'::timestamptz) <= now()
    FOR UPDATE;
    SELECT household_id INTO family FROM bloom_web.members WHERE user_id=owner_user;
    IF family IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM bloom_web.family_owners WHERE household_id=family AND owner_id=owner_user) THEN
            RAISE EXCEPTION 'This account already belongs to another Bloom family';
        END IF;
        RETURN;
    END IF;
    INSERT INTO bloom_web.households (name) VALUES (family_name) RETURNING id INTO family;
    INSERT INTO bloom_web.members VALUES (owner_user, family);
    INSERT INTO bloom_web.family_owners VALUES (family, owner_user);
END;
$$;
COMMIT;
