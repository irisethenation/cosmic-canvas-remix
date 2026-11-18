CREATE TABLE public.onboarding_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE,
  application_status text NOT NULL DEFAULT 'Submitted',
  mailbox_status text NOT NULL DEFAULT 'Not requested',
  mailbox_address text UNIQUE,
  mailbox_error text,
  access_status text NOT NULL DEFAULT 'Locked',
  discount_code text,
  staff_notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.onboarding_records TO authenticated;
GRANT ALL ON public.onboarding_records TO service_role;
ALTER TABLE public.onboarding_records ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Own onboarding record" ON public.onboarding_records FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin(auth.uid()));

CREATE TABLE public.discount_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  percent integer NOT NULL CHECK (percent BETWEEN 1 AND 100),
  paddle_discount_code text,
  expires_at timestamptz,
  max_redemptions integer,
  redemptions integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.discount_codes TO authenticated;
GRANT ALL ON public.discount_codes TO service_role;
ALTER TABLE public.discount_codes ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admins manage discounts" ON public.discount_codes FOR ALL TO authenticated USING (public.is_admin(auth.uid())) WITH CHECK (public.is_admin(auth.uid()));

CREATE TABLE public.onboarding_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL UNIQUE,
  title text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  content text NOT NULL,
  is_placeholder boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, UPDATE ON public.onboarding_documents TO authenticated;
GRANT ALL ON public.onboarding_documents TO service_role;
ALTER TABLE public.onboarding_documents ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Signed-in read documents" ON public.onboarding_documents FOR SELECT TO authenticated USING (true);
CREATE POLICY "Admins edit documents" ON public.onboarding_documents FOR UPDATE TO authenticated USING (public.is_admin(auth.uid())) WITH CHECK (public.is_admin(auth.uid()));

CREATE OR REPLACE FUNCTION public.bump_document_version() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.content IS DISTINCT FROM OLD.content OR NEW.title IS DISTINCT FROM OLD.title THEN
    NEW.version := OLD.version + 1;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER onboarding_documents_version BEFORE UPDATE ON public.onboarding_documents FOR EACH ROW EXECUTE FUNCTION public.bump_document_version();

INSERT INTO public.onboarding_documents (key, title, content) VALUES
 ('student_nda', 'Student Non-Disclosure Agreement', '[PLACEHOLDER — approved NDA wording has not been added yet. Staff: replace this text in the admin onboarding console.]'),
 ('student_policies', 'Student Policies', '[PLACEHOLDER — approved student policy wording has not been added yet. Staff: replace this text in the admin onboarding console.]');

CREATE TABLE public.onboarding_acknowledgments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  document_id uuid NOT NULL REFERENCES public.onboarding_documents(id),
  document_version integer NOT NULL,
  signer_name text NOT NULL,
  signed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, document_id, document_version)
);
GRANT SELECT ON public.onboarding_acknowledgments TO authenticated;
GRANT ALL ON public.onboarding_acknowledgments TO service_role;
ALTER TABLE public.onboarding_acknowledgments ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Own acknowledgments" ON public.onboarding_acknowledgments FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin(auth.uid()));

