CREATE OR REPLACE FUNCTION public.admin_list_onboarding() RETURNS TABLE (
  id uuid, user_id uuid, email text, application_status text, mailbox_status text, mailbox_address text,
  mailbox_error text, access_status text, discount_code text, staff_notes text, paid boolean, signed_count bigint, updated_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_admin(auth.uid()) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  RETURN QUERY SELECT r.id, r.user_id, u.email::text, r.application_status, r.mailbox_status, r.mailbox_address,
    r.mailbox_error, r.access_status, r.discount_code, r.staff_notes,
    EXISTS (SELECT 1 FROM public.course_purchases p WHERE p.user_id = r.user_id AND p.status = 'paid'),
    (SELECT count(*) FROM public.onboarding_acknowledgments a WHERE a.user_id = r.user_id), r.updated_at
  FROM public.onboarding_records r LEFT JOIN auth.users u ON u.id = r.user_id ORDER BY r.updated_at DESC;
END $$;