-- 1. Lessons: a purchase opens lessons only once onboarding access is Granted.
CREATE OR REPLACE FUNCTION public.my_onboarding_granted()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT EXISTS (SELECT 1 FROM public.onboarding_records r WHERE r.user_id = auth.uid() AND r.access_status = 'Granted');
$$;
REVOKE ALL ON FUNCTION public.my_onboarding_granted() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.my_onboarding_granted() TO anon, authenticated, service_role;

DROP POLICY "Users can view lessons of accessible courses" ON public.lessons;
CREATE POLICY "Users can view lessons of accessible courses" ON public.lessons FOR SELECT TO public
USING (
  is_published = true AND (
    is_free = true OR (
      auth.uid() IS NOT NULL AND (
        (public.my_onboarding_granted() AND EXISTS (
          SELECT 1 FROM public.course_purchases cp JOIN public.modules m ON m.course_id = cp.course_id
          WHERE cp.user_id = auth.uid() AND cp.status = 'paid' AND cp.environment = public.current_app_env() AND m.id = lessons.module_id))
        OR EXISTS (
          SELECT 1 FROM public.modules m JOIN public.courses c ON c.id = m.course_id
          WHERE m.id = lessons.module_id AND c.tier_required > 0 AND c.tier_required <= public.effective_tier(auth.uid(), public.current_app_env()))
      )
    )
  )
);

-- 2. Automatic grant: the payment must be in the same mode as the mailbox
--    (brand domains are live, anything else is the test domain).
CREATE OR REPLACE FUNCTION public.onboarding_try_grant(_user uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE r public.onboarding_records; env text; scholarship boolean;
BEGIN
  SELECT * INTO r FROM public.onboarding_records WHERE user_id = _user FOR UPDATE;
  IF NOT FOUND OR r.access_status = 'Granted' OR r.access_set_by_staff OR r.mailbox_status <> 'Active' OR r.mailbox_address IS NULL THEN RETURN; END IF;
  env := CASE WHEN split_part(r.mailbox_address, '@', 2) IN ('beneficialtitleowner.com','beneficialtitleowner.co.uk') THEN 'live' ELSE 'sandbox' END;
  SELECT bool_or(p.price_id = 'scholarship') INTO scholarship
    FROM public.course_purchases p WHERE p.user_id = _user AND p.status = 'paid' AND p.environment = env;
  IF scholarship IS NULL THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.onboarding_documents) OR EXISTS (
    SELECT 1 FROM public.onboarding_documents d
    WHERE d.is_placeholder OR NOT EXISTS (
      SELECT 1 FROM public.onboarding_acknowledgments a
      WHERE a.user_id = _user AND a.document_id = d.id AND a.document_version = d.version)
  ) THEN RETURN; END IF;
  UPDATE public.onboarding_records SET access_status = 'Granted', updated_at = now() WHERE id = r.id;
  INSERT INTO public.onboarding_audit (user_id, actor_id, action, detail)
  VALUES (_user, NULL, 'Access granted automatically',
    (CASE WHEN scholarship THEN 'Scholarship' ELSE 'Payment' END) || ' (' || env || '), mailbox active, documents signed');
END $$;

