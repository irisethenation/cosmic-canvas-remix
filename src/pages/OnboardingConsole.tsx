import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { useAgreements } from '@/hooks/useAgreements';
import { usePaddleCheckout } from '@/hooks/usePaddleCheckout';
import { COURSE_PRICE_ID, COURSE_PRICE_LABEL } from '@/lib/catalog';
import { contributionState, paymentReadiness, type Readiness } from '../../supabase/functions/_shared/onboarding-rules';
import { getPaddleEnvironment } from '@/lib/paddle';
import { IRISE_HOME_URL, isFullyOnboarded, onboardingSteps } from '@/lib/onboarding';
import { functionErrorMessage } from '@/lib/mailboxService';
import { MailboxStep } from '@/components/onboarding/MailboxStep';
import { ConfirmEmailGate } from '@/components/onboarding/ConfirmEmailGate';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { useToast } from '@/hooks/use-toast';
import { CheckCircle2, ExternalLink, Mail, BookOpen, FolderLock, FileSignature, CreditCard, ShieldCheck, Loader2 } from 'lucide-react';

const COURSE_ID = 'a1b2c3d4-e5f6-7890-abcd-ef1234567890';
const POLL_MS = 3000;
const MAX_POLLS = 40;

type Rec = { id: string; application_status: string; mailbox_status: string; mailbox_address: string | null; mailbox_error: string | null; access_status: string; discount_code: string | null; immediate_access_requested: boolean };
type Doc = { id: string; key: string; title: string; version: number; content: string; is_placeholder: boolean };

const errText = (e: unknown) => (e as { message?: string })?.message ?? 'Something went wrong';

