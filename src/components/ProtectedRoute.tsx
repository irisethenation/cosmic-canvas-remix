import { useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import AuthModal from '@/components/AuthModal';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/useAuth';
import { useAgreements } from '@/hooks/useAgreements';

interface ProtectedRouteProps {
  children: React.ReactNode;
  /** When set, signed-out visitors are asked to sign up on this page instead of being sent home. */
  authPrompt?: { title: string; description: string };
}

export const ProtectedRoute = ({ children, authPrompt }: ProtectedRouteProps) => {
  const { user, loading: authLoading } = useAuth();
  const { hasAcceptedAll, loading: agreementsLoading, pendingAgreements } = useAgreements();
  const location = useLocation();
  const [authOpen, setAuthOpen] = useState(true);
  const [authMode, setAuthMode] = useState<'signup' | 'login'>('signup');

  if (authLoading || agreementsLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
      </div>
    );
  }

  if (!user) {
    // Remember the intended destination so sign-in can return to it.
    sessionStorage.setItem('auth_next', location.pathname + location.search);
    if (!authPrompt) return <Navigate to="/" replace />;
    const openAs = (mode: 'signup' | 'login') => { setAuthMode(mode); setAuthOpen(true); };
    return (
      <div className="min-h-screen flex items-center justify-center bg-background px-4">
        <main className="max-w-md text-center space-y-4">
          <p className="text-xs font-semibold tracking-widest text-primary">iRISE ACADEMY</p>
          <h1 className="font-serif text-3xl">{authPrompt.title}</h1>
          <p className="text-muted-foreground">{authPrompt.description}</p>
          <div className="flex flex-col sm:flex-row gap-2 justify-center pt-2">
            <Button onClick={() => openAs('signup')}>Create student account</Button>
            <Button variant="outline" onClick={() => openAs('login')}>I already have an account</Button>
          </div>
        </main>
        <AuthModal open={authOpen} onOpenChange={setAuthOpen} defaultMode={authMode} title={authPrompt.title} description={authPrompt.description} />
      </div>
    );
  }

  // If user hasn't accepted all agreements and isn't already on onboarding page
  if (!hasAcceptedAll && pendingAgreements.length > 0 && !location.pathname.startsWith('/onboarding')) {
    return <Navigate to="/onboarding/agreements" replace />;
  }

  return <>{children}</>;
};
