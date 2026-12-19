import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { z } from 'npm:zod@3';
import { getAuthenticatedUser, getServiceClient } from '../_shared/auth.ts';

// Creates a student's mailbox on the Mailcow server.
//
// - Reads MAILCOW_API_URL and MAILCOW_API_KEY from project secrets only. While
//   either is missing the address stays reserved ("Requested") and nothing is
//   ever reported as Active.
// - The mailbox password arrives in the request body over HTTPS, is passed
//   straight to Mailcow and is never written to the database or to logs.
// - Safe to retry: a row is claimed before Mailcow is called, and a mailbox
//   that already carries this record's tag is recognised as ours.

const DOMAINS = ['beneficialtitleowner.com', 'beneficialtitleowner.co.uk'] as const;
const QUOTA_MB = 1024;
const NOT_CONNECTED_NOTE =
  'Waiting for mail server connection: add MAILCOW_API_URL and MAILCOW_API_KEY to project secrets, then use Retry provisioning.';

const Body = z.object({
  action: z.enum(['provision', 'retry']).default('provision'),
  local_part: z.string().trim().toLowerCase().min(1).max(40).optional(),
  domain: z.enum(DOMAINS).optional(),
  record_id: z.string().uuid().optional(),
  password: z.string().min(12).max(128),
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

function passwordProblem(password: string, localPart: string): string | null {
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/[0-9]/.test(password)) {
    return 'Use at least 12 characters with an uppercase letter, a lowercase letter and a number.';
  }
  if (localPart.length >= 3 && password.toLowerCase().includes(localPart)) {
    return 'The password must not contain your mailbox name.';
  }
  return null;
}

function mailcowConfig() {
  const url = Deno.env.get('MAILCOW_API_URL')?.trim().replace(/\/+$/, '');
  const key = Deno.env.get('MAILCOW_API_KEY')?.trim();
  return url && key ? { url, key } : null;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  try {
    const user = await getAuthenticatedUser(req);
    if (!user) return json({ error: 'Unauthorized' }, 401);

    const mailcow = mailcowConfig();
    // Lets the pages show whether automatic creation is switched on. No secret is exposed.
    if (req.method === 'GET') return json({ configured: !!mailcow });
    if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return json({ error: 'Check the details and try again.', fields: parsed.error.flatten().fieldErrors }, 400);
    const { action, local_part, domain, record_id, password } = parsed.data;

    const db = getServiceClient();
    const audit = (userId: string, what: string, detail: string | null, actor: string | null) =>
      db.from('onboarding_audit').insert({ user_id: userId, actor_id: actor, action: what, detail });

    // Work out whose record this is.
    let isStaffRetry = false;
    let recordQuery = db.from('onboarding_records').select('id, user_id, mailbox_status, mailbox_address, mailbox_error');
    if (action === 'retry') {
      const { data: roles } = await db.from('user_roles').select('role').eq('user_id', user.id).in('role', ['ADMIN', 'SUPER_ADMIN']);
      if (!roles?.length) return json({ error: 'Not allowed' }, 403);
      if (!record_id) return json({ error: 'Missing student record.' }, 400);
      isStaffRetry = true;
      recordQuery = recordQuery.eq('id', record_id);
    } else {
      recordQuery = recordQuery.eq('user_id', user.id);
    }
    let { data: rec } = await recordQuery.maybeSingle();
    if (!rec) return json({ error: 'Start onboarding first.' }, 400);

    const { data: purchase } = await db.from('course_purchases').select('id').eq('user_id', rec.user_id).eq('status', 'paid').limit(1).maybeSingle();
    if (!purchase) return json({ error: 'Complete the course payment first.' }, 403);

    // A student with no reservation (or a failed one) reserves the address first.
    // The database function enforces format, reserved names and uniqueness.
    if (!isStaffRetry && (rec.mailbox_status === 'Not requested' || rec.mailbox_status === 'Failed')) {
      if (!local_part || !domain) return json({ error: 'Choose a mailbox address.' }, 400);
      const weak = passwordProblem(password, local_part);
      if (weak) return json({ error: weak }, 400);
      const asUser = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
        global: { headers: { Authorization: req.headers.get('Authorization')! } },
      });
      const { error: reserveError } = await asUser.rpc('request_student_mailbox', { _local_part: local_part, _domain: domain });
      if (reserveError) return json({ error: reserveError.message }, 400);
      rec = { ...rec, mailbox_status: 'Requested', mailbox_address: `${local_part}@${domain}`, mailbox_error: null };
    }

    const address = rec.mailbox_address;
    if (!address) return json({ error: 'No mailbox address has been chosen yet.' }, 400);
    const [localPart, mailDomain] = address.split('@');
    if (!(DOMAINS as readonly string[]).includes(mailDomain)) return json({ error: 'That domain is not allowed.' }, 400);
    const weak = passwordProblem(password, localPart);
    if (weak) return json({ error: weak }, 400);

    if (rec.mailbox_status === 'Active') return json({ status: 'Active', address, message: 'This mailbox is already active.' });

    // Not connected yet: keep the reservation, leave a note for staff, never claim Active.
    if (!mailcow) {
      if (rec.mailbox_error !== NOT_CONNECTED_NOTE) {
        await db.from('onboarding_records').update({ mailbox_error: NOT_CONNECTED_NOTE, updated_at: new Date().toISOString() }).eq('id', rec.id);
        await audit(rec.user_id, 'Mailbox reserved, not created', 'Mail server connection is not set up yet', isStaffRetry ? user.id : null);
      }
      return json({ status: 'Requested', reserved: true, address, message: 'Your address is reserved and is being set up.' });
    }

    // Claim the record so two requests can never create the same mailbox twice.
    const staleBefore = new Date(Date.now() - 2 * 60 * 1000).toISOString();
    const claimable = isStaffRetry ? 'mailbox_status.in.(Requested,Failed)' : 'mailbox_status.eq.Requested';
    const { data: claimed } = await db.from('onboarding_records')
      .update({ mailbox_status: 'Provisioning', updated_at: new Date().toISOString() })
      .eq('id', rec.id)
      .or(`${claimable},and(mailbox_status.eq.Provisioning,updated_at.lt.${staleBefore})`)
      .select('id');
    if (!claimed?.length) return json({ status: 'Provisioning', address, message: 'This mailbox is already being set up.' });

    const settle = async (status: 'Active' | 'Requested' | 'Failed', error: string | null, log: string) => {
      await db.from('onboarding_records').update({ mailbox_status: status, mailbox_error: error, updated_at: new Date().toISOString() }).eq('id', rec!.id);
      await audit(rec!.user_id, log, error ? `${address}: ${error}` : address, isStaffRetry ? user.id : null);
    };
    const headers = { 'X-API-Key': mailcow.key, 'Content-Type': 'application/json' };
    const tag = `irise-${rec.id}`;

    try {
      // 1. Is the exact address already on the mail server?
      const lookup = await fetch(`${mailcow.url}/api/v1/get/mailbox/${encodeURIComponent(address)}`, { headers });
      if (!lookup.ok) throw new Error(`Mail server answered ${lookup.status} when checking the address`);
      const existing = await lookup.json().catch(() => null);
      if (existing && !Array.isArray(existing) && existing.username) {
        if (Array.isArray(existing.tags) && existing.tags.includes(tag)) {
          // Created by an earlier attempt for this same student.
          await settle('Active', null, 'Mailbox confirmed active');
          return json({ status: 'Active', address, message: 'Your mailbox is ready.' });
        }
        await settle('Failed', 'That address already exists on the mail server', 'Mailbox address taken');
        return json({ status: 'Failed', taken: true, address, message: 'That address is already in use. Please choose another.' });
      }

      // 2. Create it.
      const create = await fetch(`${mailcow.url}/api/v1/add/mailbox`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          local_part: localPart, domain: mailDomain, name: localPart,
          quota: String(QUOTA_MB), password, password2: password,
          active: '1', force_pw_update: isStaffRetry ? '1' : '0',
          tls_enforce_in: '1', tls_enforce_out: '1', tags: [tag],
        }),
      });
      const result = await create.json().catch(() => null);
      const items: { type?: string; msg?: unknown }[] = Array.isArray(result) ? result : result ? [result] : [];
      const ok = create.ok && items.length > 0 && items.every(i => i.type === 'success');
      if (ok) {
        await settle('Active', null, 'Mailbox created');
        return json({ status: 'Active', address, message: 'Your mailbox is ready.' });
      }
      // Never echo the password back, whatever the server said.
      const reason = (JSON.stringify(items.map(i => i.msg)) || `status ${create.status}`).split(password).join('***').slice(0, 200);
      if (/object_exists|is_alias|already/i.test(reason)) {
        await settle('Failed', 'That address already exists on the mail server', 'Mailbox address taken');
        return json({ status: 'Failed', taken: true, address, message: 'That address is already in use. Please choose another.' });
      }
      throw new Error(`Mail server refused the request: ${reason}`);
    } catch (e) {
      const reason = (e instanceof Error ? e.message : 'Mail server could not be reached').split(password).join('***').slice(0, 240);
      await settle('Requested', reason, 'Mailbox creation did not finish');
      return json({ status: 'Requested', reserved: true, address, message: 'Your address is reserved and is being set up.' });
    }
  } catch (_e) {
    // Deliberately no request details here: the body holds a password.
    console.error('provision-student-mailbox: unexpected error');
    return json({ error: 'Something went wrong. Please try again.' }, 500);
  }
});
