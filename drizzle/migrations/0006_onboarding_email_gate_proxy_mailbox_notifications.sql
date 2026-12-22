ALTER TABLE public.onboarding_records
  ADD COLUMN IF NOT EXISTS immediate_access_requested boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS immediate_access_confirmed_at timestamptz;

-- Settings: allow the case support link.
ALTER TABLE public.onboarding_settings DROP CONSTRAINT onboarding_settings_safe_keys;
ALTER TABLE public.onboarding_settings ADD CONSTRAINT onboarding_settings_safe_keys
  CHECK (key = ANY (ARRAY['webmail_provider','webmail_url','course_url','vault_url','cases_url']));
INSERT INTO public.onboarding_settings (key, value) VALUES ('cases_url', 'https://cases.irise.academy')
  ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.get_onboarding_links()
 RETURNS TABLE(key text, value text)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT s.key, s.value FROM public.onboarding_settings s
  WHERE auth.uid() IS NOT NULL
    AND s.key IN ('webmail_provider', 'webmail_url', 'course_url', 'vault_url', 'cases_url');
$function$;

-- Email confirmation check, used only inside other server-side functions.
CREATE OR REPLACE FUNCTION public.onboarding_email_confirmed(_user uuid)
 RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = _user AND u.email_confirmed_at IS NOT NULL);
