import { describe, expect, it } from 'vitest';
import { lessonFormatLabel, nextStep, stripRepeatedTitle } from './lessonNav';

describe('nextStep', () => {
  const paid = { id: 'l11', title: 'Lesson 1.1', is_free: false };
  const free = { id: 'l02', title: 'Lesson 0.2', is_free: true };

  it('opens the next free lesson without any access', () => {
    expect(nextStep(free, false)).toEqual({ kind: 'lesson', id: 'l02', title: 'Lesson 0.2' });
  });
  it('sends a visitor to enrolment instead of a locked lesson', () => {
    expect(nextStep(paid, false)).toEqual({ kind: 'enrol' });
  });
  it('opens a paid lesson for a student with access', () => {
    expect(nextStep(paid, true)).toEqual({ kind: 'lesson', id: 'l11', title: 'Lesson 1.1' });
  });
  it('has no next step after the last lesson', () => {
    expect(nextStep(null, true)).toEqual({ kind: 'none' });
  });
});

describe('stripRepeatedTitle', () => {
  it('removes a first heading that repeats the lesson title', () => {
    const md = '# What Ignorance Is\n\n## Learning Objectives\n- one';
    expect(stripRepeatedTitle(md, 'Lesson 0.1 — What Ignorance Is')).toBe('## Learning Objectives\n- one');
  });
  it('keeps a first heading that says something else', () => {
    const md = '# Overview\n\nText';
    expect(stripRepeatedTitle(md, 'Lesson 0.1 — What Ignorance Is')).toBe(md);
  });
});

describe('lessonFormatLabel', () => {
  it('never advertises a video that has not been uploaded', () => {
    expect(lessonFormatLabel('VIDEO', false)).toBe('Reading');
  });
  it('keeps the format once the recording exists', () => {
    expect(lessonFormatLabel('VIDEO', true)).toBe('VIDEO');
  });
});
