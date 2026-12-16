import { useCallback, useEffect, useState } from 'react';

import { capFreesAt, levelsFrom, sortNotes, type NoteDoc, type Reading } from '@/lib/note-list';
import { supabase } from '@/lib/supabase';

const COLUMNS = 'id, title, path, status, error, course_id, course_source, updated_at';

/**
 * A course's uploaded notes: files filed under it, plus files added from its page that no course was
 * found for. Refreshes live as notes-ingest updates each row, and on `refresh()`.
 */
export function useCourseNotes(courseId: string, courseCode: string, online: boolean) {
  const [docs, setDocs] = useState<NoteDoc[]>([]);
  const [capFrees, setCapFrees] = useState<Date | null>(null);

  const refresh = useCallback(async () => {
    const id = Number(courseId);
    if (!online || !Number.isFinite(id)) return;
    // Course codes are letters and digits, so they are safe inside the filter.
    const { data } = await supabase
      .from('documents')
      .select(COLUMNS)
      .or(`course_id.eq.${id},and(course_id.is.null,path.like.${courseCode}/*)`);
    const list = sortNotes((data ?? []) as NoteDoc[]);
    setDocs(list);
    setCapFrees(list.some((d) => d.status === 'failed') ? await capTime() : null);
  }, [courseId, courseCode, online]);

  useEffect(() => {
    if (!online) return;
    const channel = supabase.channel(`notes:${courseId}`);
    supabase.auth.getSession().then(({ data }) => {
      refresh();
      const userId = data.session?.user.id;
      if (!userId) return;
      channel
        .on('postgres_changes', { event: '*', schema: 'public', table: 'documents', filter: `user_id=eq.${userId}` }, () => refresh())
        .subscribe();
    });
    return () => {
      supabase.removeChannel(channel);
    };
  }, [courseId, online, refresh]);

  return { docs, capFrees, refresh };
}

/** When the daily analysis cap frees up, or null when the student is under it. */
async function capTime(): Promise<Date | null> {
  const since = new Date(Date.now() - 24 * 3_600_000).toISOString();
  const { data } = await supabase.from('sync_jobs').select('created_at').gte('created_at', since);
  return capFreesAt((data ?? []).map((j) => j.created_at as string), Date.now());
}

/**
 * Files the note under a course the student chose, and clears its analysed hash so the next upload of
 * the same file is read again against that course's topics (the original isn't kept, so it must be picked again).
 */
export async function chooseNoteCourse(docId: number, courseId: string, reanalyse: boolean) {
  const fields: Record<string, unknown> = { course_id: Number(courseId), course_source: 'user', updated_at: new Date().toISOString() };
  if (reanalyse) fields.analyzed_hash = null;
  const { error } = await supabase.from('documents').update(fields).eq('id', docId);
  if (error) throw new Error('Couldn’t change the course. Try again.');
}

/** Forgets that a note was analysed, so sending the same file again reads it again instead of reporting it unchanged. */
export async function resetNote(docId: number) {
  const { error } = await supabase.from('documents').update({ analyzed_hash: null }).eq('id', docId);
  if (error) throw new Error('Couldn’t get this note ready to send again. Try again.');
}

/**
 * Removes a note and what it said about each topic, then recomputes those topics' levels from the
 * student's other notes (the same best-reading rule notes-ingest uses).
 */
export async function removeNote(docId: number) {
  const { data: scored } = await supabase.from('document_topics').select('topic_id').eq('document_id', docId);
  const topicIds = [...new Set((scored ?? []).map((r) => r.topic_id as number))];
  const { error } = await supabase.from('documents').delete().eq('id', docId);
  if (error) throw new Error('Couldn’t remove this note. Try again.');
  if (!topicIds.length) return;
  const { data: rest } = await supabase.from('document_topics').select('topic_id, level, reason').in('topic_id', topicIds);
  const now = new Date().toISOString();
  for (const t of levelsFrom(topicIds, (rest ?? []) as Reading[])) {
    await supabase
      .from('topics')
      .update({ understanding: t.understanding, understanding_reason: t.understanding_reason, analyzed_at: t.understanding ? now : null })
      .eq('id', t.id);
  }
}