$function$;
REVOKE ALL ON FUNCTION public.onboarding_email_confirmed(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.onboarding_email_confirmed(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.acknowledge_onboarding_document(_document_id uuid, _signer_name text)
 RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE doc public.onboarding_documents;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  IF NOT public.onboarding_email_confirmed(auth.uid()) THEN RAISE EXCEPTION 'Confirm your email to continue'; END IF;
  IF length(trim(coalesce(_signer_name,''))) < 2 THEN RAISE EXCEPTION 'Type your full name'; END IF;
  SELECT * INTO doc FROM public.onboarding_documents WHERE id = _document_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Document not found'; END IF;
  IF doc.is_placeholder THEN RAISE EXCEPTION 'This document is not ready to sign yet'; END IF;
  INSERT INTO public.onboarding_acknowledgments (user_id, document_id, document_version, signer_name)
  VALUES (auth.uid(), doc.id, doc.version, trim(_signer_name)) ON CONFLICT DO NOTHING;
  PERFORM public.onboarding_log(auth.uid(), 'Document signed', doc.title || ' v' || doc.version);
END $function$;

CREATE OR REPLACE FUNCTION public.validate_discount_code(_code text)
 RETURNS integer
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE d public.discount_codes;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  IF NOT public.onboarding_email_confirmed(auth.uid()) THEN RAISE EXCEPTION 'Confirm your email to continue'; END IF;
  SELECT * INTO d FROM public.discount_codes WHERE code = upper(trim(_code));
  IF NOT FOUND OR NOT d.active THEN RAISE EXCEPTION 'That code is not valid'; END IF;
  IF d.expires_at IS NOT NULL AND d.expires_at < now() THEN RAISE EXCEPTION 'That code has expired'; END IF;
  IF d.max_redemptions IS NOT NULL AND d.redemptions >= d.max_redemptions THEN RAISE EXCEPTION 'That code has reached its limit'; END IF;
  UPDATE public.onboarding_records SET discount_code = d.code, updated_at = now() WHERE user_id = auth.uid();
  PERFORM public.onboarding_log(auth.uid(), 'Discount validated', d.code);
  RETURN d.percent;
END $function$;

-- Direct reservation by a signed-in student: live brand domains only, confirmed email, paid in this environment.
CREATE OR REPLACE FUNCTION public.request_student_mailbox(_local_part text, _domain text)
 RETURNS text
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE addr text; cur text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  IF NOT public.onboarding_email_confirmed(auth.uid()) THEN RAISE EXCEPTION 'Confirm your email to continue'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.course_purchases p WHERE p.user_id = auth.uid() AND p.status = 'paid' AND p.environment = public.current_app_env())
    THEN RAISE EXCEPTION 'Complete the course payment first'; END IF;
  IF _domain NOT IN ('beneficialtitleowner.com','beneficialtitleowner.co.uk') THEN RAISE EXCEPTION 'That domain is not allowed'; END IF;
  IF lower(_local_part) !~ '^[a-z0-9]([a-z0-9._-]{0,38}[a-z0-9])?$' THEN RAISE EXCEPTION 'Use 1-40 letters, numbers, dots, dashes or underscores'; END IF;
  IF public.is_reserved_mailbox_name(_local_part) THEN RAISE EXCEPTION 'That name is reserved. Please choose another'; END IF;
  addr := lower(_local_part) || '@' || _domain;
  SELECT mailbox_status INTO cur FROM public.onboarding_records WHERE user_id = auth.uid();
  IF cur IS NULL THEN RAISE EXCEPTION 'Start onboarding first'; END IF;
  IF cur NOT IN ('Not requested','Failed') THEN RAISE EXCEPTION 'A mailbox request is already in progress'; END IF;
  IF EXISTS (SELECT 1 FROM public.onboarding_records WHERE mailbox_address = addr AND user_id <> auth.uid()) THEN RAISE EXCEPTION 'That address is already taken'; END IF;
  UPDATE public.onboarding_records SET mailbox_address = addr, mailbox_status = 'Requested', mailbox_error = NULL, updated_at = now() WHERE user_id = auth.uid();
  PERFORM public.onboarding_log(auth.uid(), 'Mailbox requested', addr);
  RETURN addr;
END $function$;

-- Reservation made by the mailbox service after it has checked sign-in, confirmed email,
-- payment and which domain this environment may use. Not callable by students.
CREATE OR REPLACE FUNCTION public.reserve_student_mailbox(_user uuid, _local_part text, _domain text)
 RETURNS text
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE addr text; cur text;
BEGIN
  IF _user IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  IF NOT public.onboarding_email_confirmed(_user) THEN RAISE EXCEPTION 'Confirm your email to continue'; END IF;
  IF lower(coalesce(_domain,'')) !~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$' THEN RAISE EXCEPTION 'That domain is not allowed'; END IF;
  IF lower(_local_part) !~ '^[a-z0-9]([a-z0-9._-]{0,38}[a-z0-9])?$' THEN RAISE EXCEPTION 'Use 1-40 letters, numbers, dots, dashes or underscores'; END IF;
  IF public.is_reserved_mailbox_name(_local_part) THEN RAISE EXCEPTION 'That name is reserved. Please choose another'; END IF;
  addr := lower(_local_part) || '@' || lower(_domain);
  SELECT mailbox_status INTO cur FROM public.onboarding_records WHERE user_id = _user;
  IF cur IS NULL THEN RAISE EXCEPTION 'Start onboarding first'; END IF;
  IF cur NOT IN ('Not requested','Failed','Requested') THEN RAISE EXCEPTION 'A mailbox request is already in progress'; END IF;
  IF EXISTS (SELECT 1 FROM public.onboarding_records WHERE mailbox_address = addr AND user_id <> _user) THEN RAISE EXCEPTION 'That address is already taken'; END IF;
  UPDATE public.onboarding_records SET mailbox_address = addr, mailbox_status = 'Requested', mailbox_error = NULL, updated_at = now() WHERE user_id = _user;
  INSERT INTO public.onboarding_audit (user_id, actor_id, action, detail) VALUES (_user, _user, 'Mailbox requested', addr);
  RETURN addr;
END $function$;
REVOKE ALL ON FUNCTION public.reserve_student_mailbox(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_student_mailbox(uuid, text, text) TO service_role;

CREATE OR REPLACE FUNCTION public.admin_update_onboarding(_record_id uuid, _field text, _value text)
 RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE uid uuid;
BEGIN
  IF NOT public.is_admin(auth.uid()) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  SELECT user_id INTO uid FROM public.onboarding_records WHERE id = _record_id;
  IF uid IS NULL THEN RAISE EXCEPTION 'Record not found'; END IF;
  IF _field = 'application_status' AND _value IN ('Submitted','Approved','Needs review','Rejected') THEN
    UPDATE public.onboarding_records SET application_status = _value, updated_at = now() WHERE id = _record_id;
  ELSIF _field = 'mailbox_status' AND _value IN ('Not requested','Requested','Provisioning','Awaiting password','Active','Failed') THEN
    UPDATE public.onboarding_records SET mailbox_status = _value, updated_at = now() WHERE id = _record_id;
  ELSIF _field = 'mailbox_error' THEN
    UPDATE public.onboarding_records SET mailbox_error = _value, updated_at = now() WHERE id = _record_id;
  ELSIF _field = 'access_status' AND _value IN ('Locked','Granted') THEN
    UPDATE public.onboarding_records SET access_status = _value, access_set_by_staff = true, updated_at = now() WHERE id = _record_id;
  ELSIF _field = 'staff_notes' THEN
    UPDATE public.onboarding_records SET staff_notes = _value, updated_at = now() WHERE id = _record_id;
  ELSE RAISE EXCEPTION 'Invalid change';
  END IF;
  PERFORM public.onboarding_log(uid, 'Staff changed ' || _field, CASE WHEN _field = 'staff_notes' THEN 'notes updated' ELSE _value END);
END $function$;

-- One row per onboarding email event, so each email is handled once.
CREATE TABLE public.onboarding_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('payment_received','mailbox_ready','access_granted')),
  event_ref text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, kind, event_ref)
);
GRANT SELECT ON public.onboarding_notifications TO authenticated;
GRANT ALL ON public.onboarding_notifications TO service_role;
ALTER TABLE public.onboarding_notifications ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admins read onboarding notifications" ON public.onboarding_notifications
  FOR SELECT TO authenticated USING ((SELECT public.is_admin((SELECT auth.uid()))));