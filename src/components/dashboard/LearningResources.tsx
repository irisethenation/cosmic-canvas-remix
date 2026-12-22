import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Briefcase, ExternalLink } from 'lucide-react';

export const DEFAULT_CASES_URL = 'https://cases.irise.academy';

/** Learning resources on the student dashboard. The case support tile is information only. */
export function LearningResources() {
  const { data: casesUrl = DEFAULT_CASES_URL } = useQuery({
    queryKey: ['onboarding-links', 'cases_url'],
    queryFn: async () => {
      const { data } = await supabase.rpc('get_onboarding_links');
      return data?.find(row => row.key === 'cases_url')?.value || DEFAULT_CASES_URL;
    },
  });

  return (
    <section aria-labelledby="learning-resources-heading" className="mt-10">
      <h2 id="learning-resources-heading" className="text-2xl font-bold text-foreground mb-4">Learning resources</h2>
      <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg"><Briefcase className="h-5 w-5 text-primary" />Case support</CardTitle>
            <CardDescription>
              Case support is arranged separately by written agreement. If you have a case open with us, sign in there with the email you gave us.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild variant="outline">
              <a href={casesUrl} target="_blank" rel="noopener noreferrer">Go to case support<ExternalLink className="h-4 w-4 ml-2" /></a>
            </Button>
          </CardContent>
        </Card>
      </div>
    </section>
  );
}
