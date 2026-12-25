import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { ChevronLeft, ChevronRight, CirclePlay, Pause, Play, RotateCcw, Timer } from 'lucide-react';
import { cn } from '@/lib/utils';

const DISMISSED_KEY = 'irise_welcome_dismissed';
const SESSION_SECONDS = 18 * 60;
const CHAPTER_SECONDS = 9;

const CHAPTERS = [
  { title: 'Welcome', caption: 'Welcome to iRise Academy. This short guide shows you how to study here so the material actually sticks.' },
  { title: 'The 18-Minute Rule', caption: 'Study for 18 focused minutes a day. Set a timer, give it your full attention, and stop when it rings. Short and daily beats long and occasional.' },
  { title: 'One track at a time', caption: 'Pick a single track and stay on it until it is finished. Jumping between topics feels productive but slows you down.' },
  { title: 'The 21-Day Momentum Rule', caption: 'Show up for 21 days in a row. If you miss a day, pick it straight back up the next day. By day 21 the habit carries you.' },
  { title: 'What to expect', caption: 'At 21 days you have a habit. At 3 months you have finished a track. At 1 year you have worked through the whole programme.' },
  { title: 'Your first session', caption: 'Use the checklist below, start the 18-minute timer, and open your first lesson. That is all it takes to begin.' },
];

const MILESTONES = [
  { when: '21 days', text: 'A steady daily habit, the free foundation module behind you, and the first lessons of your track complete, with notes you can look back on.' },
  { when: '3 months', text: 'One track finished from start to end. You are comfortable with its core vocabulary and documents, and ready to choose your second track.' },
  { when: '1 year', text: 'The full programme worked through at a calm pace, and a personal library of notes you can return to whenever you need it.' },
];

const CHECKLIST = [
  'Find a quiet spot and silence your notifications',
  'Open the first lesson of your track (the free module needs no account)',
  'Start the 18-minute timer',
  'Write down one thing you learned',
  'Mark the lesson complete and choose tomorrow’s time',
];

const TRACKS = [
  { name: 'I’m brand new', step: 'Start with Module 0, the free preview. Open the first lesson today, then keep going one 18-minute session a day.' },
  { name: 'Language & documents', step: 'Work through the free Module 0 preview, then begin Module 1 (Introductory Framework) and continue through Modules 2 and 3.' },
  { name: 'Money & finance', step: 'Work through the free Module 0 preview and Module 1, then begin Module 4 (Finance, Money & Currency Control).' },
  { name: 'Consumer & contracts', step: 'Work through the free Module 0 preview and Module 1, then begin Module 6 (Consumer Law & Commerce), followed by Module 12 (Contract Law).' },
  { name: 'Councils & utilities', step: 'Work through the free Module 0 preview and Module 1, then begin Module 8 (Councils & Local Government), followed by Module 9 (Utilities & Public Services).' },
  { name: 'Home & mortgages', step: 'Work through the free Module 0 preview and Module 1, then begin Module 10 (Mortgages & Title Fraud).' },
];

const formatTime = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

function SessionTimer() {
  const [left, setLeft] = useState(SESSION_SECONDS);
  const [running, setRunning] = useState(false);
  const endsAt = useRef(0);

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => {
      const remaining = Math.max(0, Math.round((endsAt.current - Date.now()) / 1000));
      setLeft(remaining);
      if (remaining === 0) setRunning(false);
    }, 250);
    return () => window.clearInterval(id);
  }, [running]);

  const toggle = () => {
    if (!running) endsAt.current = Date.now() + (left === 0 ? SESSION_SECONDS : left) * 1000;
    if (!running && left === 0) setLeft(SESSION_SECONDS);
    setRunning(r => !r);
  };

  return (
    <div className="rounded-lg border bg-accent/50 p-4 flex flex-col items-center gap-3 text-center">
      <p className="text-xs font-semibold tracking-widest text-primary flex items-center gap-1.5"><Timer className="h-4 w-4" />18-MINUTE TIMER</p>
      <div role="timer" aria-live="off" aria-label="Time remaining" className="font-mono text-5xl tabular-nums">{formatTime(left)}</div>
      <p className="text-sm text-muted-foreground min-h-5">{left === 0 ? 'Session complete. Well done — see you tomorrow.' : running ? 'Focus on one lesson until it rings.' : 'Ready when you are.'}</p>
      <div className="flex gap-2">
        <Button onClick={toggle}>{running ? <><Pause className="h-4 w-4" />Pause timer</> : <><Play className="h-4 w-4" />{left === SESSION_SECONDS || left === 0 ? 'Start timer' : 'Resume timer'}</>}</Button>
        <Button variant="outline" onClick={() => { setRunning(false); setLeft(SESSION_SECONDS); }}><RotateCcw className="h-4 w-4" />Reset</Button>
      </div>
    </div>
  );
}

