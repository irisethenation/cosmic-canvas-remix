import { useEffect, useState, useCallback, useRef } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { supabase } from '@/integrations/supabase/client';
import GeometricBackground from '@/components/GeometricBackground';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { 
  ArrowLeft,
  ArrowRight, 
  BookOpen, 
  CheckCircle,
  Clock,
  FileText,
  Headphones,
  Play,
  Video,
  User,
  LogOut
} from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { useSubscription } from '@/hooks/useSubscription';
import { getPaddleEnvironment } from '@/lib/paddle';
import UpgradeCTA from '@/components/UpgradeCTA';
import LessonNotes from '@/components/LessonNotes';
import { nextStep } from '@/lib/lessonNav';

interface Lesson {
  id: string;
  title: string;
  content_type: string;
  content_url: string | null;
  content_text: string | null;
  content_md: string | null;
  video_url: string | null;
  duration_seconds: number | null;
  is_free: boolean;
  order_index: number;
  module_id: string;
}

interface Module {
  id: string;
  title: string;
  course_id: string;
  order_index: number;
}

interface Course {
  id: string;
  title: string;
  slug: string;
  tier_required: number;
}

interface LessonProgress {
  id: string;
  percent_complete: number;
  completed: boolean;
  last_position_seconds: number | null;
}

interface SiblingLesson {
  id: string;
  title: string;
  is_free?: boolean | null;
}

const contentTypeIcons: Record<string, React.ElementType> = {
  VIDEO: Video,
  AUDIO: Headphones,
  PDF: FileText,
  TEXT: BookOpen,
};

