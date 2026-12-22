import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { z } from 'npm:zod@3';
import { getAuthenticatedUser, getServiceClient } from '../_shared/auth.ts';
import { notifyAccessIfGranted, sendOnboardingEmail } from '../_shared/onboarding-email.ts';
import {
  ADDRESS_TAKEN_MESSAGE, BRAND_DOMAINS, NOT_CONNECTED_NOTE, PROXY_TIMEOUT_MS,
  buildSignedRequest, onboardingGate, provisionViaProxy, proxyConfig, resolveMailboxDomain, setMailboxPassword,
  type AppEnv, type ProvisionOutcome, type ProxyAnswer, type ProxyCall,
} from '../_shared/mailbox-provisioning.ts';

// Creates a student's mailbox through our private, signed provisioning proxy.
//
// - The mail server's own key never lives in this project. This function only
//   knows BTO_PROV_URL and BTO_PROV_HMAC_SECRET (project secrets). While either
//   is missing the address stays reserved ("Requested") and is never Active.
// - Sandbox purchases can only create a mailbox on MAILBOX_SANDBOX_TEST_DOMAIN,
//   never on a live brand domain.
// - The mailbox password arrives over HTTPS, goes straight to the proxy and is
//   never written to the database or to logs. Request bodies, signatures and
//   the secret are never logged either.
// - Safe to retry: the record is claimed first, and the create call always
//   carries the same Idempotency-Key for the same onboarding record.

