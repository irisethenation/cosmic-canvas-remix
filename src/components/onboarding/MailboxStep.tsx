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
import { isMailboxServiceConnected, provisionMailbox } from '@/lib/mailboxService';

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
  const [local, setLocal] = useState('');
  const [domain, setDomain] = useState<string>(MAILBOX_DOMAINS[0]);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [connected, setConnected] = useState<boolean | null>(null);

  const choosing = status === 'Not requested' || status === 'Failed';
  const reserved = status === 'Requested';

  useEffect(() => {
    if (!reserved) return;
    let live = true;
    isMailboxServiceConnected().then(c => { if (live) setConnected(c); });
    return () => { live = false; };
  }, [reserved]);

  const localPart = choosing ? local : (address?.split('@')[0] ?? '');
  const problems = mailboxPasswordProblems(password, localPart);
  const nameProblem = !choosing || !local ? null
    : !isValidMailboxLocalPart(local) ? 'Use letters, numbers, dots, dashes or underscores.'
    : isReservedMailboxName(local) ? 'That name is reserved. Please choose another.'
    : null;
  const canSubmit = !busy && problems.length === 0 && password === confirm && (!choosing || (!!local && !nameProblem));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    try {
      const result = await provisionMailbox(choosing ? { local_part: local, domain, password } : { password });
      toast({
        title: result.status === 'Active' ? 'Your mailbox is ready' : result.taken ? 'Address not available' : 'Address reserved',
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
      <p className="text-xs text-muted-foreground">Your password goes straight to the mail server over a secure connection. We never store it, so keep it somewhere safe.</p>
    </div>
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Mail className="h-5 w-5" />Student mailbox <Badge variant={status === 'Active' ? 'default' : 'secondary'}>{status}</Badge></CardTitle>
        <CardDescription>{address ?? 'Choose your student email address and its password.'}</CardDescription>
      </CardHeader>

      {!paid && choosing && <CardContent><p className="text-sm text-muted-foreground">Complete the course payment above to choose your student email address.</p></CardContent>}

      {paid && choosing && (
        <CardContent>
          <form onSubmit={submit} className="space-y-4">
            {status === 'Failed' && <p className="text-sm text-destructive">Your last request could not be completed{error ? `: ${error}` : ''}. Please try another address.</p>}
            <div className="space-y-1">
              <Label htmlFor="mailbox-name">Mailbox name</Label>
              <div className="flex flex-col sm:flex-row gap-2 items-stretch">
                <Input id="mailbox-name" placeholder="firstname.lastname" value={local} onChange={e => setLocal(e.target.value.trim().toLowerCase())} aria-invalid={!!nameProblem} />
                <Select value={domain} onValueChange={setDomain}>
                  <SelectTrigger className="sm:w-64" aria-label="Mailbox domain"><SelectValue /></SelectTrigger>
                  <SelectContent>{MAILBOX_DOMAINS.map(d => <SelectItem key={d} value={d}>@{d}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              {nameProblem && <p className="text-xs text-destructive">{nameProblem}</p>}
            </div>
            {passwordFields}
            <Button type="submit" disabled={!canSubmit}>{busy ? 'Setting up…' : 'Create my mailbox'}</Button>
          </form>
        </CardContent>
      )}

      {reserved && (
        <CardContent className="space-y-4">
          {connected ? (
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

      {status === 'Provisioning' && <CardContent><p className="text-sm text-muted-foreground">Your mailbox is being created. Check back in a minute.</p></CardContent>}
      {status === 'Active' && <CardContent><p className="text-sm text-muted-foreground">Your mailbox is ready. Sign in to webmail with this address and the password you chose.</p></CardContent>}
    </Card>
  );
}
