import { supabase } from '@/integrations/supabase/client';
import { getPaddleEnvironment } from '@/lib/paddle';

export interface MailboxResult {
  status: 'Requested' | 'Provisioning' | 'Awaiting password' | 'Active' | 'Failed';
  message: string;
  address?: string;
  reserved?: boolean;
  taken?: boolean;
}

export interface MailboxServiceStatus {
  /** The mail service connection exists (both secrets are set). */
  configured: boolean;
  /** Test mode: the only domain a test mailbox may be created on. */
  sandbox: { ready: boolean; domain: string | null };
  health?: { ok: boolean; domains?: string[]; code?: string };
}

type MailboxRequest =
  | { action?: 'provision'; local_part?: string; domain?: string; password: string }
  | { action: 'set_password'; password: string }
  | { action: 'retry'; record_id: string };

/** Reads the real reason out of a failed server call. */
export async function functionErrorMessage(error: unknown, fallback: string): Promise<string> {
  try {
    const detail = await (error as { context?: Response }).context?.json();
    if (detail?.error) return detail.error;
  } catch { /* keep the general message */ }
  return fallback;
}

/** Asks the server to create a mailbox or set its password. The password is sent once and never stored. */
export async function provisionMailbox(body: MailboxRequest): Promise<MailboxResult> {
  const { data, error } = await supabase.functions.invoke('provision-student-mailbox', {
    body: { ...body, environment: getPaddleEnvironment() },
  });
  if (error) throw new Error(await functionErrorMessage(error, 'The mailbox could not be set up. Please try again.'));
  return data as MailboxResult;
}

const UNKNOWN: MailboxServiceStatus = { configured: false, sandbox: { ready: false, domain: null } };

/** Whether automatic mailbox creation is switched on, and which test domain applies. */
export async function getMailboxServiceStatus(): Promise<MailboxServiceStatus> {
  const { data, error } = await supabase.functions.invoke('provision-student-mailbox', { method: 'GET' });
  return error || !data ? UNKNOWN : (data as MailboxServiceStatus);
}

/** Staff only: asks the mail service whether it is reachable. */
export async function checkMailboxServiceHealth(): Promise<MailboxServiceStatus> {
  const { data: { session } } = await supabase.auth.getSession();
  const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/provision-student-mailbox?health=1`, {
    headers: { Authorization: `Bearer ${session?.access_token ?? ''}`, apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY },
  });
  return res.ok ? ((await res.json()) as MailboxServiceStatus) : UNKNOWN;
}
