// Pure rules for student mailbox provisioning through the signed BTO proxy.
// No imports and no Deno globals, so the same code runs in the edge function
// and in the unit tests (src/lib/mailboxProvisioning.test.ts).

export type AppEnv = 'sandbox' | 'live';
export type MailboxStatus = 'Requested' | 'Awaiting password' | 'Active' | 'Failed';

export const BRAND_DOMAINS = ['beneficialtitleowner.com', 'beneficialtitleowner.co.uk'] as const;
export const NOT_CONNECTED_NOTE =
  'Waiting for mail service connection: add BTO_PROV_URL and BTO_PROV_HMAC_SECRET to project secrets, then use Retry provisioning.';
export const SANDBOX_DOMAIN_NOTE =
  'Test mailbox domain is not set up: add MAILBOX_SANDBOX_TEST_DOMAIN and MAILBOX_SANDBOX_ALLOWED_DOMAINS (must include the test domain, never a beneficialtitleowner domain) to project secrets.';
export const ADDRESS_TAKEN_MESSAGE = 'That address is already in use. Please choose another.';
export const EMAIL_NOT_CONFIRMED_MESSAGE = 'Confirm your email to continue.';
export const PAYMENT_REQUIRED_MESSAGE = 'Complete the course payment first.';
export const PROXY_TIMEOUT_MS = 10_000;

// ---- Configuration -------------------------------------------------------

export function proxyConfig(url: string | undefined, secret: string | undefined): { baseUrl: string; secret: string } | null {
  const baseUrl = (url ?? '').trim().replace(/\/+$/, '');
  if (!baseUrl.startsWith('https://') || !secret) return null;
  return { baseUrl, secret };
}

export function parseDomainList(csv: string | undefined): string[] {
  return (csv ?? '').split(',').map(d => d.trim().toLowerCase()).filter(Boolean);
}

const isBrandDomain = (domain: string) => (BRAND_DOMAINS as readonly string[]).includes(domain.toLowerCase());

/**
 * Which domain a mailbox may be created on.
 * Sandbox: only the configured test domain, which must be in the allowed list
 * and must never be a live brand domain. Live: only the brand domains.
 */
export function resolveMailboxDomain(input: {
  environment: AppEnv;
  requestedDomain?: string | null;
  testDomain?: string;
  allowedDomains?: string;
}): { ok: true; domain: string } | { ok: false; reason: string } {
  if (input.environment === 'sandbox') {
    const test = (input.testDomain ?? '').trim().toLowerCase();
    if (!test || isBrandDomain(test) || !parseDomainList(input.allowedDomains).includes(test)) {
      return { ok: false, reason: SANDBOX_DOMAIN_NOTE };
    }
    return { ok: true, domain: test };
  }
  const requested = (input.requestedDomain ?? '').trim().toLowerCase();
  if (!isBrandDomain(requested)) return { ok: false, reason: 'That domain is not allowed.' };
  return { ok: true, domain: requested };
}

// ---- Gates shared by checkout and mailbox requests -----------------------

export function isEmailConfirmed(user: { email_confirmed_at?: string | null } | null | undefined): boolean {
  return !!user?.email_confirmed_at;
}

/** A purchase only counts in the environment it was recorded in. */
export function hasPaidPurchaseIn(purchases: { status: string; environment: string }[] | null | undefined, environment: AppEnv): boolean {
  return (purchases ?? []).some(p => p.status === 'paid' && p.environment === environment);
}

/** Refusal shared by checkout and mailbox requests, or null when the caller may continue. */
export function onboardingGate(
  user: { email_confirmed_at?: string | null } | null | undefined,
  need: { paidIn?: { purchases: { status: string; environment: string }[] | null | undefined; environment: AppEnv } } = {},
): { status: number; error: string; code: string } | null {
  if (!user) return { status: 401, error: 'Unauthorized', code: 'unauthorized' };
  if (!isEmailConfirmed(user)) return { status: 403, error: EMAIL_NOT_CONFIRMED_MESSAGE, code: 'email_not_confirmed' };
  if (need.paidIn && !hasPaidPurchaseIn(need.paidIn.purchases, need.paidIn.environment)) {
    return { status: 403, error: PAYMENT_REQUIRED_MESSAGE, code: 'payment_required' };
  }
  return null;
}

// ---- Request signing -----------------------------------------------------

export const idempotencyKeyFor = (onboardingRecordId: string) => `academy-${onboardingRecordId}`;

export function signingString(ts: string, method: string, path: string, idempotencyKey: string | undefined, body: string): string {
  return `${ts}.${method.toUpperCase()}.${path}.${idempotencyKey ?? ''}.${body}`;
}

export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return Array.from(new Uint8Array(sig)).map(b => b.toString(16).padStart(2, '0')).join('');
}