export default function OnboardingConsole() {
  const { user } = useAuth();
  const { hasAcceptedAll, agreements, userAgreements } = useAgreements();
  const { toast } = useToast();
  const { openCheckout, loading: checkoutLoading } = usePaddleCheckout();
  const [params, setParams] = useSearchParams();
  const emailConfirmed = !!user?.email_confirmed_at;
  const [rec, setRec] = useState<Rec | null>(null);
  const [contribution, setContribution] = useState<ReturnType<typeof contributionState>>('unpaid');
  const [acks, setAcks] = useState<{ document_id: string; document_version: number }[]>([]);
  const [docs, setDocs] = useState<Doc[]>([]);
  const [signed, setSigned] = useState<Set<string>>(new Set());
  const [settings, setSettings] = useState<Record<string, string | null>>({});
  const [code, setCode] = useState('');
  const [discountPct, setDiscountPct] = useState<number | null>(null);
  const [signer, setSigner] = useState('');
  const [agreeChecked, setAgreeChecked] = useState<Record<string, boolean>>({});
  // Pre-ticked when irise.academy hands the student over with ?immediate=true.
  // Nothing is stored until the student submits the payment step.
  const [immediate, setImmediate] = useState(params.get('immediate') === 'true');
  const [opening, setOpening] = useState(false);
  const [polls, setPolls] = useState(0);
  const seededImmediate = useRef(false);

  const load = useCallback(async () => {
    if (!user || !emailConfirmed) return;
    const { data: r, error } = await supabase.rpc('ensure_my_onboarding');
    if (error) { toast({ title: 'Could not load onboarding', description: error.message, variant: 'destructive' }); return; }
    const record = r as unknown as Rec;
    if (!seededImmediate.current) { seededImmediate.current = true; if (record.immediate_access_requested) setImmediate(true); }
    const [purchase, d, a, s] = await Promise.all([
      supabase.from('course_purchases').select('status, price_id').eq('user_id', user.id).eq('course_id', COURSE_ID).eq('environment', getPaddleEnvironment()).maybeSingle(),
      supabase.from('onboarding_documents').select('*').order('key'),
      supabase.from('onboarding_acknowledgments').select('document_id, document_version').eq('user_id', user.id),
      supabase.rpc('get_onboarding_links'),
    ]);
    setRec(record);
    setContribution(contributionState(purchase.data));
    setAcks(a.data ?? []);
    const docList = (d.data ?? []) as Doc[];
    setDocs(docList);
    const ok = new Set<string>();
    for (const doc of docList) if ((a.data ?? []).some(x => x.document_id === doc.id && x.document_version === doc.version)) ok.add(doc.id);
    setSigned(ok);
    setSettings(Object.fromEntries((s.data ?? []).map(x => [x.key, x.value])));
  }, [user, emailConfirmed, toast]);

  useEffect(() => { load(); }, [load]);

  // Statuses come from the database, so refresh when the student returns to the tab.
  useEffect(() => {
    const onFocus = () => { load(); };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [load]);

  const paid = contribution === 'paid' || contribution === 'scholarship';
  const underReview = contribution === 'review';

  // After checkout the return address proves nothing: wait for the payment record itself.
  const returnedFromCheckout = params.get('checkout') === 'return';
  const confirming = returnedFromCheckout && !paid && !underReview && polls < MAX_POLLS;
  useEffect(() => {
    if (!confirming) return;
    const t = setTimeout(async () => { await load(); setPolls(n => n + 1); }, POLL_MS);
    return () => clearTimeout(t);
  }, [confirming, polls, load]);
  useEffect(() => {
    if (returnedFromCheckout && paid) setParams(prev => { const next = new URLSearchParams(prev); next.delete('checkout'); return next; }, { replace: true });
  }, [returnedFromCheckout, paid, setParams]);

  if (user && !emailConfirmed) return <ConfirmEmailGate email={user.email ?? ''} />;
  if (!rec) return <div className="min-h-screen flex items-center justify-center"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" /></div>;

  const signable = docs.filter(d => !d.is_placeholder);
  const docsSigned = docs.length > 0 && docs.every(d => !d.is_placeholder && signed.has(d.id));
  const mailboxActive = rec.mailbox_status === 'Active';
  const accessGranted = rec.access_status === 'Granted';
  // Documents come before payment. The server applies the same rule.
  const readiness: Readiness = paymentReadiness({
    agreements, accepted: userAgreements,
    documents: docs, acknowledgments: acks,
  });
  const payBlocked = !hasAcceptedAll ? 'Accept the site agreements before paying.' : readiness.ready ? null : readiness.reason;
  const complete = isFullyOnboarded({ paid, mailboxActive, documentsSigned: docsSigned, accessGranted });

  const validate = async () => {
    const { data, error } = await supabase.rpc('validate_discount_code', { _code: code });
    if (error) { setDiscountPct(null); return toast({ title: 'Discount not applied', description: error.message, variant: 'destructive' }); }
    setDiscountPct(data as number);
    toast({ title: `${data}% discount applied` });
    load();
  };

  const pay = async () => {
    setOpening(true);
    try {
      // The server checks the confirmed email, stores the immediate-access choice
      // and only passes back a discount code that is still valid.
      const { data, error } = await supabase.functions.invoke('onboarding-checkout', {
        body: { environment: getPaddleEnvironment(), immediate_access: immediate },
      });
      if (error) throw new Error(await functionErrorMessage(error, 'Checkout could not be opened. Please try again.'));
      if (data?.alreadyPaid) { await load(); return; }
      const back = new URLSearchParams(params);
      back.set('checkout', 'return');
      setPolls(0);
      await openCheckout({
        priceId: COURSE_PRICE_ID,
        paddlePriceId: data.paddlePriceId,
        customerEmail: user?.email,
        customData: { userId: user!.id, courseId: data.courseId ?? COURSE_ID },
        discountCode: data.discountCode ?? undefined,
        successUrl: `${window.location.origin}/onboarding?${back.toString()}`,
      });
    } catch (e) {
      toast({ title: 'Checkout not opened', description: errText(e), variant: 'destructive' });
    } finally {
      setOpening(false);
    }
  };

  const sign = async (doc: Doc) => {
    const { error } = await supabase.rpc('acknowledge_onboarding_document', { _document_id: doc.id, _signer_name: signer });
    if (error) return toast({ title: 'Not signed', description: errText(error), variant: 'destructive' });
    toast({ title: `${doc.title} signed` });
    // Signing can be the last step: let the server send the access email if so.
    supabase.functions.invoke('onboarding-notify', { body: {} }).catch(() => undefined);
    load();
  };

  const steps = onboardingSteps({
    emailConfirmed,
    agreementsAccepted: hasAcceptedAll,
    documentsTotal: docs.length,
    documentsSignable: signable.length,
    documentsSigned: signable.filter(d => signed.has(d.id)).length,
    paid,
    confirmingPayment: confirming,
    contribution,
    mailboxStatus: rec.mailbox_status,
    accessGranted,
  });

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b bg-card">
        <div className="container mx-auto flex items-center justify-between py-4 px-4">
          <a href={IRISE_HOME_URL} className="font-serif text-xl font-semibold">iRise Academy</a>
          <div className="flex gap-2">
            <Button variant="ghost" asChild><a href={IRISE_HOME_URL}>irise.academy</a></Button>
            <Button variant="outline" asChild><Link to="/dashboard">Dashboard</Link></Button>
          </div>
        </div>
      </header>

      <main className="container mx-auto max-w-4xl px-4 py-8 space-y-6">
        <div>
          <p className="text-xs font-semibold tracking-widest text-primary">STUDENT ONBOARDING</p>
          <h1 className="font-serif text-3xl md:text-4xl mt-2">Your path to full student access</h1>
          <p className="text-muted-foreground mt-2">Complete each step below to unlock the course, the student vault and your student inbox.</p>
        </div>

        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-lg">Your progress</CardTitle></CardHeader>
          <CardContent>
            <ol className="space-y-3" aria-label="Onboarding progress">
              {steps.map((s, i) => (
                <li key={s.label} className="flex items-start gap-3">
                  <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-sm font-semibold ${s.done ? 'bg-primary text-primary-foreground border-primary' : 'text-muted-foreground'}`}>
                    {s.done ? <CheckCircle2 className="h-4 w-4" aria-hidden /> : i + 1}
                  </span>
                  <div className="flex flex-1 flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                    <span className="font-medium">{i + 1}. {s.label}</span>
                    <span className={`text-sm flex items-center gap-1.5 ${s.done ? 'text-primary' : 'text-muted-foreground'}`}>
                      {s.busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}{s.status}
                    </span>
                  </div>
                </li>
              ))}
            </ol>
          </CardContent>
        </Card>

        {!hasAcceptedAll && (
          <Card>
            <CardHeader><CardTitle className="flex items-center gap-2"><ShieldCheck className="h-5 w-5" />Site agreements</CardTitle>
              <CardDescription>Accept the Terms, Privacy Policy and Code of Conduct to continue.</CardDescription></CardHeader>
            <CardContent><Button asChild><Link to="/onboarding/agreements">Review agreements</Link></Button></CardContent>
          </Card>
        )}

        <Card>
          <CardHeader><CardTitle className="flex items-center gap-2"><FileSignature className="h-5 w-5" />NDA & student policies <Badge variant={docsSigned ? 'default' : 'secondary'}>{docsSigned ? 'Signed' : 'Pending'}</Badge></CardTitle>
            <CardDescription>Your typed name, the document version and the time are recorded when you sign.</CardDescription></CardHeader>
          <CardContent className="space-y-5">
            {signable.some(d => !signed.has(d.id)) && <Input placeholder="Type your full legal name to sign" value={signer} onChange={e => setSigner(e.target.value)} />}
            {docs.map(doc => (
              <div key={doc.id} className="border rounded-lg p-4 space-y-3">
                <div className="flex items-center justify-between"><h3 className="font-semibold">{doc.title} <span className="text-xs text-muted-foreground">v{doc.version}</span></h3>
                  {signed.has(doc.id) && <Badge>Signed</Badge>}</div>
                <div className="max-h-48 overflow-auto whitespace-pre-wrap text-sm text-muted-foreground bg-muted/40 rounded p-3">{doc.content}</div>
                {doc.is_placeholder ? <p className="text-sm text-muted-foreground">This document is awaiting its approved wording and cannot be signed yet.</p>
                  : !signed.has(doc.id) && (
                  <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                    <label className="flex items-center gap-2 text-sm"><Checkbox checked={!!agreeChecked[doc.id]} onCheckedChange={v => setAgreeChecked(p => ({ ...p, [doc.id]: !!v }))} />I have read and agree to this document</label>
                    <Button size="sm" disabled={!agreeChecked[doc.id] || signer.trim().length < 2} onClick={() => sign(doc)}>Sign</Button>
                  </div>
                )}
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="flex items-center gap-2"><CreditCard className="h-5 w-5" />Contribution <Badge variant={paid ? 'default' : 'secondary'}>{contribution === 'scholarship' ? 'Scholarship' : paid ? 'Paid' : underReview ? 'Under review' : confirming ? 'Confirming' : 'Unpaid'}</Badge></CardTitle>
            <CardDescription>Agnotology & Epistemic Sovereignty Programme — {COURSE_PRICE_LABEL} one-time, paid securely through Paddle.</CardDescription></CardHeader>
          {!paid && confirming && (
            <CardContent>
              <p className="flex items-center gap-2 text-sm" role="status"><Loader2 className="h-4 w-4 animate-spin" aria-hidden />Confirming your payment…</p>
              <p className="text-sm text-muted-foreground mt-1">This page updates by itself as soon as the payment is confirmed. Please don't pay again.</p>
            </CardContent>
          )}
          {contribution === 'scholarship' && (
            <CardContent><p className="text-sm">Your place is covered by an approved scholarship, so there is nothing to pay. The other steps still apply.</p></CardContent>
          )}
          {underReview && (
            <CardContent><p className="text-sm" role="status">Your payment has been received and is being reviewed by our team. Please don't pay again; this page updates once it is accepted.</p></CardContent>
          )}
          {!paid && !underReview && !confirming && (
            <CardContent className="space-y-4">
              {returnedFromCheckout && <p className="text-sm text-muted-foreground" role="status">We have not received confirmation of a payment yet. If you completed the payment, refresh this page in a minute. You will not be charged twice.</p>}
              <div className="flex flex-col sm:flex-row gap-2">
                <Input placeholder="Student discount code (optional)" aria-label="Student discount code" value={code} onChange={e => setCode(e.target.value)} />
                <Button variant="outline" onClick={validate} disabled={!code.trim()}>Apply code</Button>
              </div>
              {rec.discount_code && <p className="text-sm text-muted-foreground">Code {rec.discount_code} will be applied at checkout{discountPct ? ` (${discountPct}% off)` : ''}.</p>}
              <label className="flex items-start gap-2 text-sm">
                <Checkbox className="mt-0.5" checked={immediate} onCheckedChange={v => setImmediate(!!v)} />
                <span>I want immediate access once my payment is confirmed.<span className="block text-xs text-muted-foreground">Your choice is recorded only when you continue to payment.</span></span>
              </label>
              <Button onClick={pay} disabled={!!payBlocked || opening || checkoutLoading}>{opening || checkoutLoading ? 'Opening checkout…' : 'Pay and enroll'}</Button>
              {payBlocked && <p className="text-sm text-muted-foreground" role="note">{payBlocked}</p>}
            </CardContent>
          )}
        </Card>

        <MailboxStep paid={paid} status={rec.mailbox_status} address={rec.mailbox_address} error={rec.mailbox_error} onChanged={load} />

        <Card className={complete ? 'border-primary' : ''}>
          <CardHeader><CardTitle>Your student access <Badge variant={accessGranted ? 'default' : 'secondary'}>{rec.access_status}</Badge></CardTitle>
            <CardDescription>{complete ? 'Welcome — everything is ready.' : 'These open automatically once every step above is complete.'}</CardDescription></CardHeader>
          <CardContent className="grid sm:grid-cols-3 gap-3">
            <AccessLink enabled={paid && accessGranted} href={settings.course_url ?? 'https://course.irise.academy'} icon={<BookOpen className="h-4 w-4" />} label="Course & recordings" />
            <AccessLink enabled={accessGranted} href={settings.vault_url ?? 'https://files.irise.academy'} icon={<FolderLock className="h-4 w-4" />} label="Student vault" />
            <AccessLink enabled={mailboxActive && !!settings.webmail_url} href={settings.webmail_url ?? '#'} icon={<Mail className="h-4 w-4" />} label={`Webmail${settings.webmail_provider ? ` (${settings.webmail_provider})` : ''}`} />
          </CardContent>
        </Card>
      </main>
    </div>
  );
}

function AccessLink({ enabled, href, icon, label }: { enabled: boolean; href: string; icon: React.ReactNode; label: string }) {
  return enabled ? (
    <Button asChild variant="outline" className="justify-between"><a href={href} target="_blank" rel="noopener noreferrer">{icon}{label}<ExternalLink className="h-4 w-4" /></a></Button>
  ) : (
    <Button variant="outline" disabled className="justify-between">{icon}{label}<span className="text-xs">Locked</span></Button>
  );
}
