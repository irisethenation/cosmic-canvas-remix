import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { z } from 'npm:zod@3';
import { getAuthenticatedUser, getServiceClient } from '../_shared/auth.ts';
import { notifyAccessIfGranted } from '../_shared/onboarding-email.ts';

// Called after a step that can complete onboarding outside the payment and
// mailbox services (signing a document, a staff change). It decides nothing
// from the request: it re-reads the record and sends the "access granted"
// email once, only if access really is granted.

const Body = z.object({ record_id: z.string().uuid().optional() });
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) return json({ error: 'Unauthorized' }, 401);
    const parsed = Body.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return json({ error: 'Check the details and try again.', fields: parsed.error.flatten().fieldErrors }, 400);

    const db = getServiceClient();
    let userId = user.id;
    if (parsed.data.record_id) {
      const { data: roles } = await db.from('user_roles').select('role').eq('user_id', user.id).in('role', ['ADMIN', 'SUPER_ADMIN']);
      if (!roles?.length) return json({ error: 'Not allowed' }, 403);
      const { data: rec } = await db.from('onboarding_records').select('user_id').eq('id', parsed.data.record_id).maybeSingle();
      if (!rec) return json({ error: 'Record not found' }, 404);
      userId = rec.user_id;
    }
    await notifyAccessIfGranted(db, userId);
    return json({ ok: true });
  } catch (_e) {
    console.error('onboarding-notify: unexpected error');
    return json({ error: 'Something went wrong.' }, 500);
  }
});
