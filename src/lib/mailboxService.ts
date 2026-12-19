import { supabase } from '@/integrations/supabase/client';

export interface MailboxResult {
  status: 'Requested' | 'Provisioning' | 'Active' | 'Failed';
  message: string;
  address?: string;
  reserved?: boolean;
  taken?: boolean;
}

type MailboxRequest =
  | { action?: 'provision'; local_part?: string; domain?: string; password: string }
  | { action: 'retry'; record_id: string; password: string };

/** Asks the server to create a mailbox. The password is sent once and never stored. */
export async function provisionMailbox(body: MailboxRequest): Promise<MailboxResult> {
  const { data, error } = await supabase.functions.invoke('provision-student-mailbox', { body });
  if (error) {
    let message = 'The mailbox could not be set up. Please try again.';
    try {
      const detail = await (error as { context?: Response }).context?.json();
      if (detail?.error) message = detail.error;
    } catch { /* keep the general message */ }
    throw new Error(message);
  }
  return data as MailboxResult;
}

/** Whether automatic mailbox creation is switched on (the mail server secrets exist). */
export async function isMailboxServiceConnected(): Promise<boolean> {
  const { data, error } = await supabase.functions.invoke('provision-student-mailbox', { method: 'GET' });
  return !error && !!data?.configured;
}
