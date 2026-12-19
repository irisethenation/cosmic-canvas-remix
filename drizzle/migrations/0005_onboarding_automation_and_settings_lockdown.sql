-- 1. Lock onboarding_settings to admins; students get safe links through an RPC
DROP POLICY IF EXISTS "Signed-in read settings" ON public.onboarding_settings;
CREATE POLICY "Admins read settings" ON public.onboarding_settings
  FOR SELECT TO authenticated
  USING ((select public.is_admin((select auth.uid()))));

ALTER TABLE public.onboarding_settings
  ADD CONSTRAINT onboarding_settings_safe_keys
  CHECK (key IN ('webmail_provider', 'webmail_url', 'course_url', 'vault_url'));

CREATE OR REPLACE FUNCTION public.get_onboarding_links()
RETURNS TABLE(key text, value text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  SELECT s.key, s.value FROM public.onboarding_settings s
  WHERE auth.uid() IS NOT NULL
    AND s.key IN ('webmail_provider', 'webmail_url', 'course_url', 'vault_url');
$$;
REVOKE EXECUTE ON FUNCTION public.get_onboarding_links() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_onboarding_links() TO authenticated, service_role;

-- 2. Staff override flag
ALTER TABLE public.onboarding_records
  ADD COLUMN IF NOT EXISTS access_set_by_staff boolean NOT NULL DEFAULT false;

GRANT ALL ON public.onboarding_records, public.onboarding_audit TO service_role;
GRANT SELECT ON public.course_purchases, public.user_roles TO service_role;

-- 3. Reserved mailbox names
CREATE OR REPLACE FUNCTION public.is_reserved_mailbox_name(_local text)
RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path TO 'public'
AS $$
  SELECT regexp_replace(lower(coalesce(_local, '')), '[._-]', '', 'g') = ANY (ARRAY[
    'admin','administrator','root','sysadmin','system','postmaster','hostmaster','webmaster',
    'abuse','security','noc','support','help','helpdesk','service','billing','accounts','account',
    'payments','invoice','invoices','finance','info','sales','contact','enquiries','hello','office',
    'team','staff','mail','email','mailerdaemon','noreply','donotreply','bounce','legal','compliance',
    'privacy','dpo','press','media','marketing','newsletter','hr','jobs','careers','ceo','director',
    'owner','test','www','ftp','smtp','imap','pop','api','dev','null','irise','academy',
    'iriseacademy','beneficialtitleowner','morpheus','trinity','moderator','official'
  ]);
$$;

CREATE OR REPLACE FUNCTION public.request_student_mailbox(_local_part text, _domain text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE addr text; cur text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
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

-- 4. Automatic access grant
CREATE OR REPLACE FUNCTION public.onboarding_try_grant(_user uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE r public.onboarding_records; env text;
BEGIN
  SELECT * INTO r FROM public.onboarding_records WHERE user_id = _user FOR UPDATE;
  IF NOT FOUND OR r.access_status = 'Granted' OR r.access_set_by_staff OR r.mailbox_status <> 'Active' THEN RETURN; END IF;
  SELECT string_agg(DISTINCT p.environment, ', ') INTO env
    FROM public.course_purchases p WHERE p.user_id = _user AND p.status = 'paid';
  IF env IS NULL THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.onboarding_documents) OR EXISTS (
    SELECT 1 FROM public.onboarding_documents d
    WHERE d.is_placeholder OR NOT EXISTS (
      SELECT 1 FROM public.onboarding_acknowledgments a
      WHERE a.user_id = _user AND a.document_id = d.id AND a.document_version = d.version)
  ) THEN RETURN; END IF;
  UPDATE public.onboarding_records SET access_status = 'Granted', updated_at = now() WHERE id = r.id;
  INSERT INTO public.onboarding_audit (user_id, actor_id, action, detail)
  VALUES (_user, NULL, 'Access granted automatically', 'Payment (' || env || '), mailbox active, documents signed');
END $$;

CREATE OR REPLACE FUNCTION public.onboarding_try_grant_trg()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
BEGIN
  PERFORM public.onboarding_try_grant(NEW.user_id);
  RETURN NULL;
END $$;

REVOKE EXECUTE ON FUNCTION public.onboarding_try_grant(uuid) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.onboarding_try_grant_trg() FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.onboarding_try_grant(uuid) TO service_role;

CREATE TRIGGER onboarding_grant_on_purchase
  AFTER INSERT OR UPDATE OF status ON public.course_purchases
  FOR EACH ROW EXECUTE FUNCTION public.onboarding_try_grant_trg();
CREATE TRIGGER onboarding_grant_on_mailbox
  AFTER INSERT OR UPDATE OF mailbox_status ON public.onboarding_records
  FOR EACH ROW EXECUTE FUNCTION public.onboarding_try_grant_trg();
CREATE TRIGGER onboarding_grant_on_signature
  AFTER INSERT ON public.onboarding_acknowledgments
  FOR EACH ROW EXECUTE FUNCTION public.onboarding_try_grant_trg();

-- 5. Staff changes to access are remembered so the automatic step leaves them alone
CREATE OR REPLACE FUNCTION public.admin_update_onboarding(_record_id uuid, _field text, _value text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE uid uuid;
BEGIN
  IF NOT public.is_admin(auth.uid()) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  SELECT user_id INTO uid FROM public.onboarding_records WHERE id = _record_id;
  IF uid IS NULL THEN RAISE EXCEPTION 'Record not found'; END IF;
  IF _field = 'application_status' AND _value IN ('Submitted','Approved','Needs review','Rejected') THEN
    UPDATE public.onboarding_records SET application_status = _value, updated_at = now() WHERE id = _record_id;
  ELSIF _field = 'mailbox_status' AND _value IN ('Not requested','Requested','Provisioning','Active','Failed') THEN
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