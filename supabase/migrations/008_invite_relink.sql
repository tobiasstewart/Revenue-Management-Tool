-- ============================================================
-- 008_invite_relink.sql
-- A login deleted and recreated in the Supabase dashboard (same email) lost
-- its firm: deleting the auth user cascades its public.users row away, and
-- the invite was already accepted, so the confirm trigger skipped it.
--
-- Now an invite also links a confirmed login when NO public.users row has
-- that email any more — i.e. the person's previous login was deleted. A
-- deactivated user (users row kept, is_active = false) is never relinked.
--
-- To remove someone for good, deactivate them, or delete their user_invites
-- row as well as their login — otherwise confirming that email again (a new
-- dashboard user, or a sign-up if sign-ups are on) restores their access.
-- ============================================================

CREATE OR REPLACE FUNCTION public.handle_auth_user_confirmed()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  inv public.user_invites%ROWTYPE;
BEGIN
  IF NEW.email_confirmed_at IS NULL OR NEW.email IS NULL THEN
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM public.users WHERE id = NEW.id) THEN
    RETURN NEW;
  END IF;

  SELECT * INTO inv
  FROM public.user_invites i
  WHERE lower(i.email) = lower(NEW.email)
    AND (i.accepted_at IS NULL
         OR NOT EXISTS (SELECT 1 FROM public.users u WHERE lower(u.email) = lower(i.email)));
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.users (id, firm_id, email, full_name, role)
  VALUES (NEW.id, inv.firm_id, NEW.email, inv.full_name, inv.role);

  UPDATE public.user_invites SET accepted_at = now() WHERE id = inv.id;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.handle_auth_user_confirmed() FROM PUBLIC, anon, authenticated;
