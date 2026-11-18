// Pure rules for the Student Onboarding Console (kept separate so they can be tested).
export const MAILBOX_DOMAINS = ['beneficialtitleowner.com', 'beneficialtitleowner.co.uk'] as const;
export const IRISE_HOME_URL = 'https://irise.academy';

export function isValidMailboxLocalPart(local: string): boolean {
  return /^[a-z0-9]([a-z0-9._-]{0,38}[a-z0-9])?$/.test(local.toLowerCase());
}

export interface OnboardingProgress {
  paid: boolean;
  mailboxActive: boolean;
  documentsSigned: boolean;
  accessGranted: boolean;
}

/** Students reach full access only when every separately tracked step is done. */
export function isFullyOnboarded(p: OnboardingProgress): boolean {
  return p.paid && p.mailboxActive && p.documentsSigned && p.accessGranted;
}