CREATE TABLE public.onboarding_settings (
  key text PRIMARY KEY,
  value text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE ON public.onboarding_settings TO authenticated;
GRANT ALL ON public.onboarding_settings TO service_role;
ALTER TABLE public.onboarding_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Signed-in read settings" ON public.onboarding_settings FOR SELECT TO authenticated USING (true);
CREATE POLICY "Admins insert settings" ON public.onboarding_settings FOR INSERT TO authenticated WITH CHECK (public.is_admin(auth.uid()));
CREATE POLICY "Admins update settings" ON public.onboarding_settings FOR UPDATE TO authenticated USING (public.is_admin(auth.uid())) WITH CHECK (public.is_admin(auth.uid()));
INSERT INTO public.onboarding_settings (key, value) VALUES ('webmail_provider','SOGo'),('webmail_url',NULL),('course_url','https://course.irise.academy'),('vault_url','https://files.irise.academy');

CREATE TABLE public.onboarding_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid,
  actor_id uuid,
  action text NOT NULL,
  detail text,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.onboarding_audit TO authenticated;
GRANT ALL ON public.onboarding_audit TO service_role;
ALTER TABLE public.onboarding_audit ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admins read audit" ON public.onboarding_audit FOR SELECT TO authenticated USING (public.is_admin(auth.uid()));

CREATE OR REPLACE FUNCTION public.onboarding_log(_user uuid, _action text, _detail text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO public.onboarding_audit (user_id, actor_id, action, detail) VALUES (_user, auth.uid(), _action, _detail);
$$;
REVOKE EXECUTE ON FUNCTION public.onboarding_log(uuid,text,text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.ensure_my_onboarding() RETURNS public.onboarding_records
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.onboarding_records;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT * INTO r FROM public.onboarding_records WHERE user_id = auth.uid();
  IF NOT FOUND THEN
    INSERT INTO public.onboarding_records (user_id) VALUES (auth.uid()) RETURNING * INTO r;
    PERFORM public.onboarding_log(auth.uid(), 'Onboarding started', NULL);
  END IF;
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION public.request_student_mailbox(_local_part text, _domain text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE addr text; cur text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  IF _domain NOT IN ('beneficialtitleowner.com','beneficialtitleowner.co.uk') THEN RAISE EXCEPTION 'That domain is not allowed'; END IF;
  IF lower(_local_part) !~ '^[a-z0-9]([a-z0-9._-]{0,38}[a-z0-9])?$' THEN RAISE EXCEPTION 'Use 1-40 letters, numbers, dots, dashes or underscores'; END IF;
  addr := lower(_local_part) || '@' || _domain;
  SELECT mailbox_status INTO cur FROM public.onboarding_records WHERE user_id = auth.uid();
  IF cur IS NULL THEN RAISE EXCEPTION 'Start onboarding first'; END IF;
  IF cur NOT IN ('Not requested','Failed') THEN RAISE EXCEPTION 'A mailbox request is already in progress'; END IF;
  IF EXISTS (SELECT 1 FROM public.onboarding_records WHERE mailbox_address = addr AND user_id <> auth.uid()) THEN RAISE EXCEPTION 'That address is already taken'; END IF;
  UPDATE public.onboarding_records SET mailbox_address = addr, mailbox_status = 'Requested', mailbox_error = NULL, updated_at = now() WHERE user_id = auth.uid();
  PERFORM public.onboarding_log(auth.uid(), 'Mailbox requested', addr);
  RETURN addr;
END $$;

CREATE OR REPLACE FUNCTION public.validate_discount_code(_code text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d public.discount_codes;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT * INTO d FROM public.discount_codes WHERE code = upper(trim(_code));
  IF NOT FOUND OR NOT d.active THEN RAISE EXCEPTION 'That code is not valid'; END IF;
  IF d.expires_at IS NOT NULL AND d.expires_at < now() THEN RAISE EXCEPTION 'That code has expired'; END IF;
  IF d.max_redemptions IS NOT NULL AND d.redemptions >= d.max_redemptions THEN RAISE EXCEPTION 'That code has reached its limit'; END IF;
  UPDATE public.onboarding_records SET discount_code = d.code, updated_at = now() WHERE user_id = auth.uid();
  PERFORM public.onboarding_log(auth.uid(), 'Discount validated', d.code);
  RETURN d.percent;
END $$;

CREATE OR REPLACE FUNCTION public.acknowledge_onboarding_document(_document_id uuid, _signer_name text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE doc public.onboarding_documents;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  IF length(trim(coalesce(_signer_name,''))) < 2 THEN RAISE EXCEPTION 'Type your full name'; END IF;
  SELECT * INTO doc FROM public.onboarding_documents WHERE id = _document_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Document not found'; END IF;
  IF doc.is_placeholder THEN RAISE EXCEPTION 'This document is not ready to sign yet'; END IF;
  INSERT INTO public.onboarding_acknowledgments (user_id, document_id, document_version, signer_name)
  VALUES (auth.uid(), doc.id, doc.version, trim(_signer_name)) ON CONFLICT DO NOTHING;
  PERFORM public.onboarding_log(auth.uid(), 'Document signed', doc.title || ' v' || doc.version);
END $$;

CREATE OR REPLACE FUNCTION public.admin_update_onboarding(_record_id uuid, _field text, _value text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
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
    UPDATE public.onboarding_records SET access_status = _value, updated_at = now() WHERE id = _record_id;
  ELSIF _field = 'staff_notes' THEN
    UPDATE public.onboarding_records SET staff_notes = _value, updated_at = now() WHERE id = _record_id;
  ELSE RAISE EXCEPTION 'Invalid change';
  END IF;
  PERFORM public.onboarding_log(uid, 'Staff changed ' || _field, CASE WHEN _field = 'staff_notes' THEN 'notes updated' ELSE _value END);
END $$;

CREATE OR REPLACE FUNCTION public.admin_list_onboarding() RETURNS TABLE (
  id uuid, user_id uuid, email text, application_status text, mailbox_status text, mailbox_address text,
  mailbox_error text, access_status text, discount_code text, staff_notes text, paid boolean, signed_count bigint, updated_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_admin(auth.uid()) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  RETURN QUERY SELECT r.id, r.user_id, u.email::text, r.application_status, r.mailbox_status, r.mailbox_address,
    r.mailbox_error, r.access_status, r.discount_code, r.staff_notes,
    EXISTS (SELECT 1 FROM public.course_purchases p WHERE p.user_id = r.user_id AND p.status = 'completed'),
    (SELECT count(*) FROM public.onboarding_acknowledgments a WHERE a.user_id = r.user_id), r.updated_at
  FROM public.onboarding_records r LEFT JOIN auth.users u ON u.id = r.user_id ORDER BY r.updated_at DESC;
END $$;

REVOKE EXECUTE ON FUNCTION public.ensure_my_onboarding(), public.request_student_mailbox(text,text), public.validate_discount_code(text),
  public.acknowledge_onboarding_document(uuid,text), public.admin_update_onboarding(uuid,text,text), public.admin_list_onboarding() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ensure_my_onboarding(), public.request_student_mailbox(text,text), public.validate_discount_code(text),
  public.acknowledge_onboarding_document(uuid,text), public.admin_update_onboarding(uuid,text,text), public.admin_list_onboarding() TO authenticated;