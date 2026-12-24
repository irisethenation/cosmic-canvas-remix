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

// Names students may not take as a mailbox. Keep in sync with
// public.is_reserved_mailbox_name in the database, which is the authority.
const RESERVED_MAILBOX_NAMES = new Set([
  'admin', 'administrator', 'root', 'sysadmin', 'system', 'postmaster', 'hostmaster', 'webmaster',
  'abuse', 'security', 'noc', 'support', 'help', 'helpdesk', 'service', 'billing', 'accounts', 'account',
  'payments', 'invoice', 'invoices', 'finance', 'info', 'sales', 'contact', 'enquiries', 'hello', 'office',
  'team', 'staff', 'mail', 'email', 'mailerdaemon', 'noreply', 'donotreply', 'bounce', 'legal', 'compliance',
  'privacy', 'dpo', 'press', 'media', 'marketing', 'newsletter', 'hr', 'jobs', 'careers', 'ceo', 'director',
  'owner', 'test', 'www', 'ftp', 'smtp', 'imap', 'pop', 'api', 'dev', 'null', 'irise', 'academy',
  'iriseacademy', 'beneficialtitleowner', 'morpheus', 'trinity', 'moderator', 'official',
]);

/** Dots, dashes and underscores are ignored, so "ad.min" is as reserved as "admin". */
export function isReservedMailboxName(local: string): boolean {
  return RESERVED_MAILBOX_NAMES.has(local.toLowerCase().replace(/[._-]/g, ''));
}

export const MAILBOX_PASSWORD_MIN = 12;

/** Returns the unmet rules for a mailbox password; an empty list means it is strong enough. */
export function mailboxPasswordProblems(password: string, localPart = ''): string[] {
  const problems: string[] = [];
  if (password.length < MAILBOX_PASSWORD_MIN) problems.push(`At least ${MAILBOX_PASSWORD_MIN} characters`);
  if (!/[a-z]/.test(password)) problems.push('A lowercase letter');
  if (!/[A-Z]/.test(password)) problems.push('An uppercase letter');
  if (!/[0-9]/.test(password)) problems.push('A number');
  if (localPart.length >= 3 && password.toLowerCase().includes(localPart.toLowerCase())) problems.push('Must not contain your mailbox name');
  return problems;
}

export interface OnboardingStep { label: string; status: string; done: boolean; busy?: boolean }

/** The five numbered steps shown on /onboarding, each with its live status. */
export function onboardingSteps(s: {
  emailConfirmed: boolean;
  agreementsAccepted: boolean;
  documentsTotal: number;
  documentsSignable: number;
  documentsSigned: number;
  paid: boolean;
  confirmingPayment: boolean;
  /** Set when the contribution is a staff-approved scholarship or a payment held for review. */
  contribution?: 'unpaid' | 'paid' | 'scholarship' | 'review';
  mailboxStatus: string;
  accessGranted: boolean;
}): OnboardingStep[] {
  const allDocsSigned = s.documentsTotal > 0 && s.documentsSignable === s.documentsTotal && s.documentsSigned === s.documentsTotal;
  const docsDone = s.agreementsAccepted && allDocsSigned;
  const docsStatus = docsDone ? 'Signed'
    : !s.agreementsAccepted ? 'Site agreements to accept'
    : s.documentsSignable < s.documentsTotal ? 'Waiting for approved wording'
    : `${s.documentsSigned} of ${s.documentsTotal} signed`;
  const mailboxStatus: Record<string, string> = {
    'Not requested': s.paid ? 'Choose your address' : 'After payment',
    Requested: 'Address reserved, being set up',
    Provisioning: 'Being created',
    'Awaiting password': 'Created, set your password',
    Active: 'Active',
    Failed: 'Choose another address',
  };
  return [
    { label: 'Account and email confirmed', status: s.emailConfirmed ? 'Confirmed' : 'Email not confirmed', done: s.emailConfirmed },
    { label: 'Documents signed', status: docsStatus, done: docsDone },
    { label: 'Contribution paid (£149, Paddle)', status: s.contribution === 'scholarship' ? 'Scholarship approved' : s.paid ? 'Paid' : s.contribution === 'review' ? 'Payment received, under review' : s.confirmingPayment ? 'Confirming your payment…' : docsDone ? 'Not paid yet' : 'After the documents are signed', done: s.paid, busy: s.confirmingPayment && !s.paid },
    { label: 'Mailbox active', status: mailboxStatus[s.mailboxStatus] ?? s.mailboxStatus, done: s.mailboxStatus === 'Active' },
    { label: 'Course and vault access granted', status: s.accessGranted ? 'Granted' : 'Locked until the steps above are complete', done: s.accessGranted },
  ];
}