const WelcomeExplainer = () => {
  const [open, setOpen] = useState(false);
  const [chapter, setChapter] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [done, setDone] = useState<Record<number, boolean>>({});
  const [track, setTrack] = useState<number | null>(null);

  // Open once, on the first visit to the homepage.
  useEffect(() => {
    try { if (!localStorage.getItem(DISMISSED_KEY)) setOpen(true); } catch { /* storage unavailable */ }
  }, []);

  // "Play" walks through the captioned chapters like a video would.
  useEffect(() => {
    if (!playing || !open) return;
    const id = window.setTimeout(() => {
      if (chapter >= CHAPTERS.length - 1) setPlaying(false);
      else setChapter(c => c + 1);
    }, CHAPTER_SECONDS * 1000);
    return () => window.clearTimeout(id);
  }, [playing, open, chapter]);

  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) {
      setPlaying(false);
      try { localStorage.setItem(DISMISSED_KEY, '1'); } catch { /* storage unavailable */ }
    }
  };

  const current = CHAPTERS[chapter];

  return (
    <>
      <Button
        variant="outline"
        className="fixed bottom-6 left-4 sm:left-6 z-40 rounded-full bg-background shadow-lg"
        onClick={() => setOpen(true)}
      >
        <CirclePlay className="h-4 w-4 text-primary" />How to use iRise Academy
      </Button>

      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-3xl w-[calc(100%-1.5rem)] max-h-[90vh] overflow-y-auto rounded-lg p-4 sm:p-6">
          <DialogHeader className="pr-6 text-left">
            <DialogTitle className="text-xl sm:text-2xl">Welcome to iRise Academy — How to use iRise Academy</DialogTitle>
            <DialogDescription>A six-chapter guide to the 18-minutes-a-day method. Takes about a minute.</DialogDescription>
          </DialogHeader>

          {/* Video-style explainer panel */}
          <section aria-label="Explainer" className="rounded-xl bg-foreground text-background overflow-hidden">
            <div className="p-5 sm:p-8 min-h-48 flex flex-col justify-center" aria-live="polite">
              <p className="text-xs font-semibold tracking-widest opacity-70">CHAPTER {chapter + 1} OF {CHAPTERS.length}</p>
              <h3 className="text-2xl sm:text-3xl font-bold mt-2">{current.title}</h3>
              <p className="mt-3 text-base sm:text-lg leading-relaxed opacity-90">{current.caption}</p>
            </div>
            <div className="flex gap-1 px-5 sm:px-8" aria-hidden="true">
              {CHAPTERS.map((c, i) => <span key={c.title} className={cn('h-1 flex-1 rounded-full bg-background/25', i <= chapter && 'bg-primary')} />)}
            </div>
            <div className="flex items-center justify-between gap-2 p-3 sm:px-6">
              <Button size="sm" variant="secondary" onClick={() => { if (!playing && chapter === CHAPTERS.length - 1) setChapter(0); setPlaying(p => !p); }}>
                {playing ? <><Pause className="h-4 w-4" />Pause</> : <><Play className="h-4 w-4" />Play chapters</>}
              </Button>
              <div className="flex gap-1">
                <Button size="sm" variant="secondary" disabled={chapter === 0} onClick={() => setChapter(c => c - 1)}><ChevronLeft className="h-4 w-4" /><span className="sr-only sm:not-sr-only">Previous</span></Button>
                <Button size="sm" variant="secondary" disabled={chapter === CHAPTERS.length - 1} onClick={() => setChapter(c => c + 1)}><span className="sr-only sm:not-sr-only">Next</span><ChevronRight className="h-4 w-4" /></Button>
              </div>
            </div>
          </section>

          <nav aria-label="Chapters" className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {CHAPTERS.map((c, i) => (
              <button
                key={c.title}
                type="button"
                aria-current={i === chapter ? 'step' : undefined}
                onClick={() => { setChapter(i); setPlaying(false); }}
                className={cn('rounded-lg border p-3 text-left text-sm transition-colors hover:bg-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-ring', i === chapter && 'border-primary bg-accent')}
              >
                <span className="block text-xs text-muted-foreground">Chapter {i + 1}</span>
                <span className="font-medium">{c.title}</span>
              </button>
            ))}
          </nav>

          <section aria-labelledby="welcome-expect" className="space-y-3">
            <h3 id="welcome-expect" className="font-semibold text-lg">What to expect</h3>
            <div className="grid sm:grid-cols-3 gap-3">
              {MILESTONES.map(m => (
                <div key={m.when} className="rounded-lg border p-4">
                  <p className="text-primary font-bold text-lg">{m.when}</p>
                  <p className="text-sm text-muted-foreground mt-1">{m.text}</p>
                </div>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">A guide to steady study, not a promise of results. Your progress depends on your own practice.</p>
          </section>

          <section aria-labelledby="welcome-first" className="space-y-3">
            <h3 id="welcome-first" className="font-semibold text-lg">Your first-session checklist</h3>
            <div className="grid md:grid-cols-2 gap-4">
              <ul className="space-y-2">
                {CHECKLIST.map((item, i) => (
                  <li key={item}>
                    <label className="flex items-start gap-2 text-sm cursor-pointer">
                      <Checkbox className="mt-0.5" checked={!!done[i]} onCheckedChange={v => setDone(d => ({ ...d, [i]: !!v }))} />
                      <span className={cn(done[i] && 'line-through text-muted-foreground')}>{item}</span>
                    </label>
                  </li>
                ))}
              </ul>
              <SessionTimer />
            </div>
          </section>

          <section aria-labelledby="welcome-track" className="space-y-3">
            <h3 id="welcome-track" className="font-semibold text-lg">Pick your track</h3>
            <p className="text-sm text-muted-foreground">Choose the one that matters most to you right now. You can take the others later.</p>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Tracks">
              {TRACKS.map((t, i) => (
                <Button key={t.name} size="sm" variant={track === i ? 'default' : 'outline'} aria-pressed={track === i} onClick={() => setTrack(i)}>{t.name}</Button>
              ))}
            </div>
            <div className="rounded-lg border bg-accent/50 p-4 text-sm min-h-16" aria-live="polite">
              {track === null ? <span className="text-muted-foreground">Choose a track to see your recommended first step.</span>
                : <><span className="block text-xs font-semibold tracking-widest text-primary mb-1">RECOMMENDED FIRST STEP</span>{TRACKS[track].step}</>}
            </div>
          </section>

          <details className="rounded-lg border p-4 text-sm">
            <summary className="font-semibold cursor-pointer">Read the summary</summary>
            <div className="mt-3 space-y-2 text-muted-foreground">
              {CHAPTERS.map((c, i) => <p key={c.title}><span className="font-medium text-foreground">{i + 1}. {c.title}.</span> {c.caption}</p>)}
            </div>
          </details>

          <div className="flex flex-col sm:flex-row gap-2 sm:justify-end">
            <Button variant="outline" asChild onClick={() => onOpenChange(false)}><Link to="/courses/agnotology-epistemic-sovereignty">Preview the free lessons</Link></Button>
            <Button asChild onClick={() => onOpenChange(false)}><Link to="/onboarding">Start my onboarding</Link></Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
};

export default WelcomeExplainer;
