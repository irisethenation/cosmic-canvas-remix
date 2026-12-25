// Decides where the "Next" button of a lesson leads, and tidies lesson notes.

export interface NextLesson {
  id: string;
  title: string;
  is_free?: boolean | null;
}

export type NextStep =
  | { kind: 'lesson'; id: string; title: string }
  | { kind: 'enrol' }
  | { kind: 'none' };

/**
 * A free lesson never leads into a locked page: when the next lesson is paid
 * and the visitor has no access to it, the next step is enrolment.
 */
export function nextStep(next: NextLesson | null, hasCourseAccess: boolean): NextStep {
  if (!next) return { kind: 'none' };
  if (next.is_free || hasCourseAccess) return { kind: 'lesson', id: next.id, title: next.title };
  return { kind: 'enrol' };
}

const normalise = (s: string) =>
  s.replace(/^lesson\s+[\d.]+\s*[—–-]\s*/i, '').replace(/\s+/g, ' ').trim().toLowerCase();

/** Drops a first heading that only repeats the lesson title shown above the notes. */
export function stripRepeatedTitle(markdown: string, lessonTitle: string): string {
  const match = markdown.match(/^\s*#\s+(.+?)\s*(\r?\n|$)/);
  if (match && normalise(match[1]) === normalise(lessonTitle)) {
    return markdown.slice(match[0].length).replace(/^\s+/, '');
  }
  return markdown;
}

/**
 * How a lesson is labelled in lists: a lesson with no recording or document
 * uploaded yet is a reading lesson, never advertised as a video.
 */
export function lessonFormatLabel(contentType: string, hasMedia: boolean): string {
  return hasMedia ? contentType : 'Reading';
}
