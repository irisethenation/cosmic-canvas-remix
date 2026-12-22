import { useEffect, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { Mail, CheckCircle2, Circle } from 'lucide-react';
import { MAILBOX_DOMAINS, isReservedMailboxName, isValidMailboxLocalPart, mailboxPasswordProblems } from '@/lib/onboarding';
import { getMailboxServiceStatus, provisionMailbox, type MailboxServiceStatus } from '@/lib/mailboxService';
import { getPaddleEnvironment } from '@/lib/paddle';

interface Props {
  paid: boolean;
  status: string;
  address: string | null;
  error: string | null;
  onChanged: () => void;
}

const PASSWORD_RULES = ['At least 12 characters', 'A lowercase letter', 'An uppercase letter', 'A number'];

export function MailboxStep({ paid, status, address, error, onChanged }: Props) {
  const { toast } = useToast();
  const testMode = getPaddleEnvironment() === 'sandbox';
  const [local, setLocal] = useState('');
  const [domain, setDomain] = useState<string>(MAILBOX_DOMAINS[0]);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [service, setService] = useState<MailboxServiceStatus | null>(null);

  useEffect(() => {
    if (!paid || status === 'Active') return;
    let live = true;
    getMailboxServiceStatus().then(s => { if (live) setService(s); });
    return () => { live = false; };
  }, [paid, status]);

  const testDomain = service?.sandbox.domain ?? null;
  const allowedDomains: readonly string[] = testMode ? (testDomain ? [testDomain] : []) : MAILBOX_DOMAINS;
  const addressDomain = address?.split('@')[1];
  // A reservation left on a domain this environment may not use has to be chosen again.
  const misplaced = status === 'Requested' && !!service && !!addressDomain && !testMode && !allowedDomains.includes(addressDomain);
  const choosing = status === 'Not requested' || status === 'Failed' || misplaced;
  const reserved = status === 'Requested' && !misplaced;
  const awaitingPassword = status === 'Awaiting password';
  const testDomainMissing = testMode && !!service && !service.sandbox.ready;

  const localPart = choosing ? local : (address?.split('@')[0] ?? '');
  const problems = mailboxPasswordProblems(password, localPart);
  const nameProblem = !choosing || !local ? null
    : !isValidMailboxLocalPart(local) ? 'Use letters, numbers, dots, dashes or underscores.'
    : isReservedMailboxName(local) ? 'That name is reserved. Please choose another.'
    : null;
  const canSubmit = !busy && !!service && !testDomainMissing && problems.length === 0 && password === confirm && (!choosing || (!!local && !nameProblem));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    try {
      const result = await provisionMailbox(
        awaitingPassword ? { action: 'set_password', password }
          : choosing ? { local_part: local, domain: testMode ? undefined : domain, password }
          : { password },
      );
      toast({
        title: result.status === 'Active' ? 'Your mailbox is ready' : result.taken ? 'Address not available'
          : result.status === 'Awaiting password' ? 'Password not set yet' : 'Address reserved',
        description: result.message,
        variant: result.taken ? 'destructive' : 'default',
      });
    } catch (err) {
      toast({ title: 'Mailbox not set up', description: (err as Error).message, variant: 'destructive' });
    } finally {
      setPassword(''); setConfirm(''); setBusy(false);
      onChanged();
    }
  };

  const passwordFields = (
    <div className="space-y-3">
      <div className="grid sm:grid-cols-2 gap-3">
        <div className="space-y-1">
          <Label htmlFor="mailbox-password">Mailbox password</Label>
          <Input id="mailbox-password" type="password" autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="mailbox-password-confirm">Confirm password</Label>
          <Input id="mailbox-password-confirm" type="password" autoComplete="new-password" value={confirm} onChange={e => setConfirm(e.target.value)} />
        </div>
      </div>
      <ul className="grid sm:grid-cols-2 gap-1 text-xs text-muted-foreground" aria-label="Password requirements">
        {PASSWORD_RULES.map(rule => {
          const met = password.length > 0 && !problems.includes(rule);
          return <li key={rule} className="flex items-center gap-1.5">{met ? <CheckCircle2 className="h-3.5 w-3.5 text-primary" /> : <Circle className="h-3.5 w-3.5" />}{rule}</li>;
        })}
      </ul>
      {problems.includes('Must not contain your mailbox name') && <p className="text-xs text-destructive">The password must not contain your mailbox name.</p>}
      {confirm.length > 0 && password !== confirm && <p className="text-xs text-destructive">The two passwords don't match.</p>}
      <p className="text-xs text-muted-foreground">Your password goes straight to the mail service over a secure connection. We never store it or email it, so keep it somewhere safe.</p>
    </div>
  );

  const testNotice = testMode && paid && status !== 'Active' && (
    <p className="rounded-md border border-orange-300 bg-orange-50 px-3 py-2 text-sm text-orange-900" role="note">
      {testDomainMissing
        ? 'Test mode: the test mailbox domain is not set up yet, so no mailbox can be created. Live student domains are never used in test mode.'
        : testDomain
          ? <>Test mode: your test mailbox will be <strong>{(choosing ? local : localPart) || 'name'}@{testDomain}</strong>. Live student domains are never used in test mode.</>
          : 'Test mode: checking the test mailbox domain…'}
    </p>
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Mail className="h-5 w-5" />Student mailbox <Badge variant={status === 'Active' ? 'default' : 'secondary'}>{status}</Badge></CardTitle>
        <CardDescription>{address && !misplaced ? address : 'Choose your student email address and its password.'}</CardDescription>
      </CardHeader>

      {!paid && status !== 'Active' && <CardContent><p className="text-sm text-muted-foreground">Complete the payment above to choose your student email address.</p></CardContent>}

      {paid && choosing && (
        <CardContent>
          <form onSubmit={submit} className="space-y-4">
            {testNotice}
            {status === 'Failed' && <p className="text-sm text-destructive">{error ?? 'Your last request could not be completed. Please try another address.'}</p>}
            <div className="space-y-1">
              <Label htmlFor="mailbox-name">Mailbox name</Label>
              <div className="flex flex-col sm:flex-row gap-2 items-stretch">
                <Input id="mailbox-name" placeholder="firstname.lastname" value={local} onChange={e => setLocal(e.target.value.trim().toLowerCase())} aria-invalid={!!nameProblem} />
                {testMode ? (
                  <div className="sm:w-64 flex items-center rounded-md border bg-muted/40 px-3 text-sm text-muted-foreground" aria-label="Mailbox domain">@{testDomain ?? '…'}</div>
                ) : (
                  <Select value={domain} onValueChange={setDomain}>
                    <SelectTrigger className="sm:w-64" aria-label="Mailbox domain"><SelectValue /></SelectTrigger>
                    <SelectContent>{MAILBOX_DOMAINS.map(d => <SelectItem key={d} value={d}>@{d}</SelectItem>)}</SelectContent>
                  </Select>
                )}
              </div>
              {nameProblem && <p className="text-xs text-destructive">{nameProblem}</p>}
            </div>
            {passwordFields}
            <Button type="submit" disabled={!canSubmit}>{busy ? 'Setting up…' : 'Create my mailbox'}</Button>
          </form>
        </CardContent>
      )}

      {paid && reserved && (
        <CardContent className="space-y-4">
          {testNotice}
          {service?.configured ? (
            <form onSubmit={submit} className="space-y-4">
              <p className="text-sm">Your address is reserved. Choose its password to finish setting it up.</p>
              {passwordFields}
              <Button type="submit" disabled={!canSubmit}>{busy ? 'Setting up…' : 'Finish mailbox setup'}</Button>
            </form>
          ) : (
            <p className="text-sm text-muted-foreground">Your address is reserved and is being set up. It is not active yet. When it is ready you will choose its password here.</p>
          )}
        </CardContent>
      )}

      {paid && awaitingPassword && (
        <CardContent>
          <form onSubmit={submit} className="space-y-4">
            <p className="text-sm">Your mailbox has been created. Set its password to start using it.</p>
            {passwordFields}
            <Button type="submit" disabled={!canSubmit}>{busy ? 'Saving…' : 'Set mailbox password'}</Button>
          </form>
        </CardContent>
      )}

      {status === 'Provisioning' && <CardContent><p className="text-sm text-muted-foreground">Your mailbox is being created. Check back in a minute.</p></CardContent>}
      {status === 'Active' && <CardContent><p className="text-sm text-muted-foreground">Your mailbox is ready. Sign in to webmail with this address and the password you chose.</p></CardContent>}
    </Card>
  );
}
