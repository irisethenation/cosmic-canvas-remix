// Onboarding emails: payment received, mailbox ready, access granted.
// Each event is handled once (claimed in onboarding_notifications) and written
// to the audit log. Until an email sending domain is set up nothing is queued
// and the audit log says so. Nothing here may ever fail the calling flow, and
// no password is ever part of an email.

type Kind = 'payment_received' | 'mailbox_ready' | 'access_granted';
// deno-lint-ignore no-explicit-any
type Db = any;

const LABEL: Record<Kind, string> = {
  payment_received: 'Payment received',
  mailbox_ready: 'Mailbox ready',
  access_granted: 'Access granted',
};
const TEMPLATE: Record<Kind, string> = {
  payment_received: 'payment-received',
  mailbox_ready: 'mailbox-ready',
  access_granted: 'access-granted',
};
export const SENDER_NOT_CONFIGURED_NOTE = 'Email not sent: sender not configured';
const DEFAULT_COURSE_URL = 'https://course.irise.academy';

async function links(db: Db): Promise<Record<string, string>> {
  const { data } = await db.from('onboarding_settings').select('key, value');
  const map: Record<string, string> = {};
  for (const row of data ?? []) if (row.value) map[row.key] = row.value;
  return map;
}

export async function sendOnboardingEmail(db: Db, input: { userId: string; kind: Kind; eventRef: string; data?: Record<string, string> }): Promise<void> {
  try {
    const { userId, kind, eventRef } = input;
    // Claim the event. A second attempt for the same event stops here.
    const { error: claimError } = await db.from('onboarding_notifications').insert({ user_id: userId, kind, event_ref: eventRef });
    if (claimError) {
      if (claimError.code !== '23505') console.error('onboarding email: could not record the event', claimError.code);
      return;
    }
    const finish = async (status: string, action: string, detail: string) => {
      await db.from('onboarding_notifications').update({ status }).eq('user_id', userId).eq('kind', kind).eq('event_ref', eventRef);
      await db.from('onboarding_audit').insert({ user_id: userId, actor_id: null, action, detail });
    };

    const { data: account } = await db.auth.admin.getUserById(userId);
    const recipient = account?.user?.email;
    if (!recipient) return await finish('failed', `Email not sent: ${LABEL[kind]}`, 'No email address on the account');

    const settings = await links(db);
    const courseUrl = (settings.course_url ?? DEFAULT_COURSE_URL).replace(/\/+$/, '');
    const templateData: Record<string, string> = {
      name: account.user.user_metadata?.full_name ?? '',
      onboardingUrl: `${courseUrl}/onboarding`,
      courseUrl,
      vaultUrl: settings.vault_url ?? '',
      webmailUrl: settings.webmail_url ?? '',
      ...(input.data ?? {}),
    };

    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const res = await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/send-transactional-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${serviceKey}`, apikey: serviceKey },
      body: JSON.stringify({
        templateName: TEMPLATE[kind],
        recipientEmail: recipient,
        idempotencyKey: `${TEMPLATE[kind]}-${eventRef}`,
        templateData,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    await res.text();
    // The sending service only exists once an email domain has been set up.
    if (res.status === 404) return await finish('not_configured', SENDER_NOT_CONFIGURED_NOTE, LABEL[kind]);
    if (!res.ok) return await finish('failed', `Email not sent: ${LABEL[kind]}`, `Sending service answered ${res.status}`);
    await finish('queued', `Email sent: ${LABEL[kind]}`, recipient);
  } catch (_e) {
    console.error('onboarding email: unexpected error');
  }
}

/** Sends the "access granted" email once, if this student's access is now granted. */
export async function notifyAccessIfGranted(db: Db, userId: string): Promise<void> {
  try {
    const { data: rec } = await db.from('onboarding_records').select('id, access_status').eq('user_id', userId).maybeSingle();
    if (rec?.access_status === 'Granted') await sendOnboardingEmail(db, { userId, kind: 'access_granted', eventRef: rec.id });
  } catch (_e) {
    console.error('onboarding email: could not check access');
  }
}