const Body = z.object({
  action: z.enum(['provision', 'retry', 'set_password']).default('provision'),
  environment: z.enum(['sandbox', 'live']),
  local_part: z.string().trim().toLowerCase().min(1).max(40).optional(),
  domain: z.string().trim().toLowerCase().max(100).optional(),
  record_id: z.string().uuid().optional(),
  password: z.string().min(12).max(128).optional(),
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

const sandboxDomain = () => resolveMailboxDomain({
  environment: 'sandbox',
  testDomain: Deno.env.get('MAILBOX_SANDBOX_TEST_DOMAIN'),
  allowedDomains: Deno.env.get('MAILBOX_SANDBOX_ALLOWED_DOMAINS'),
});

function proxyCaller(cfg: { baseUrl: string; secret: string }): ProxyCall {
  return async (method, path, payload, idempotencyKey): Promise<ProxyAnswer> => {
    try {
      const { body, headers } = await buildSignedRequest(cfg.secret, { method, path, payload, idempotencyKey });
      const res = await fetch(`${cfg.baseUrl}${path}`, {
        method, headers, body: method === 'GET' ? undefined : body, signal: AbortSignal.timeout(PROXY_TIMEOUT_MS),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data && typeof data === 'object') return { ok: true, data };
      const raw = data?.error?.code ?? data?.error ?? data?.code;
      return { ok: false, code: typeof raw === 'string' ? raw : `http_${res.status}` };
    } catch (e) {
      const name = e instanceof Error ? e.name : '';
      return { ok: false, code: name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'unreachable' };
    }
  };
}

const isStaff = async (db: ReturnType<typeof getServiceClient>, userId: string) => {
  const { data } = await db.from('user_roles').select('role').eq('user_id', userId).in('role', ['ADMIN', 'SUPER_ADMIN']);
  return !!data?.length;
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  try {
    const user = await getAuthenticatedUser(req);
    if (!user) return json({ error: 'Unauthorized' }, 401);

    const proxy = proxyConfig(Deno.env.get('BTO_PROV_URL'), Deno.env.get('BTO_PROV_HMAC_SECRET'));
    const db = getServiceClient();

    // Status for the pages. No secret is exposed.
    if (req.method === 'GET') {
      const test = sandboxDomain();
      const status: Record<string, unknown> = {
        configured: !!proxy,
        sandbox: { ready: test.ok, domain: test.ok ? test.domain : null },
        liveDomains: BRAND_DOMAINS,
      };
      // Staff can ask the mail service whether it is reachable.
      if (new URL(req.url).searchParams.get('health') === '1') {
        if (!(await isStaff(db, user.id))) return json({ error: 'Not allowed' }, 403);
        if (proxy) {
          const health = await proxyCaller(proxy)('GET', '/v1/health');
          status.health = health.ok
            ? { ok: health.data?.ok === true, domains: Array.isArray(health.data?.domains) ? health.data.domains : [] }
            : { ok: false, code: health.code };
        }
      }
      return json(status);
    }
    if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return json({ error: 'Check the details and try again.', fields: parsed.error.flatten().fieldErrors }, 400);
    const { action, local_part, domain, record_id, password } = parsed.data;
    const environment: AppEnv = parsed.data.environment;

    const audit = (userId: string, what: string, detail: string | null, actor: string | null) =>
      db.from('onboarding_audit').insert({ user_id: userId, actor_id: actor, action: what, detail });

    // Work out whose record this is.
    const isStaffRetry = action === 'retry';
    let recordQuery = db.from('onboarding_records').select('id, user_id, mailbox_status, mailbox_address, mailbox_error');
    if (isStaffRetry) {
      if (!(await isStaff(db, user.id))) return json({ error: 'Not allowed' }, 403);
      if (!record_id) return json({ error: 'Missing student record.' }, 400);
      recordQuery = recordQuery.eq('id', record_id);
    } else {
      recordQuery = recordQuery.eq('user_id', user.id);
    }
    let { data: rec } = await recordQuery.maybeSingle();
    if (!rec) return json({ error: 'Start onboarding first.' }, 400);

    // Confirmed email and a paid purchase in THIS environment. A sandbox
    // purchase never counts on the live site, and the other way round.
    const { data: student } = isStaffRetry ? await db.auth.admin.getUserById(rec.user_id) : { data: { user } };
    const { data: purchases } = await db.from('course_purchases').select('status, environment').eq('user_id', rec.user_id).eq('environment', environment);
    const refused = onboardingGate(student?.user, { paidIn: { purchases, environment } });
    if (refused) return json({ error: refused.error, code: refused.code }, refused.status);
    const actor = isStaffRetry ? user.id : null;

    if (rec.mailbox_status === 'Active') return json({ status: 'Active', address: rec.mailbox_address, message: 'This mailbox is already active.' });

    // Which domain may be used here.
    const wantedDomain = environment === 'live' ? (domain ?? rec.mailbox_address?.split('@')[1] ?? null) : null;
    const allowed = resolveMailboxDomain({
      environment, requestedDomain: wantedDomain,
      testDomain: Deno.env.get('MAILBOX_SANDBOX_TEST_DOMAIN'), allowedDomains: Deno.env.get('MAILBOX_SANDBOX_ALLOWED_DOMAINS'),
    });
    if (!allowed.ok) {
      if (environment === 'sandbox' && rec.mailbox_error !== allowed.reason) {
        await db.from('onboarding_records').update({ mailbox_error: allowed.reason, updated_at: new Date().toISOString() }).eq('id', rec.id);
        await audit(rec.user_id, 'Mailbox not created', 'Test mailbox domain is not set up', actor);
      }
      return json({ error: environment === 'sandbox' ? 'The test mailbox domain is not set up yet. Please try again later.' : 'Choose a mailbox address.', code: 'domain_not_allowed' }, 400);
    }

    // Reserve (or re-reserve) the address when there is none yet, the last one
    // failed, or an untouched reservation sits on a domain this environment may not use.
    const currentDomain = rec.mailbox_address?.split('@')[1];
    const mustReserve = rec.mailbox_status === 'Not requested' || (rec.mailbox_status === 'Failed' && !isStaffRetry)
      || (rec.mailbox_status === 'Requested' && currentDomain !== allowed.domain);
    if (mustReserve) {
      const name = local_part ?? (rec.mailbox_status === 'Requested' ? rec.mailbox_address?.split('@')[0] : undefined);
      if (!name) return json({ error: 'Choose a mailbox address.' }, 400);
      if (password) {
        const weak = passwordProblem(password, name);
        if (weak) return json({ error: weak }, 400);
      }
      const { error: reserveError } = await db.rpc('reserve_student_mailbox', { _user: rec.user_id, _local_part: name, _domain: allowed.domain });
      if (reserveError) return json({ error: reserveError.message }, 400);
      rec = { ...rec, mailbox_status: 'Requested', mailbox_address: `${name}@${allowed.domain}`, mailbox_error: null };
    }

    const address = rec.mailbox_address;
    if (!address) return json({ error: 'No mailbox address has been chosen yet.' }, 400);
    const [localPart, mailDomain] = address.split('@');
    // Final guard: never touch a domain this environment may not use.
    if (mailDomain !== allowed.domain) return json({ error: 'That domain is not allowed here.', code: 'domain_not_allowed' }, 400);

    if (!isStaffRetry && !password) return json({ error: 'Choose a mailbox password.' }, 400);
    if (password) {
      const weak = passwordProblem(password, localPart);
      if (weak) return json({ error: weak }, 400);
    }
    if (action === 'set_password' && rec.mailbox_status !== 'Awaiting password') {
      return json({ error: 'This mailbox is not waiting for a password.' }, 400);
    }

    // Not connected yet: keep the reservation, leave a note for staff, never claim Active.
    if (!proxy) {
      if (rec.mailbox_error !== NOT_CONNECTED_NOTE) {
        await db.from('onboarding_records').update({ mailbox_error: NOT_CONNECTED_NOTE, updated_at: new Date().toISOString() }).eq('id', rec.id);
        await audit(rec.user_id, 'Mailbox reserved, not created', 'Mail service connection is not set up yet', actor);
      }
      return json({ status: rec.mailbox_status, reserved: true, address, message: 'Your address is reserved and is being set up.' });
    }

    // Claim the record so two requests can never work on the same mailbox at once.
    const from = rec.mailbox_status as string;
    const claimableStates = isStaffRetry ? ['Requested', 'Failed', 'Awaiting password']
      : action === 'set_password' ? ['Awaiting password'] : ['Requested'];
    const staleBefore = new Date(Date.now() - 2 * 60 * 1000).toISOString();
    const { data: claimed } = await db.from('onboarding_records')
      .update({ mailbox_status: 'Provisioning', updated_at: new Date().toISOString() })
      .eq('id', rec.id)
      .or(`mailbox_status.in.(${claimableStates.map(s => `"${s}"`).join(',')}),and(mailbox_status.eq.Provisioning,updated_at.lt.${staleBefore})`)
      .select('id');
    if (!claimed?.length) return json({ status: 'Provisioning', address, message: 'This mailbox is already being set up.' });

    const call = proxyCaller(proxy);
    let outcome: ProvisionOutcome;
    try {
      if (from === 'Awaiting password') {
        // The mailbox exists already; only its password is missing.
        outcome = await setMailboxPassword(call, address, password);
      } else {
        const displayName = String(student?.user?.user_metadata?.full_name ?? '').trim().slice(0, 80) || localPart;
        outcome = await provisionViaProxy(call, { recordId: rec.id, localPart, domain: mailDomain, displayName, password });
      }
    } catch (_e) {
      outcome = { status: from === 'Awaiting password' ? 'Awaiting password' : 'Requested', note: 'The mail service request did not finish.' };
    }

    await db.from('onboarding_records')
      .update({ mailbox_status: outcome.status, mailbox_error: outcome.note, updated_at: new Date().toISOString() })
      .eq('id', rec.id);
    const logLine = outcome.status === 'Active' ? 'Mailbox active'
      : outcome.status === 'Awaiting password' ? 'Mailbox created, awaiting password'
      : outcome.taken ? 'Mailbox address taken' : 'Mailbox creation did not finish';
    await audit(rec.user_id, logLine, outcome.note ? `${address}: ${outcome.note}` : address, actor);

    if (outcome.status === 'Active') {
      await sendOnboardingEmail(db, { userId: rec.user_id, kind: 'mailbox_ready', eventRef: address, data: { mailbox: address } });
      await notifyAccessIfGranted(db, rec.user_id);
      return json({ status: 'Active', address, message: 'Your mailbox is ready.' });
    }
    if (outcome.taken) return json({ status: 'Failed', taken: true, address, message: ADDRESS_TAKEN_MESSAGE });
    if (outcome.status === 'Awaiting password') {
      return json({
        status: 'Awaiting password', address,
        message: outcome.weakPassword ? 'The mail service needs a stronger password. Please choose another.'
          : isStaffRetry && !password ? 'Mailbox created. The student now sets its password on their onboarding page.'
          : 'Your mailbox exists but its password is not set yet. Please set it again.',
      });
    }
    return json({ status: 'Requested', reserved: true, address, message: 'Your address is reserved and is being set up.' });
  } catch (_e) {
    // Deliberately no request details here: the body holds a password.
    console.error('provision-student-mailbox: unexpected error');
    return json({ error: 'Something went wrong. Please try again.' }, 500);
  }
});
