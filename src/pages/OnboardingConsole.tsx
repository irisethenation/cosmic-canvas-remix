import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { useAgreements } from '@/hooks/useAgreements';
import { usePaddleCheckout } from '@/hooks/usePaddleCheckout';
import { COURSE_PRICE_ID, COURSE_PRICE_LABEL, hasCoursePurchase } from '@/lib/catalog';
import { MAILBOX_DOMAINS, IRISE_HOME_URL, isValidMailboxLocalPart, isFullyOnboarded } from '@/lib/onboarding';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { PaymentTestModeBanner } from '@/components/PaymentTestModeBanner';
import { CheckCircle2, Circle, ExternalLink, Mail, BookOpen, FolderLock, FileSignature, CreditCard, ShieldCheck } from 'lucide-react';

const COURSE_ID = 'a1b2c3d4-e5f6-7890-abcd-ef1234567890';

type Rec = { id: string; application_status: string; mailbox_status: string; mailbox_address: string | null; mailbox_error: string | null; access_status: string; discount_code: string | null };
type Doc = { id: string; key: string; title: string; version: number; content: string; is_placeholder: boolean };

const errText = (e: unknown) => (e as { message?: string })?.message ?? 'Something went wrong';

const StepIcon = ({ done }: { done: boolean }) =>
  done ? <CheckCircle2 className="h-5 w-5 text-primary" /> : <Circle className="h-5 w-5 text-muted-foreground" />;

