import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { z } from 'npm:zod@3';
import { getAuthenticatedUser, getServiceClient } from '../_shared/auth.ts';
import { gatewayFetch } from '../_shared/paddle.ts';
import { onboardingGate, hasPaidPurchaseIn } from '../_shared/mailbox-provisioning.ts';
import { loadPaymentReadiness } from '../_shared/onboarding-rules.ts';

// Gate in front of the onboarding checkout. The student's email must be
// confirmed, the site agreements accepted and every document signed before the page is handed what it needs to open the payment
// window. It also records the immediate-access choice at the moment the
// student submits, and only passes on a discount code that is still valid.

const COURSE_PRICE_ID = 'agnotology_programme_once';
const COURSE_ID = 'a1b2c3d4-e5f6-7890-abcd-ef1234567890';

const Body = z.object({
  environment: z.enum(['sandbox', 'live']),
  immediate_access: z.boolean().default(false),
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  try {
    const user = await getAuthenticatedUser(req);
    const refused = onboardingGate(user);
    if (refused || !user) return json({ error: refused?.error ?? 'Unauthorized', code: refused?.code }, refused?.status ?? 401);

    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return json({ error: 'Check the details and try again.', fields: parsed.error.flatten().fieldErrors }, 400);
    const { environment, immediate_access } = parsed.data;

    const db = getServiceClient();
    const { data: rec } = await db.from('onboarding_records').select('id, discount_code, immediate_access_requested').eq('user_id', user.id).maybeSingle();
    if (!rec) return json({ error: 'Start onboarding first.' }, 400);

    const { data: purchases } = await db.from('course_purchases').select('status, environment').eq('user_id', user.id).eq('course_id', COURSE_ID).eq('environment', environment);
    if (hasPaidPurchaseIn(purchases, environment)) return json({ alreadyPaid: true });
    if ((purchases ?? []).some(p => p.status === 'needs_review')) {
      return json({ error: 'Your payment has been received and is being reviewed by our team. Please do not pay again.', code: 'payment_under_review' }, 409);
    }

    // Documents come before payment: site agreements accepted and every
    // document signed at its current version.
    const readiness = await loadPaymentReadiness(db, user.id);
    if (!readiness.ready) return json({ error: readiness.reason, code: readiness.code }, 403);

    // Only a code that is still valid is passed to the payment window.
    let discountCode: string | null = null;
    if (rec.discount_code) {
      const { data: d } = await db.from('discount_codes').select('code, active, expires_at, max_redemptions, redemptions').eq('code', rec.discount_code).maybeSingle();
      const valid = !!d && d.active && (!d.expires_at || new Date(d.expires_at) > new Date()) && (d.max_redemptions == null || d.redemptions < d.max_redemptions);
      if (valid) discountCode = d.code;
      else await db.from('onboarding_records').update({ discount_code: null, updated_at: new Date().toISOString() }).eq('id', rec.id);
    }

    // The choice is stored now, when the student submits, not when the page opens.
    if (immediate_access !== rec.immediate_access_requested) {
      await db.from('onboarding_records').update({
        immediate_access_requested: immediate_access,
        immediate_access_confirmed_at: immediate_access ? new Date().toISOString() : null,
        updated_at: new Date().toISOString(),
      }).eq('id', rec.id);
      await db.from('onboarding_audit').insert({
        user_id: user.id, actor_id: user.id,
        action: immediate_access ? 'Immediate access chosen' : 'Immediate access choice withdrawn', detail: null,
      });
    }

    const response = await gatewayFetch(environment, `/prices?external_id=${encodeURIComponent(COURSE_PRICE_ID)}&status=active`);
    const data = await response.json();
    const paddlePriceId = data?.data?.[0]?.id;
    if (!paddlePriceId) return json({ error: 'The course price could not be found.' }, 404);

    return json({ paddlePriceId, courseId: COURSE_ID, discountCode });
  } catch (_e) {
    console.error('onboarding-checkout: unexpected error');
    return json({ error: 'Checkout could not be opened. Please try again.' }, 500);
  }
});
