/**
 * The student's uploaded notes as a list: each file's state in plain words, when the daily cap frees up,
 * and topic levels once a file is removed. Pure, no imports, so the self-check runs in plain Node.
 */

export type DocStatus = 'pending' | 'processing' | 'done' | 'failed' | 'skipped';
export type CourseSource = 'folder' | 'ai' | 'user' | null;
export type Level = 'none' | 'weak' | 'okay' | 'strong';

/** One `documents` row, as the app reads it. */
export type NoteDoc = {
  id: number;
  title: string;
  path: string;
  status: DocStatus;
  error: string | null;
  course_id: number | null;
  course_source: CourseSource;
  updated_at: string;
};

export type NoteRow = {
  label: 'Uploading' | 'Analysing' | 'Done' | 'Failed' | 'Skipped' | 'Needs a course';
  tone: 'busy' | 'ok' | 'warn' | 'bad';
  /** A full sentence saying what went wrong or what to do; null when there is nothing to say. */
  reason: string | null;
  /** Failed or skipped files can be sent again (the student picks the file again: originals aren't kept). */
  canRetry: boolean;
  /** The AI chose the course, so the student is asked to confirm or change it. */
  aiCourse: boolean;
};

// Must match DAILY_CAP and the 24-hour window in supabase/functions/notes-ingest/index.ts.
export const DAILY_CAP = 25;
const WINDOW_MS = 24 * 3_600_000;
const CAP_MESSAGE = /today’s limit of \d+ note analyses/;

/** What the list shows for one file. Errors written by the server are already plain sentences. */
export function describeNote(doc: NoteDoc): NoteRow {
  const aiCourse = doc.course_source === 'ai' && doc.course_id !== null;
  switch (doc.status) {
    case 'pending':
      return { label: 'Uploading', tone: 'busy', reason: null, canRetry: false, aiCourse };
    case 'processing':
      return { label: 'Analysing', tone: 'busy', reason: null, canRetry: false, aiCourse };
    case 'skipped':
      return { label: 'Skipped', tone: 'warn', reason: doc.error ?? 'This file couldn’t be read.', canRetry: true, aiCourse };
    case 'failed':
      return { label: 'Failed', tone: 'bad', reason: doc.error ?? 'Something went wrong reading this file. Try again.', canRetry: true, aiCourse };
    case 'done':
      // Done without a course: the AI couldn't tell which course the file is for.
      if (doc.course_id === null) {
        return { label: 'Needs a course', tone: 'warn', reason: doc.error ?? 'Choose a course to include this file.', canRetry: false, aiCourse: false };
      }
      return { label: 'Done', tone: 'ok', reason: null, canRetry: false, aiCourse };
  }
}

/** Whether a failure was the daily cap, so the app can say when to try again instead. */
export function isCapError(error: string | null): boolean {
  return !!error && CAP_MESSAGE.test(error);
}

/**
 * When the next analysis is allowed, from the start times of the student's analyses: the cap counts the
 * last 24 hours, so a slot frees up 24 hours after the oldest analysis in that window. Null when under the cap.
 */
export function capFreesAt(jobStarts: string[], now: number): Date | null {
  const inWindow = jobStarts
    .map((s) => Date.parse(s))
    .filter((t) => Number.isFinite(t) && t >= now - WINDOW_MS)
    .sort((a, b) => a - b);
  if (inWindow.length < DAILY_CAP) return null;
  // With more than the cap in the window, enough must drop out to get back under it.
  return new Date(inWindow[inWindow.length - DAILY_CAP] + WINDOW_MS);
}

/** The cap sentence with a time to try again, e.g. "…You can analyse more notes after 3:40 pm." */
export function capSentence(freesAt: Date, now: number): string {
  const h = freesAt.getHours();
  const time = `${h % 12 || 12}:${String(freesAt.getMinutes()).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
  const sameDay = new Date(now).toDateString() === freesAt.toDateString();
  return `You’ve reached the limit of ${DAILY_CAP} note analyses a day. You can analyse more after ${time}${sameDay ? '' : ' tomorrow'}.`;
}

const ORDER: Level[] = ['none', 'weak', 'okay', 'strong'];

export type Reading = { topic_id: number; level: Level; reason: string };
export type TopicLevel = { id: number; understanding: Level | null; understanding_reason: string | null };

/**
 * Each topic's level from the readings left after a file is removed: the best reading wins, as in
 * notes-ingest's reaggregate (DECISIONS.md, 2026-10-18), and a topic with none left goes back to unrated.
 */
export function levelsFrom(topicIds: number[], readings: Reading[]): TopicLevel[] {
  const best = new Map<number, Reading>();
  for (const r of readings) {
    const current = best.get(r.topic_id);
    if (!current || ORDER.indexOf(r.level) > ORDER.indexOf(current.level)) best.set(r.topic_id, r);
  }
  return topicIds.map((id) => {
    const r = best.get(id);
    return { id, understanding: r?.level ?? null, understanding_reason: r?.reason ?? null };
  });
}

/** Newest first, so a file the student just added is at the top. */
export function sortNotes(docs: NoteDoc[]): NoteDoc[] {
  return [...docs].sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at) || b.id - a.id);
}