export default function OnboardingConsole() {
  const { user } = useAuth();
  const { hasAcceptedAll } = useAgreements();
  const { toast } = useToast();
  const { openCheckout, loading: checkoutLoading } = usePaddleCheckout();
  const [rec, setRec] = useState<Rec | null>(null);
  const [paid, setPaid] = useState(false);
  const [docs, setDocs] = useState<Doc[]>([]);
  const [signed, setSigned] = useState<Set<string>>(new Set());
  const [settings, setSettings] = useState<Record<string, string | null>>({});
  const [code, setCode] = useState('');
  const [discountPct, setDiscountPct] = useState<number | null>(null);
  const [local, setLocal] = useState('');
  const [domain, setDomain] = useState<string>(MAILBOX_DOMAINS[0]);
  const [signer, setSigner] = useState('');
  const [agreeChecked, setAgreeChecked] = useState<Record<string, boolean>>({});

  const load = useCallback(async () => {
    if (!user) return;
    const { data: r, error } = await supabase.rpc('ensure_my_onboarding');
    if (error) { toast({ title: 'Could not load onboarding', description: error.message, variant: 'destructive' }); return; }
    setRec(r as unknown as Rec);
    const [isPaid, d, a, s] = await Promise.all([
      hasCoursePurchase(user.id, COURSE_ID),
      supabase.from('onboarding_documents').select('*').order('key'),
      supabase.from('onboarding_acknowledgments').select('document_id, document_version').eq('user_id', user.id),
      supabase.from('onboarding_settings').select('key, value'),
    ]);
    setPaid(isPaid);
    const docList = (d.data ?? []) as Doc[];
    setDocs(docList);
    const ok = new Set<string>();
    for (const doc of docList) if ((a.data ?? []).some(x => x.document_id === doc.id && x.document_version === doc.version)) ok.add(doc.id);
    setSigned(ok);
    setSettings(Object.fromEntries((s.data ?? []).map(x => [x.key, x.value])));
  }, [user, toast]);

  useEffect(() => { load(); }, [load]);

  if (!rec) return <div className="min-h-screen flex items-center justify-center"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" /></div>;

  const docsSigned = docs.length > 0 && docs.every(d => signed.has(d.id));
  const mailboxActive = rec.mailbox_status === 'Active';
  const accessGranted = rec.access_status === 'Granted';
  const complete = isFullyOnboarded({ paid, mailboxActive, documentsSigned: docsSigned, accessGranted });

  const validate = async () => {
    const { data, error } = await supabase.rpc('validate_discount_code', { _code: code });
    if (error) { setDiscountPct(null); return toast({ title: 'Discount not applied', description: error.message, variant: 'destructive' }); }
    setDiscountPct(data as number);
    toast({ title: `${data}% discount applied` });
    load();
  };

  const pay = () => openCheckout({
    priceId: COURSE_PRICE_ID,
    customerEmail: user?.email,
    customData: { userId: user!.id, courseId: COURSE_ID },
    discountCode: rec.discount_code ?? undefined,
    successUrl: `${window.location.origin}/checkout/success?type=course&courseId=${COURSE_ID}&next=onboarding`,
  });

  const requestMailbox = async () => {
    if (!isValidMailboxLocalPart(local)) return toast({ title: 'Check the address', description: 'Use letters, numbers, dots, dashes or underscores.', variant: 'destructive' });
    const { error } = await supabase.rpc('request_student_mailbox', { _local_part: local, _domain: domain });
    if (error) return toast({ title: 'Mailbox not requested', description: error.message, variant: 'destructive' });
    toast({ title: 'Mailbox requested', description: 'We will let you know once it is ready.' });
    load();
  };

  const sign = async (doc: Doc) => {
    const { error } = await supabase.rpc('acknowledge_onboarding_document', { _document_id: doc.id, _signer_name: signer });
    if (error) return toast({ title: 'Not signed', description: errText(error), variant: 'destructive' });
    toast({ title: `${doc.title} signed` });
    load();
  };

  const steps = [
    { label: 'Site agreements', done: hasAcceptedAll },
    { label: 'Course payment', done: paid },
    { label: 'Student mailbox', done: mailboxActive },
    { label: 'NDA & policies', done: docsSigned },
    { label: 'Access granted', done: accessGranted },
  ];

  return (
    <div className="min-h-screen bg-background">
      <PaymentTestModeBanner />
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
          <CardContent className="pt-6 grid grid-cols-2 md:grid-cols-5 gap-3">
            {steps.map(s => <div key={s.label} className="flex items-center gap-2 text-sm"><StepIcon done={s.done} />{s.label}</div>)}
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
          <CardHeader><CardTitle className="flex items-center gap-2"><CreditCard className="h-5 w-5" />Course payment <Badge variant={paid ? 'default' : 'secondary'}>{paid ? 'Paid' : 'Unpaid'}</Badge></CardTitle>
            <CardDescription>Agnotology & Epistemic Sovereignty Programme — {COURSE_PRICE_LABEL} one-time.</CardDescription></CardHeader>
          {!paid && (
            <CardContent className="space-y-3">
              <div className="flex flex-col sm:flex-row gap-2">
                <Input placeholder="Student discount code (optional)" value={code} onChange={e => setCode(e.target.value)} />
                <Button variant="outline" onClick={validate} disabled={!code.trim()}>Apply code</Button>
              </div>
              {(discountPct || rec.discount_code) && <p className="text-sm text-muted-foreground">Code {rec.discount_code} will be applied at checkout{discountPct ? ` (${discountPct}% off)` : ''}.</p>}
              <Button onClick={pay} disabled={checkoutLoading}>{checkoutLoading ? 'Opening checkout…' : 'Pay and enroll'}</Button>
            </CardContent>
          )}
        </Card>

        <Card>
          <CardHeader><CardTitle className="flex items-center gap-2"><Mail className="h-5 w-5" />Student mailbox <Badge variant={mailboxActive ? 'default' : 'secondary'}>{rec.mailbox_status}</Badge></CardTitle>
            <CardDescription>{rec.mailbox_address ? rec.mailbox_address : 'Choose your student email address. It becomes your sign-in for the course and vault.'}</CardDescription></CardHeader>
          {(rec.mailbox_status === 'Not requested' || rec.mailbox_status === 'Failed') && (
            <CardContent className="space-y-3">
              {rec.mailbox_status === 'Failed' && <p className="text-sm text-destructive">Your last request could not be completed{rec.mailbox_error ? `: ${rec.mailbox_error}` : ''}. Please try another address.</p>}
              <div className="flex flex-col sm:flex-row gap-2 items-stretch">
                <Input placeholder="firstname.lastname" value={local} onChange={e => setLocal(e.target.value.trim())} />
                <Select value={domain} onValueChange={setDomain}>
                  <SelectTrigger className="sm:w-64"><SelectValue /></SelectTrigger>
                  <SelectContent>{MAILBOX_DOMAINS.map(d => <SelectItem key={d} value={d}>@{d}</SelectItem>)}</SelectContent>
                </Select>
                <Button onClick={requestMailbox} disabled={!local}>Request</Button>
              </div>
            </CardContent>
          )}
        </Card>

        <Card>
          <CardHeader><CardTitle className="flex items-center gap-2"><FileSignature className="h-5 w-5" />NDA & student policies <Badge variant={docsSigned ? 'default' : 'secondary'}>{docsSigned ? 'Signed' : 'Pending'}</Badge></CardTitle>
            <CardDescription>Your typed name, the document version and the time are recorded when you sign.</CardDescription></CardHeader>
          <CardContent className="space-y-5">
            <Input placeholder="Type your full legal name to sign" value={signer} onChange={e => setSigner(e.target.value)} />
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

        <Card className={complete ? 'border-primary' : ''}>
          <CardHeader><CardTitle>Your student access <Badge variant={accessGranted ? 'default' : 'secondary'}>{rec.access_status}</Badge></CardTitle>
            <CardDescription>{complete ? 'Welcome — everything is ready.' : 'These open once every step above is complete and our team confirms your access.'}</CardDescription></CardHeader>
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