/** Builds the exact body string and headers for one proxy call. The body sent is the body signed. */
export async function buildSignedRequest(secret: string, req: {
  method: string; path: string; payload?: unknown; idempotencyKey?: string; nowMs?: number;
}): Promise<{ body: string; headers: Record<string, string> }> {
  const ts = String(Math.floor((req.nowMs ?? Date.now()) / 1000));
  const body = req.payload === undefined ? '' : JSON.stringify(req.payload);
  const signature = await hmacSha256Hex(secret, signingString(ts, req.method, req.path, req.idempotencyKey, body));
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-BTO-Timestamp': ts,
    'X-BTO-Signature': signature,
  };
  if (req.idempotencyKey) headers['Idempotency-Key'] = req.idempotencyKey;
  return { body, headers };
}

// ---- Proxy answers -------------------------------------------------------

const ERROR_NOTES: Record<string, string> = {
  domain_not_allowed: 'The mail service does not allow that domain.',
  invalid_local_part: 'The mail service rejected the mailbox name.',
  reserved_local_part: 'That mailbox name is reserved on the mail service.',
  address_taken: ADDRESS_TAKEN_MESSAGE,
  order_already_used: 'This onboarding record already has a different mailbox on the mail service.',
  mailcow_refused: 'The mail server refused the request.',
  password_already_set: 'A password was already set for this mailbox.',
  weak_password: 'The mail service rejected the password as too weak.',
  timeout: 'The mail service did not answer in time.',
  unreachable: 'The mail service could not be reached.',
};

/** Short note that is safe to show staff. Unknown codes are reduced to a plain token. */
export function proxyErrorNote(code: string | undefined): string {
  const safe = (code ?? 'unknown').toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 40) || 'unknown';
  return ERROR_NOTES[safe] ?? `The mail service returned an unexpected answer (${safe}).`;
}

export interface ProxyAnswer { ok: boolean; data?: Record<string, unknown> | null; code?: string }
export type ProxyCall = (method: 'GET' | 'POST', path: string, payload?: unknown, idempotencyKey?: string) => Promise<ProxyAnswer>;

export interface ProvisionOutcome {
  status: MailboxStatus;
  /** Staff-visible note, or null when everything succeeded. */
  note: string | null;
  taken?: boolean;
  weakPassword?: boolean;
}

/** Sets the mailbox password. Active only when the proxy confirms it. */
export async function setMailboxPassword(call: ProxyCall, address: string, password: string | undefined): Promise<ProvisionOutcome> {
  if (!password) return { status: 'Awaiting password', note: 'Mailbox created. Waiting for the student to set its password on /onboarding.' };
  const res = await call('POST', '/v1/mailboxes/password', { mailbox: address, password });
  if (res.ok && res.data?.password_set === true) return { status: 'Active', note: null };
  // An earlier call got through but its answer was lost.
  if (res.code === 'password_already_set') return { status: 'Active', note: null };
  return {
    status: 'Awaiting password',
    note: `Mailbox created, password not set yet. ${proxyErrorNote(res.code)}`,
    weakPassword: res.code === 'weak_password',
  };
}

/**
 * availability -> create -> set password.
 * The create call always carries the same Idempotency-Key for the same
 * onboarding record, so a retry can never make a second mailbox. When the
 * address shows as unavailable we still replay the create: the proxy answers
 * created=false if it is this record's own mailbox, and address_taken otherwise.
 */
export async function provisionViaProxy(call: ProxyCall, input: {
  recordId: string; localPart: string; domain: string; displayName: string; password?: string;
}): Promise<ProvisionOutcome> {
  const address = `${input.localPart}@${input.domain}`.toLowerCase();
  const retryable = (code?: string): ProvisionOutcome => ({ status: 'Requested', note: proxyErrorNote(code) });
  const taken: ProvisionOutcome = { status: 'Failed', note: ADDRESS_TAKEN_MESSAGE, taken: true };

  const availability = await call('POST', '/v1/mailboxes/availability', { local_part: input.localPart, domain: input.domain });
  if (!availability.ok) return availability.code === 'address_taken' ? taken : retryable(availability.code);

  const created = await call(
    'POST', '/v1/mailboxes',
    { local_part: input.localPart, domain: input.domain, display_name: input.displayName, entitlement: 'academy', order_ref: input.recordId },
    idempotencyKeyFor(input.recordId),
  );
  if (!created.ok) return created.code === 'address_taken' ? taken : retryable(created.code);
  if (String(created.data?.mailbox ?? '').toLowerCase() !== address) {
    return { status: 'Requested', note: 'The mail service answered with a different mailbox than the one requested.' };
  }
  return setMailboxPassword(call, address, input.password);
}
