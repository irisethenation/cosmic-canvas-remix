import { useCallback, useEffect, useState } from 'react';
import { AdminLayout } from '@/components/admin/AdminLayout';
import { supabase } from '@/integrations/supabase/client';
import { useToast } from '@/hooks/use-toast';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { mailboxPasswordProblems } from '@/lib/onboarding';
import { isMailboxServiceConnected, provisionMailbox } from '@/lib/mailboxService';

type Row = { id: string; email: string | null; application_status: string; mailbox_status: string; mailbox_address: string | null; mailbox_error: string | null; access_status: string; discount_code: string | null; staff_notes: string | null; paid: boolean; signed_count: number; updated_at: string };
type Doc = { id: string; key: string; title: string; version: number; content: string; is_placeholder: boolean };
type Code = { id: string; code: string; percent: number; expires_at: string | null; max_redemptions: number | null; redemptions: number; active: boolean };
type Audit = { id: string; action: string; detail: string | null; created_at: string; user_id: string | null };

const OPTIONS: Record<string, string[]> = {
  application_status: ['Submitted', 'Approved', 'Needs review', 'Rejected'],
  mailbox_status: ['Not requested', 'Requested', 'Provisioning', 'Active', 'Failed'],
  access_status: ['Locked', 'Granted'],
};

