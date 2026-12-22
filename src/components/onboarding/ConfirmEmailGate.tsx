import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { MailCheck } from 'lucide-react';

const COOLDOWN_SECONDS = 60;
const STORAGE_KEY = 'irise_confirm_resend_at';

/** Shown instead of onboarding until the student's email address is confirmed. */
export function ConfirmEmailGate({ email }: { email: string }) {
  const { toast } = useToast();
  const location = useLocation();
  const [wait, setWait] = useState(0);
  const [sending, setSending] = useState(false);

  // One email a minute, remembered across reloads. The sign-in service also limits requests itself.
  useEffect(() => {
    const tick = () => {
      const last = Number(localStorage.getItem(STORAGE_KEY) ?? 0);
      setWait(Math.max(0, COOLDOWN_SECONDS - Math.floor((Date.now() - last) / 1000)));
    };
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, []);

  const resend = async () => {
    setSending(true);
    const { error } = await supabase.auth.resend({
      type: 'signup',
      email,
      // Bring the student straight back here, keeping anything irise.academy passed along.
      options: { emailRedirectTo: `${window.location.origin}${location.pathname}${location.search}` },
    });
    setSending(false);
    if (error) return toast({ title: 'Email not sent', description: error.message, variant: 'destructive' });
    localStorage.setItem(STORAGE_KEY, String(Date.now()));
    setWait(COOLDOWN_SECONDS);
    toast({ title: 'Confirmation email sent', description: `Check ${email} and follow the link.` });
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-background px-4">
      <main className="max-w-md text-center space-y-4">
        <MailCheck className="h-10 w-10 mx-auto text-primary" aria-hidden />
        <h1 className="font-serif text-3xl">Confirm your email to continue</h1>
        <p className="text-muted-foreground">We sent a confirmation link to <strong>{email}</strong>. Open it and you will come straight back to your onboarding.</p>
        <Button onClick={resend} disabled={sending || wait > 0}>
          {sending ? 'Sending…' : wait > 0 ? `Resend available in ${wait}s` : 'Resend confirmation email'}
        </Button>
      </main>
    </div>
  );
}