-- 3. Scholarship: a zero-cost place. Documents and mailbox are still required.
CREATE OR REPLACE FUNCTION public.admin_approve_scholarship(_record_id uuid, _reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE uid uuid; env text := public.current_app_env(); n integer;
  course uuid := 'a1b2c3d4-e5f6-7890-abcd-ef1234567890';
BEGIN
  IF NOT public.is_admin(auth.uid()) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF length(trim(coalesce(_reason,''))) < 3 THEN RAISE EXCEPTION 'Give a short reason for the scholarship'; END IF;
  SELECT user_id INTO uid FROM public.onboarding_records WHERE id = _record_id;
  IF uid IS NULL THEN RAISE EXCEPTION 'Record not found'; END IF;
  IF NOT public.onboarding_email_confirmed(uid) THEN RAISE EXCEPTION 'The student has not confirmed their email yet'; END IF;
  INSERT INTO public.course_purchases (user_id, course_id, transaction_id, price_id, environment, status)
  VALUES (uid, course, 'scholarship-' || _record_id || '-' || env, 'scholarship', env, 'paid')
  ON CONFLICT (user_id, course_id, environment) DO UPDATE SET status = 'paid'
    WHERE course_purchases.price_id = 'scholarship' AND course_purchases.status <> 'paid';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN RAISE EXCEPTION 'This student already has a payment or scholarship on record'; END IF;
  PERFORM public.onboarding_log(uid, 'Scholarship approved', env || ': ' || left(trim(_reason), 300));
END $$;

CREATE OR REPLACE FUNCTION public.admin_withdraw_scholarship(_record_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE uid uuid; env text := public.current_app_env(); n integer;
BEGIN
  IF NOT public.is_admin(auth.uid()) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  SELECT user_id INTO uid FROM public.onboarding_records WHERE id = _record_id;
  IF uid IS NULL THEN RAISE EXCEPTION 'Record not found'; END IF;
  UPDATE public.course_purchases SET status = 'withdrawn'
    WHERE user_id = uid AND price_id = 'scholarship' AND environment = env AND status = 'paid';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN RAISE EXCEPTION 'No active scholarship to withdraw'; END IF;
  -- Access that was granted automatically is locked again; a staff decision is left alone.
  UPDATE public.onboarding_records SET access_status = 'Locked', updated_at = now()
    WHERE id = _record_id AND access_status = 'Granted' AND NOT access_set_by_staff;
  PERFORM public.onboarding_log(uid, 'Scholarship withdrawn', env);
END $$;

REVOKE ALL ON FUNCTION public.admin_approve_scholarship(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_withdraw_scholarship(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_approve_scholarship(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_withdraw_scholarship(uuid) TO authenticated;

-- 4. A payment held for review counts as paid once staff approve the application.
CREATE OR REPLACE FUNCTION public.admin_update_onboarding(_record_id uuid, _field text, _value text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE uid uuid; n integer;
BEGIN
  IF NOT public.is_admin(auth.uid()) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  SELECT user_id INTO uid FROM public.onboarding_records WHERE id = _record_id;
  IF uid IS NULL THEN RAISE EXCEPTION 'Record not found'; END IF;
  IF _field = 'application_status' AND _value IN ('Submitted','Approved','Needs review','Rejected') THEN
    IF _value = 'Approved' AND EXISTS (SELECT 1 FROM public.course_purchases WHERE user_id = uid AND status = 'needs_review') THEN
      IF NOT public.onboarding_email_confirmed(uid) THEN RAISE EXCEPTION 'The student has not confirmed their email yet, so the held payment cannot be accepted'; END IF;
      UPDATE public.course_purchases SET status = 'paid' WHERE user_id = uid AND status = 'needs_review';
      GET DIAGNOSTICS n = ROW_COUNT;
      PERFORM public.onboarding_log(uid, 'Held payment accepted by staff', n || ' payment(s)');
    END IF;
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
END $$;

-- 5. Count a discount code once a discounted payment is confirmed (payment service only).
CREATE OR REPLACE FUNCTION public.onboarding_count_discount_use(_user uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE used text;
BEGIN
  UPDATE public.discount_codes d SET redemptions = d.redemptions + 1
    FROM public.onboarding_records r
    WHERE r.user_id = _user AND r.discount_code IS NOT NULL AND d.code = r.discount_code
    RETURNING d.code INTO used;
  IF used IS NOT NULL THEN
    INSERT INTO public.onboarding_audit (user_id, actor_id, action, detail) VALUES (_user, NULL, 'Discount used', used);
  END IF;
  RETURN used;
END $$;
REVOKE ALL ON FUNCTION public.onboarding_count_discount_use(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.onboarding_count_discount_use(uuid) TO service_role;

-- 6. Staff list: scholarship and held-payment flags.
DROP FUNCTION public.admin_list_onboarding();
CREATE FUNCTION public.admin_list_onboarding()
RETURNS TABLE(id uuid, user_id uuid, email text, application_status text, mailbox_status text, mailbox_address text, mailbox_error text, access_status text, discount_code text, staff_notes text, paid boolean, signed_count bigint, updated_at timestamp with time zone, scholarship boolean, payment_review boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF NOT public.is_admin(auth.uid()) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  RETURN QUERY SELECT r.id, r.user_id, u.email::text, r.application_status, r.mailbox_status, r.mailbox_address,
    r.mailbox_error, r.access_status, r.discount_code, r.staff_notes,
    EXISTS (SELECT 1 FROM public.course_purchases p WHERE p.user_id = r.user_id AND p.status = 'paid'),
    (SELECT count(*) FROM public.onboarding_acknowledgments a WHERE a.user_id = r.user_id), r.updated_at,
    EXISTS (SELECT 1 FROM public.course_purchases p WHERE p.user_id = r.user_id AND p.status = 'paid' AND p.price_id = 'scholarship'),
    EXISTS (SELECT 1 FROM public.course_purchases p WHERE p.user_id = r.user_id AND p.status = 'needs_review')
  FROM public.onboarding_records r LEFT JOIN auth.users u ON u.id = r.user_id ORDER BY r.updated_at DESC;
END $$;
REVOKE ALL ON FUNCTION public.admin_list_onboarding() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_onboarding() TO authenticated, service_role;