export default function AdminOnboarding() {
  const { toast } = useToast();
  const [rows, setRows] = useState<Row[]>([]);
  const [docs, setDocs] = useState<Doc[]>([]);
  const [codes, setCodes] = useState<Code[]>([]);
  const [audit, setAudit] = useState<Audit[]>([]);
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [notesFor, setNotesFor] = useState<Row | null>(null);
  const [notes, setNotes] = useState('');
  const [mailConnected, setMailConnected] = useState<boolean | null>(null);
  const [retryFor, setRetryFor] = useState<Row | null>(null);
  const [tempPassword, setTempPassword] = useState('');
  const [retrying, setRetrying] = useState(false);
  const [newCode, setNewCode] = useState({ code: '', percent: '10', expires_at: '', max_redemptions: '' });

  const load = useCallback(async () => {
    const [r, d, c, a, s] = await Promise.all([
      supabase.rpc('admin_list_onboarding'),
      supabase.from('onboarding_documents').select('*').order('key'),
      supabase.from('discount_codes').select('*').order('created_at', { ascending: false }),
      supabase.from('onboarding_audit').select('*').order('created_at', { ascending: false }).limit(200),
      supabase.from('onboarding_settings').select('key, value'),
    ]);
    if (r.error) toast({ title: 'Could not load records', description: r.error.message, variant: 'destructive' });
    setRows((r.data ?? []) as Row[]);
    setDocs((d.data ?? []) as Doc[]);
    setCodes((c.data ?? []) as Code[]);
    setAudit((a.data ?? []) as Audit[]);
    setSettings(Object.fromEntries((s.data ?? []).map(x => [x.key, x.value ?? ''])));
  }, [toast]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { isMailboxServiceConnected().then(setMailConnected); }, []);

  const tempProblems = mailboxPasswordProblems(tempPassword, retryFor?.mailbox_address?.split('@')[0] ?? '');
  const retryProvisioning = async () => {
    if (!retryFor) return;
    setRetrying(true);
    try {
      const result = await provisionMailbox({ action: 'retry', record_id: retryFor.id, password: tempPassword });
      toast({
        title: result.status === 'Active' ? 'Mailbox is active' : result.taken ? 'Address already exists on the mail server' : 'Mailbox not created yet',
        description: result.status === 'Active'
          ? 'Give the student the temporary password. They must change it at first sign-in.'
          : result.taken ? 'Ask the student to choose another address.'
          : mailConnected ? 'The mail server did not complete the request. See the note on the student row.' : 'The mail server connection is not set up yet (see Settings).',
        variant: result.status === 'Active' ? 'default' : 'destructive',
      });
    } catch (err) {
      toast({ title: 'Retry failed', description: (err as Error).message, variant: 'destructive' });
    } finally {
      setTempPassword(''); setRetrying(false); setRetryFor(null);
      load();
    }
  };

  const update = async (id: string, field: string, value: string) => {
    const { error } = await supabase.rpc('admin_update_onboarding', { _record_id: id, _field: field, _value: value });
    if (error) return toast({ title: 'Not saved', description: error.message, variant: 'destructive' });
    load();
  };

  const saveDoc = async (doc: Doc) => {
    const { error } = await supabase.from('onboarding_documents').update({ title: doc.title, content: doc.content, is_placeholder: doc.is_placeholder }).eq('id', doc.id);
    if (error) return toast({ title: 'Not saved', description: error.message, variant: 'destructive' });
    toast({ title: 'Document saved', description: 'Wording changes create a new version students must sign.' });
    load();
  };

  const addCode = async () => {
    const { error } = await supabase.from('discount_codes').insert({
      code: newCode.code.trim().toUpperCase(), percent: Number(newCode.percent),
      expires_at: newCode.expires_at ? new Date(newCode.expires_at).toISOString() : null,
      max_redemptions: newCode.max_redemptions ? Number(newCode.max_redemptions) : null,
    });
    if (error) return toast({ title: 'Code not added', description: error.message, variant: 'destructive' });
    setNewCode({ code: '', percent: '10', expires_at: '', max_redemptions: '' });
    load();
  };

  const saveSetting = async (key: string) => {
    const { error } = await supabase.from('onboarding_settings').upsert({ key, value: settings[key] || null, updated_at: new Date().toISOString() });
    if (error) return toast({ title: 'Not saved', description: error.message, variant: 'destructive' });
    toast({ title: 'Saved' });
  };

  const emailFor = (uid: string | null) => rows.find(r => (r as unknown as { user_id: string }).user_id === uid)?.email ?? '—';
  const followUps = rows.filter(r => r.application_status === 'Needs review' || r.mailbox_status === 'Requested' || r.mailbox_status === 'Failed' || (r.paid && r.access_status === 'Locked'));

  const StatusSelect = ({ row, field }: { row: Row; field: keyof typeof OPTIONS }) => (
    <Select value={row[field as keyof Row] as string} onValueChange={v => update(row.id, field, v)}>
      <SelectTrigger className="h-8 w-36"><SelectValue /></SelectTrigger>
      <SelectContent>{OPTIONS[field].map(o => <SelectItem key={o} value={o}>{o}</SelectItem>)}</SelectContent>
    </Select>
  );

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div>
          <h1 className="text-3xl font-bold">Student onboarding</h1>
          <p className="text-muted-foreground">Payment → mailbox → NDA & policies → access. Access is granted automatically once all three are complete; changing access by hand here always takes priority.</p>
        </div>
        <Tabs defaultValue="records">
          <TabsList>
            <TabsTrigger value="records">Students ({rows.length})</TabsTrigger>
            <TabsTrigger value="followup">Follow-up ({followUps.length})</TabsTrigger>
            <TabsTrigger value="codes">Discount codes</TabsTrigger>
            <TabsTrigger value="docs">NDA & policies</TabsTrigger>
            <TabsTrigger value="settings">Settings</TabsTrigger>
            <TabsTrigger value="audit">Audit log</TabsTrigger>
          </TabsList>

          {(['records', 'followup'] as const).map(tab => (
            <TabsContent key={tab} value={tab}>
              <Card><CardContent className="pt-6 overflow-x-auto">
                <Table>
                  <TableHeader><TableRow><TableHead>Student</TableHead><TableHead>Paid</TableHead><TableHead>Application</TableHead><TableHead>Mailbox</TableHead><TableHead>Signed</TableHead><TableHead>Access</TableHead><TableHead /></TableRow></TableHeader>
                  <TableBody>
                    {(tab === 'records' ? rows : followUps).map(r => (
                      <TableRow key={r.id}>
                        <TableCell><div className="font-medium">{r.email}</div>{r.discount_code && <div className="text-xs text-muted-foreground">Code {r.discount_code}</div>}</TableCell>
                        <TableCell><Badge variant={r.paid ? 'default' : 'secondary'}>{r.paid ? 'Paid' : 'Unpaid'}</Badge></TableCell>
                        <TableCell><StatusSelect row={r} field="application_status" /></TableCell>
                        <TableCell className="space-y-1"><div className="text-xs">{r.mailbox_address ?? '—'}</div><StatusSelect row={r} field="mailbox_status" />{r.mailbox_error && <div className="text-xs text-destructive max-w-56">{r.mailbox_error}</div>}{r.mailbox_address && ['Requested', 'Failed', 'Provisioning'].includes(r.mailbox_status) && <Button size="sm" variant="outline" className="h-7" onClick={() => { setRetryFor(r); setTempPassword(''); }}>Retry provisioning</Button>}</TableCell>
                        <TableCell>{r.signed_count}/{docs.length}</TableCell>
                        <TableCell><StatusSelect row={r} field="access_status" /></TableCell>
                        <TableCell><Button size="sm" variant="ghost" onClick={() => { setNotesFor(r); setNotes(r.staff_notes ?? ''); }}>Notes</Button></TableCell>
                      </TableRow>
                    ))}
                    {(tab === 'records' ? rows : followUps).length === 0 && <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground">Nothing here yet.</TableCell></TableRow>}
                  </TableBody>
                </Table>
              </CardContent></Card>
            </TabsContent>
          ))}

          <TabsContent value="codes">
            <Card><CardHeader><CardTitle>Discount codes</CardTitle><CardDescription>Create a matching code with the same name in Paddle so the discount is applied at checkout.</CardDescription></CardHeader>
              <CardContent className="space-y-4">
                <div className="grid sm:grid-cols-5 gap-2">
                  <Input placeholder="CODE" value={newCode.code} onChange={e => setNewCode({ ...newCode, code: e.target.value })} />
                  <Input type="number" placeholder="% off" value={newCode.percent} onChange={e => setNewCode({ ...newCode, percent: e.target.value })} />
                  <Input type="date" value={newCode.expires_at} onChange={e => setNewCode({ ...newCode, expires_at: e.target.value })} />
                  <Input type="number" placeholder="Max uses" value={newCode.max_redemptions} onChange={e => setNewCode({ ...newCode, max_redemptions: e.target.value })} />
                  <Button onClick={addCode} disabled={!newCode.code}>Add code</Button>
                </div>
                <Table><TableHeader><TableRow><TableHead>Code</TableHead><TableHead>%</TableHead><TableHead>Expires</TableHead><TableHead>Uses</TableHead><TableHead>Active</TableHead></TableRow></TableHeader>
                  <TableBody>{codes.map(c => (
                    <TableRow key={c.id}><TableCell className="font-mono">{c.code}</TableCell><TableCell>{c.percent}</TableCell>
                      <TableCell>{c.expires_at ? new Date(c.expires_at).toLocaleDateString() : '—'}</TableCell>
                      <TableCell>{c.redemptions}{c.max_redemptions ? ` / ${c.max_redemptions}` : ''}</TableCell>
                      <TableCell><Switch checked={c.active} onCheckedChange={async v => { await supabase.from('discount_codes').update({ active: v }).eq('id', c.id); load(); }} /></TableCell></TableRow>
                  ))}</TableBody></Table>
              </CardContent></Card>
          </TabsContent>

          <TabsContent value="docs" className="space-y-4">
            {docs.map((doc, i) => (
              <Card key={doc.id}><CardHeader><CardTitle className="flex items-center gap-2">{doc.title} <Badge variant="outline">v{doc.version}</Badge>{doc.is_placeholder && <Badge variant="destructive">Placeholder</Badge>}</CardTitle>
                <CardDescription>Paste the approved wording, then switch off “placeholder” so students can sign.</CardDescription></CardHeader>
                <CardContent className="space-y-3">
                  <Input value={doc.title} onChange={e => setDocs(ds => ds.map((d, j) => j === i ? { ...d, title: e.target.value } : d))} />
                  <Textarea rows={12} value={doc.content} onChange={e => setDocs(ds => ds.map((d, j) => j === i ? { ...d, content: e.target.value } : d))} />
                  <div className="flex items-center justify-between">
                    <label className="flex items-center gap-2 text-sm"><Switch checked={doc.is_placeholder} onCheckedChange={v => setDocs(ds => ds.map((d, j) => j === i ? { ...d, is_placeholder: v } : d))} />Placeholder (not signable)</label>
                    <Button onClick={() => saveDoc(doc)}>Save</Button>
                  </div>
                </CardContent></Card>
            ))}
          </TabsContent>

          <TabsContent value="settings">
            <Card className="mb-4"><CardHeader><CardTitle className="flex items-center gap-2">Automatic mailbox creation <Badge variant={mailConnected ? 'default' : 'destructive'}>{mailConnected === null ? 'Checking…' : mailConnected ? 'Connected' : 'Not connected'}</Badge></CardTitle>
              <CardDescription>Mailboxes are created on the Mailcow server at Hostinger for beneficialtitleowner.com and beneficialtitleowner.co.uk.</CardDescription></CardHeader>
              <CardContent className="space-y-2 text-sm">
                {mailConnected === false && <p className="text-destructive">No mail server key exists yet, so no mailbox can be created automatically. Requested addresses stay reserved and are never shown as Active.</p>}
                <p>Add these two project secrets (never paste them into this page or anywhere in these settings):</p>
                <ul className="list-disc pl-5 space-y-1 font-mono text-xs">
                  <li>MAILCOW_API_URL = https://mail.beneficialtitleowner.com</li>
                  <li>MAILCOW_API_KEY = the read/write API key from Mailcow admin</li>
                </ul>
                <p className="text-muted-foreground">Once both exist, students create their own mailbox and password during onboarding. For students who reserved an address earlier, use “Retry provisioning” on their row.</p>
              </CardContent></Card>
            <Card><CardHeader><CardTitle>Access links</CardTitle><CardDescription>Links students see once their steps are complete. Only these four values can be saved here.</CardDescription></CardHeader>
              <CardContent className="space-y-3">
                {[['webmail_provider', 'Webmail provider'], ['webmail_url', 'Webmail launch link'], ['course_url', 'Course link'], ['vault_url', 'Student vault link']].map(([k, label]) => (
                  <div key={k} className="flex flex-col sm:flex-row gap-2 sm:items-center">
                    <span className="sm:w-48 text-sm">{label}</span>
                    <Input value={settings[k] ?? ''} onChange={e => setSettings(s => ({ ...s, [k]: e.target.value }))} />
                    <Button variant="outline" onClick={() => saveSetting(k)}>Save</Button>
                  </div>
                ))}
              </CardContent></Card>
          </TabsContent>

          <TabsContent value="audit">
            <Card><CardContent className="pt-6">
              <Table><TableHeader><TableRow><TableHead>When</TableHead><TableHead>Student</TableHead><TableHead>Action</TableHead><TableHead>Detail</TableHead></TableRow></TableHeader>
                <TableBody>{audit.map(a => (
                  <TableRow key={a.id}><TableCell className="text-xs">{new Date(a.created_at).toLocaleString()}</TableCell><TableCell>{emailFor(a.user_id)}</TableCell><TableCell>{a.action}</TableCell><TableCell className="text-xs">{a.detail}</TableCell></TableRow>
                ))}</TableBody></Table>
            </CardContent></Card>
          </TabsContent>
        </Tabs>
      </div>

      <Dialog open={!!retryFor} onOpenChange={o => !o && setRetryFor(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Retry provisioning — {retryFor?.mailbox_address}</DialogTitle>
            <DialogDescription>Set a temporary password to pass to the student. They will be asked to change it at first sign-in. It is sent to the mail server only and never stored. If the mailbox was already created for this student, it is simply marked Active.</DialogDescription></DialogHeader>
          <div className="space-y-1">
            <Label htmlFor="temp-password">Temporary password</Label>
            <Input id="temp-password" type="password" autoComplete="new-password" value={tempPassword} onChange={e => setTempPassword(e.target.value)} />
            {tempPassword.length > 0 && tempProblems.length > 0 && <p className="text-xs text-destructive">Still needed: {tempProblems.join(', ').toLowerCase()}.</p>}
          </div>
          <Button disabled={retrying || tempProblems.length > 0} onClick={retryProvisioning}>{retrying ? 'Working…' : 'Retry provisioning'}</Button>
        </DialogContent>
      </Dialog>

      <Dialog open={!!notesFor} onOpenChange={o => !o && setNotesFor(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Staff notes — {notesFor?.email}</DialogTitle></DialogHeader>
          <Textarea rows={8} value={notes} onChange={e => setNotes(e.target.value)} />
          <Button onClick={async () => { if (notesFor) await update(notesFor.id, 'staff_notes', notes); setNotesFor(null); }}>Save notes</Button>
        </DialogContent>
      </Dialog>
    </AdminLayout>
  );
}
