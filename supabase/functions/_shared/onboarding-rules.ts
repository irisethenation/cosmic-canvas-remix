// Pure rules for the order of the onboarding steps. No imports and no Deno
// globals, so the edge functions, the onboarding page and the unit tests
// (src/lib/onboardingRules.test.ts) all run the same code.

export const SCHOLARSHIP_PRICE_ID = 'scholarship';

export interface ReadinessInput {
  agreements: { id: string }[];
  accepted: { agreement_id: string }[];
  documents: { id: string; version: number; is_placeholder: boolean }[];
  acknowledgments: { document_id: string; document_version: number }[];
}
export interface Readiness { ready: boolean; code?: 'agreements_required' | 'documents_not_ready' | 'documents_required'; reason?: string }

/** Payment opens only after the site agreements are accepted and every document is signed at its current version. */
export function paymentReadiness(s: ReadinessInput): Readiness {
  const accepted = new Set(s.accepted.map(a => a.agreement_id));
  if (s.agreements.some(a => !accepted.has(a.id))) {
    return { ready: false, code: 'agreements_required', reason: 'Accept the site agreements before paying.' };
  }
  if (s.documents.length === 0 || s.documents.some(d => d.is_placeholder)) {
    return { ready: false, code: 'documents_not_ready', reason: 'The NDA and student policies are not ready to sign yet. Payment opens once you have signed them.' };
  }
  const signed = (d: { id: string; version: number }) => s.acknowledgments.some(a => a.document_id === d.id && a.document_version === d.version);
  if (!s.documents.every(signed)) {
    return { ready: false, code: 'documents_required', reason: 'Sign the NDA and student policies before paying.' };
  }
  return { ready: true };
}

/**
 * How a confirmed payment is recorded. One that arrives before the email is
 * confirmed or the documents are signed is held for staff, never counted as paid.
 */
export function purchaseStatusFor(s: { emailConfirmed: boolean; readiness: Readiness }): { status: 'paid' | 'needs_review'; reason: string | null } {
  if (!s.emailConfirmed) return { status: 'needs_review', reason: 'Email not confirmed when the payment arrived.' };
  if (!s.readiness.ready) return { status: 'needs_review', reason: `Paid out of order: ${s.readiness.reason}` };
  return { status: 'paid', reason: null };
}

/** True when the payment provider reports a discount amount on the transaction. */
export function transactionHadDiscount(data: { details?: { totals?: { discount?: string | number | null } | null } | null } | null | undefined): boolean {
  return Number(data?.details?.totals?.discount ?? 0) > 0;
}

/** What the contribution step shows for the student's purchase row in the current mode. */
export function contributionState(purchase: { status: string; price_id: string } | null | undefined): 'unpaid' | 'paid' | 'scholarship' | 'review' {
  if (!purchase) return 'unpaid';
  if (purchase.status === 'needs_review') return 'review';
  if (purchase.status !== 'paid') return 'unpaid';
  return purchase.price_id === SCHOLARSHIP_PRICE_ID ? 'scholarship' : 'paid';
}

// deno-lint-ignore no-explicit-any
export async function loadPaymentReadiness(db: any, userId: string): Promise<Readiness> {
  const [agreements, accepted, documents, acknowledgments] = await Promise.all([
    db.from('agreements').select('id').eq('is_active', true),
    db.from('user_agreements').select('agreement_id').eq('user_id', userId),
    db.from('onboarding_documents').select('id, version, is_placeholder'),
    db.from('onboarding_acknowledgments').select('document_id, document_version').eq('user_id', userId),
  ]);
  for (const r of [agreements, accepted, documents, acknowledgments]) if (r.error) throw new Error('readiness lookup failed');
  return paymentReadiness({ agreements: agreements.data ?? [], accepted: accepted.data ?? [], documents: documents.data ?? [], acknowledgments: acknowledgments.data ?? [] });
}