const LessonPlayer = () => {
  const { lessonId } = useParams<{ lessonId: string }>();
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const { toast } = useToast();

  const [lesson, setLesson] = useState<Lesson | null>(null);
  const [module, setModule] = useState<Module | null>(null);
  const [course, setCourse] = useState<Course | null>(null);
  const [progress, setProgress] = useState<LessonProgress | null>(null);
  const [prevLesson, setPrevLesson] = useState<SiblingLesson | null>(null);
  const [nextLesson, setNextLesson] = useState<SiblingLesson | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [previewCompleted, setPreviewCompleted] = useState(false);
  const [purchased, setPurchased] = useState(false);
  const { tier: subscriptionTier } = useSubscription();
  const videoRef = useRef<HTMLVideoElement>(null);
  const lastSaveRef = useRef(0);

  useEffect(() => {
    const fetchLessonData = async () => {
      if (!lessonId) return;

      // Reset all per-lesson state so stale progress, navigation, or
      // completion from the previous lesson never leaks into this one.
      setLesson(null);
      setModule(null);
      setCourse(null);
      setProgress(null);
      setPrevLesson(null);
      setNextLesson(null);
      setPreviewCompleted(false);
      setPurchased(false);
      setLoading(true);

      // Fetch lesson
      const { data: lessonData, error: lessonError } = await supabase
        .from('lessons')
        .select('*')
        .eq('id', lessonId)
        .maybeSingle();

      if (lessonError || !lessonData) {
        setLoading(false);
        return;
      }

      setLesson(lessonData);

      // Fetch module
      const { data: moduleData } = await supabase
        .from('modules')
        .select('id, title, course_id, order_index')
        .eq('id', lessonData.module_id)
        .maybeSingle();

      if (moduleData) {
        setModule(moduleData);

        // Fetch course
        const { data: courseData } = await supabase
          .from('courses')
          .select('id, title, slug, tier_required')
          .eq('id', moduleData.course_id)
          .maybeSingle();

        setCourse(courseData);

        // Prev/next across the whole course, including module boundaries
        const [{ data: courseModules }, { data: curriculum }] = await Promise.all([
          supabase
            .from('modules')
            .select('id, order_index')
            .eq('course_id', moduleData.course_id)
            .eq('is_published', true)
            .order('order_index', { ascending: true }),
          supabase
            .from('course_lesson_curriculum')
            .select('id, module_id, title, order_index, is_free')
            .eq('course_id', moduleData.course_id)
            .order('order_index', { ascending: true }),
        ]);

        if (courseModules && curriculum) {
          const moduleOrder = new Map(courseModules.map((m, i) => [m.id, i]));
          const ordered = [...curriculum].sort((a, b) => {
            const mo = (moduleOrder.get(a.module_id) ?? 0) - (moduleOrder.get(b.module_id) ?? 0);
            return mo !== 0 ? mo : a.order_index - b.order_index;
          });
          const currentIndex = ordered.findIndex(l => l.id === lessonId);
          setPrevLesson(currentIndex > 0 ? ordered[currentIndex - 1] : null);
          setNextLesson(currentIndex >= 0 && currentIndex < ordered.length - 1 ? ordered[currentIndex + 1] : null);
        }

        // Verified purchase in this environment (for upgrade-prompt logic)
        if (user && courseData) {
          const [{ data: purchase }, { data: onboarding }] = await Promise.all([
            supabase
              .from('course_purchases')
              .select('id')
              .eq('user_id', user.id)
              .eq('course_id', courseData.id)
              .eq('environment', getPaddleEnvironment())
              .eq('status', 'paid')
              .maybeSingle(),
            supabase.from('onboarding_records').select('access_status').eq('user_id', user.id).maybeSingle(),
          ]);
          // A purchase opens the lessons only once onboarding access is granted.
          setPurchased(!!purchase && onboarding?.access_status === 'Granted');
        }
      }

      // Fetch user progress
      if (user && moduleData) {
        const { data: progressData } = await supabase
          .from('lesson_progress')
          .select('id, percent_complete, completed, last_position_seconds')
          .eq('user_id', user.id)
          .eq('lesson_id', lessonId)
          .maybeSingle();

        setProgress(progressData);

        // Create progress record if doesn't exist, and reflect it locally
        if (!progressData) {
          const { data: created } = await supabase
            .from('lesson_progress')
            .insert({
              user_id: user.id,
              lesson_id: lessonId,
              course_id: moduleData.course_id,
              status: 'IN_PROGRESS',
              percent_complete: 0,
            })
            .select('id, percent_complete, completed, last_position_seconds')
            .maybeSingle();
          if (created) setProgress(created);
        }
      }

      setLoading(false);
    };

    fetchLessonData();
  }, [lessonId, user]);

  const updateProgress = useCallback(async (percentComplete: number, completed: boolean = false, positionSeconds?: number) => {
    if (!user || !lesson || !module) return;

    setSaving(true);
    try {
      const { error } = await supabase
        .from('lesson_progress')
        .upsert({
          user_id: user.id,
          lesson_id: lesson.id,
          course_id: module.course_id,
          percent_complete: percentComplete,
          completed,
          status: completed ? 'COMPLETED' : 'IN_PROGRESS',
          completed_at: completed ? new Date().toISOString() : null,
          ...(positionSeconds !== undefined ? { last_position_seconds: positionSeconds } : {}),
        }, {
          onConflict: 'user_id,lesson_id'
        });

      if (error) throw error;

      setProgress(prev => prev ? {
        ...prev,
        percent_complete: percentComplete,
        completed,
        last_position_seconds: positionSeconds ?? prev.last_position_seconds,
      } : null);

      if (completed) {
        toast({
          title: "Lesson Completed! 🎉",
          description: "Great job! Your progress has been saved.",
        });
      }
    } catch (error) {
      console.error('Error updating progress:', error);
    } finally {
      setSaving(false);
    }
  }, [user, lesson, module, toast]);

  const markAsComplete = () => {
    setPreviewCompleted(true);
    updateProgress(100, true);
  };

  const handleContentEnded = () => {
    setPreviewCompleted(true);
    updateProgress(100, true);
  };

  const ContentIcon = lesson ? contentTypeIcons[lesson.content_type] || BookOpen : BookOpen;

  const hasCourseAccess =
    purchased ||
    ((course?.tier_required ?? 0) > 0 && subscriptionTier >= (course?.tier_required ?? 0));

  const hasMedia = !!(lesson?.video_url || lesson?.content_url);
  const notes = lesson?.content_text || lesson?.content_md || '';
  const next = nextStep(nextLesson, hasCourseAccess);

  if (loading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
      </div>
    );
  }

  if (!lesson) {
    return (
      <div className="min-h-screen bg-background flex flex-col items-center justify-center px-4 text-center">
        <h1 className="text-2xl font-bold text-foreground mb-2">
          {user ? 'Lesson Not Found' : 'This Lesson Is Locked'}
        </h1>
        <p className="text-muted-foreground mb-6 max-w-md">
          {user
            ? 'This lesson is unavailable, not included in your current plan, or waiting for you to finish your onboarding steps.'
            : 'Free preview lessons are open to everyone. Sign in to unlock the full programme.'}
        </p>
        <Link to={user ? '/dashboard' : '/'}>
          <Button>{user ? 'Return to Dashboard' : 'Back to Programme'}</Button>
        </Link>
      </div>
    );
  }


  return (
    <div className="min-h-screen bg-background relative">
      <GeometricBackground />
      
      {/* Header */}
      <header className="sticky top-0 z-50 bg-background/80 backdrop-blur-md border-b border-border">
        <div className="container mx-auto px-4 py-4 flex items-center justify-between">
          <div className="flex items-center gap-4">
            {course && (
              <Link to={`/courses/${course.slug}`}>
                <Button variant="ghost" size="sm">
                  <ArrowLeft className="h-4 w-4 mr-2" />
                  Back to Course
                </Button>
              </Link>
            )}
          </div>
          
          <div className="flex items-center gap-4">
            {progress && (
              <Badge variant={progress.completed ? "default" : "outline"} className={progress.completed ? "bg-green-500" : ""}>
                {progress.completed ? (
                  <>
                    <CheckCircle className="h-3 w-3 mr-1" />
                    Completed
                  </>
                ) : (
                  `${progress.percent_complete}% Complete`
                )}
              </Badge>
            )}
            {user && (
              <Button variant="outline" size="sm" onClick={signOut}>
                <LogOut className="h-4 w-4" />
              </Button>
            )}
          </div>
        </div>
      </header>

      <main className="container mx-auto px-4 py-8 relative z-10">
        {/* Breadcrumb */}
        <div className="mb-6 flex items-center gap-2 text-sm text-muted-foreground">
          {course && (
            <>
              <Link to={`/courses/${course.slug}`} className="hover:text-primary">
                {course.title}
              </Link>
              <span>/</span>
            </>
          )}
          {module && (
            <>
              <span>{module.title}</span>
              <span>/</span>
            </>
          )}
          <span className="text-foreground font-medium">{lesson.title}</span>
        </div>

        <div className="grid gap-6 lg:grid-cols-3">
          {/* Main Content */}
          <div className="lg:col-span-2 space-y-6">
            {/* Video/Content Player */}
            {hasMedia && (
            <Card className="border-border shadow-soft overflow-hidden">
              <div className="aspect-video bg-muted/50 relative">
                {lesson.video_url || lesson.content_url ? (
                  lesson.content_type === 'VIDEO' ? (
                    <video
                      ref={videoRef}
                      src={lesson.video_url || lesson.content_url || ''}
                      controls
                      className="w-full h-full"
                      onLoadedMetadata={() => {
                        // Resume where the learner left off
                        if (videoRef.current && progress?.last_position_seconds) {
                          videoRef.current.currentTime = progress.last_position_seconds;
                        }
                      }}
                      onEnded={handleContentEnded}
                      onPause={(e) => {
                        updateProgress(progress?.percent_complete ?? 0, false, Math.round(e.currentTarget.currentTime));
                      }}
                      onTimeUpdate={(e) => {
                        const video = e.currentTarget;
                        if (!video.duration) return;
                        const percent = Math.round((video.currentTime / video.duration) * 100);
                        const now = Date.now();
                        // Throttle: at most one write per 10s, on 10% boundaries
                        if (percent % 10 === 0 && now - lastSaveRef.current > 10000) {
                          lastSaveRef.current = now;
                          updateProgress(percent, false, Math.round(video.currentTime));
                        }
                      }}
                    >
                      Your browser does not support video playback.
                    </video>
                  ) : lesson.content_type === 'AUDIO' ? (
                    <div className="flex items-center justify-center h-full">
                      <audio
                        src={lesson.content_url || ''}
                        controls
                        className="w-full max-w-md"
                        onEnded={handleContentEnded}
                      >
                        Your browser does not support audio playback.
                      </audio>
                    </div>
                  ) : lesson.content_type === 'PDF' ? (
                    <iframe
                      src={lesson.content_url || ''}
                      className="w-full h-full"
                      title={lesson.title}
                    />
                  ) : (
                    <div className="flex items-center justify-center h-full">
                      <ContentIcon className="h-16 w-16 text-primary/30" />
                    </div>
                  )
                ) : null}
              </div>
            </Card>
            )}

            {/* Lesson Title & Info */}
            <Card className="border-border shadow-soft">
              <CardHeader>
                <div className="flex items-center gap-2 mb-2">
                  <Badge variant="outline" className="border-border">
                    {hasMedia ? <ContentIcon className="h-3 w-3 mr-1" /> : <BookOpen className="h-3 w-3 mr-1" />}
                    {hasMedia ? lesson.content_type : 'Reading'}
                  </Badge>
                  {hasMedia && lesson.duration_seconds && (
                    <Badge variant="outline" className="border-border">
                      <Clock className="h-3 w-3 mr-1" />
                      {Math.floor(lesson.duration_seconds / 60)} min
                    </Badge>
                  )}
                  {lesson.is_free && (
                    <Badge variant="outline" className="border-green-500 text-green-600">
                      Free Lesson
                    </Badge>
                  )}
                </div>
                <CardTitle className="text-2xl text-foreground">{lesson.title}</CardTitle>
              </CardHeader>
              <CardContent>
                {/* Lesson Text Content */}
                {!hasMedia && lesson.content_type !== 'TEXT' && (
                  <p className="text-sm text-muted-foreground mb-6">
                    The {lesson.content_type === 'PDF' ? 'document' : 'recording'} for this lesson is being prepared. Your lesson notes are below.
                  </p>
                )}
                {notes ? (
                  <LessonNotes content={notes} lessonTitle={lesson.title} />
                ) : !hasMedia ? (
                  <p className="text-muted-foreground">This lesson is being prepared.</p>
                ) : null}

                {/* Mark as Complete Button */}
                {user && !progress?.completed && (
                  <div className="mt-6 pt-6 border-t border-border">
                    <Button 
                      onClick={markAsComplete}
                      disabled={saving}
                      className="bg-gradient-primary hover:opacity-90"
                    >
                      <CheckCircle className="h-4 w-4 mr-2" />
                      {saving ? 'Saving...' : 'Mark as Complete'}
                    </Button>
                  </div>
                )}

                {/* Finish preview (anonymous visitors) */}
                {!user && lesson.is_free && !previewCompleted && (
                  <div className="mt-6 pt-6 border-t border-border">
                    <Button
                      onClick={() => setPreviewCompleted(true)}
                      className="bg-gradient-primary hover:opacity-90"
                    >
                      <CheckCircle className="h-4 w-4 mr-2" />
                      I've finished this preview
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Upgrade CTA after finishing a free preview — hidden from users
                who already own the course or have a qualifying membership */}
            {lesson.is_free && !hasCourseAccess && (previewCompleted || progress?.completed) && (
              <UpgradeCTA
                courseTitle={course?.title}
                courseSlug={course?.slug}
                courseId={course?.id}
                isAuthenticated={!!user}
              />
            )}

            {/* Navigation */}
            <div className="flex items-center justify-between">
              {prevLesson ? (
                <Link to={`/lessons/${prevLesson.id}`}>
                  <Button variant="outline" className="border-border">
                    <ArrowLeft className="h-4 w-4 mr-2" />
                    <span className="hidden sm:inline">Previous:</span> {prevLesson.title.slice(0, 20)}...
                  </Button>
                </Link>
              ) : (
                <div />
              )}
              
              {next.kind === 'lesson' ? (
                <Link to={`/lessons/${next.id}`}>
                  <Button className="bg-gradient-primary hover:opacity-90">
                    <span className="hidden sm:inline">Next:</span> {next.title.slice(0, 20)}...
                    <ArrowRight className="h-4 w-4 ml-2" />
                  </Button>
                </Link>
              ) : next.kind === 'enrol' ? (
                <Link to="/onboarding">
                  <Button className="bg-gradient-primary hover:opacity-90">
                    Enrol to continue
                    <ArrowRight className="h-4 w-4 ml-2" />
                  </Button>
                </Link>
              ) : progress?.completed ? (
                course && (
                  <Link to={`/courses/${course.slug}`}>
                    <Button className="bg-gradient-primary hover:opacity-90">
                      <CheckCircle className="h-4 w-4 mr-2" />
                      Return to Course
                    </Button>
                  </Link>
                )
              ) : null}
            </div>
          </div>

          {/* Sidebar */}
          <div className="space-y-4">
            {/* Progress Card */}
            {user && (
              <Card className="border-border shadow-soft">
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm font-medium text-foreground">Lesson Progress</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="space-y-2">
                    <div className="flex justify-between text-sm">
                      <span className="text-muted-foreground">Completion</span>
                      <span className="font-medium text-foreground">
                        {progress?.percent_complete || 0}%
                      </span>
                    </div>
                    <Progress value={progress?.percent_complete || 0} className="h-2" />
                  </div>
                  {progress?.completed && (
                    <div className="mt-4 flex items-center gap-2 text-green-600">
                      <CheckCircle className="h-4 w-4" />
                      <span className="text-sm font-medium">Completed!</span>
                    </div>
                  )}
                </CardContent>
              </Card>
            )}

            {/* Course Info */}
            {course && (
              <Card className="border-border shadow-soft">
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm font-medium text-foreground">About This Course</CardTitle>
                </CardHeader>
                <CardContent>
                  <Link to={`/courses/${course.slug}`} className="text-primary hover:underline font-medium">
                    {course.title}
                  </Link>
                  {module && (
                    <p className="text-sm text-muted-foreground mt-2">
                      Module: {module.title}
                    </p>
                  )}
                </CardContent>
              </Card>
            )}
          </div>
        </div>
      </main>
    </div>
  );
};

export default LessonPlayer;
