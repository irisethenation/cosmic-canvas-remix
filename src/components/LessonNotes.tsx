import ReactMarkdown from 'react-markdown';
import { stripRepeatedTitle } from '@/lib/lessonNav';

interface LessonNotesProps {
  content: string;
  lessonTitle: string;
}

/** Lesson notes with headings, lists and emphasis laid out for reading. */
const LessonNotes = ({ content, lessonTitle }: LessonNotesProps) => (
  <div className="max-w-2xl text-foreground">
    <ReactMarkdown
      components={{
        h1: ({ children }) => <h2 className="text-xl font-semibold mt-8 mb-3 first:mt-0">{children}</h2>,
        h2: ({ children }) => (
          <h2 className="text-xs font-semibold uppercase tracking-widest text-primary mt-8 mb-3 first:mt-0">{children}</h2>
        ),
        h3: ({ children }) => <h3 className="text-base font-semibold mt-6 mb-2">{children}</h3>,
        p: ({ children }) => <p className="text-base leading-7 mb-4">{children}</p>,
        ul: ({ children }) => <ul className="space-y-2 mb-4 list-disc pl-5 marker:text-primary">{children}</ul>,
        ol: ({ children }) => <ol className="space-y-2 mb-4 list-decimal pl-5 marker:text-primary">{children}</ol>,
        li: ({ children }) => <li className="text-base leading-7 pl-1">{children}</li>,
        blockquote: ({ children }) => (
          <blockquote className="border-l-2 border-primary/40 pl-4 text-muted-foreground mb-4">{children}</blockquote>
        ),
        a: ({ children, href }) => (
          <a href={href} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2">
            {children}
          </a>
        ),
      }}
    >
      {stripRepeatedTitle(content, lessonTitle)}
    </ReactMarkdown>
  </div>
);

export default LessonNotes;
