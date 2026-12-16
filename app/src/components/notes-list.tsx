import * as DocumentPicker from 'expo-document-picker';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { Text } from '@/components/ui/text';
import type { Course } from '@/data/courses';
import { chooseNoteCourse, removeNote, resetNote } from '@/lib/note-docs';
import { summariseNotes } from '@/lib/note-files';
import { capSentence, describeNote, isCapError, type NoteDoc, type NoteRow } from '@/lib/note-list';
import { analyseNotes } from '@/lib/note-sync';
import { useNow } from '@/lib/planning';
import { cn } from '@/lib/utils';

const TONE: Record<NoteRow['tone'], string> = {
  busy: 'bg-secondary text-secondary-foreground',
  ok: 'bg-primary text-primary-foreground',
  warn: 'bg-secondary text-foreground',
  bad: 'bg-secondary text-destructive',
};

type Props = {
  course: Course;
  courses: Course[];
  docs: NoteDoc[];
  capFrees: Date | null;
  online: boolean;
  /** After anything changes topic levels: refresh the notes list and the store. */
  onChanged: () => Promise<void>;
};

/**
 * "Your notes" for one course: each uploaded file's state with its reason, Retry for failed and skipped
 * files, confirm or change a course the AI chose, and Remove, which takes the file's ratings off its topics.
 */
export function NotesList({ course, courses, docs, capFrees, online, onChanged }: Props) {
  const [busyId, setBusyId] = useState<number | null>(null);
  const [choosing, setChoosing] = useState<number | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  // Remove asks for a second tap: it changes topic levels, and the file would have to be uploaded again.
  const [removing, setRemoving] = useState<number | null>(null);

  const now = useNow();
  if (!docs.length) return null;
  const capped = capFrees !== null && capFrees.getTime() > now;

  async function run(id: number, work: () => Promise<string | null>) {
    setBusyId(id);
    setMessage(null);
    try {
      setMessage(await work());
      await onChanged();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  }

  /** Originals aren't kept after reading, so sending a note again means picking the file again. */
  async function sendAgain(doc: NoteDoc): Promise<string | null> {
    const picked = await DocumentPicker.getDocumentAsync({ multiple: false, type: '*/*', copyToCacheDirectory: true });
    if (picked.canceled) return 'Nothing was sent. Pick the file to send it again.';
    await resetNote(doc.id);
    return summariseNotes(await analyseNotes(course.code, picked.assets.slice(0, 1), doc.path)).join('\n') || null;
  }

  const retry = (doc: NoteDoc) => run(doc.id, () => sendAgain(doc));
  const confirm = (doc: NoteDoc) =>
    run(doc.id, async () => {
      await chooseNoteCourse(doc.id, String(doc.course_id), false);
      return null;
    });
  const change = (doc: NoteDoc, to: Course) =>
    run(doc.id, async () => {
      setChoosing(null);
      await chooseNoteCourse(doc.id, to.id, true);
      const sent = await sendAgain(doc);
      return `Filed under ${to.code}. ${sent ?? ''}`.trim();
    });
  const remove = (doc: NoteDoc) =>
    run(doc.id, async () => {
      await removeNote(doc.id);
      return `Removed ${doc.title}. Topic levels now come from your other notes.`;
    });

  return (
    <View className="gap-2">
      <Text className="text-foreground px-1 text-base font-semibold">Your notes</Text>
      <View className="bg-card border-border overflow-hidden rounded-2xl border">
        {docs.map((doc, i) => {
          const row = describeNote(doc);
          const reason = isCapError(doc.error) && capped ? capSentence(capFrees!, now) : row.reason;
          const filedUnder = courses.find((c) => Number(c.id) === doc.course_id);
          const busy = busyId === doc.id;
          const actions = online && busyId === null;
          return (
            <View key={doc.id} className={cn('gap-1.5 px-4 py-3', i < docs.length - 1 && 'border-border border-b')}>
              <View className="flex-row items-center justify-between gap-3">
                <Text className="text-foreground flex-1 text-sm font-medium" numberOfLines={1}>
                  {doc.title}
                </Text>
                <Text className={cn('overflow-hidden rounded-full px-2.5 py-0.5 text-xs font-semibold', TONE[row.tone])}>
                  {busy ? 'Working…' : row.label}
                </Text>
              </View>
              {reason ? <Text className="text-muted-foreground text-xs leading-5">{reason}</Text> : null}
              {row.aiCourse && filedUnder ? (
                <Text className="text-muted-foreground text-xs">The AI filed this under {filedUnder.code}. Is that right?</Text>
              ) : null}
              {doc.course_source === 'user' && filedUnder && filedUnder.id !== course.id ? (
                <Text className="text-muted-foreground text-xs">You moved this to {filedUnder.code}.</Text>
              ) : null}

              <View className="flex-row flex-wrap gap-x-4">
                {row.canRetry ? <Action label="Retry" disabled={!actions || (capped && isCapError(doc.error))} onPress={() => retry(doc)} /> : null}
                {row.aiCourse ? <Action label="Confirm course" disabled={!actions} onPress={() => confirm(doc)} /> : null}
                {row.aiCourse || row.label === 'Needs a course' ? (
                  <Action label="Change course" disabled={!actions} onPress={() => setChoosing((id) => (id === doc.id ? null : doc.id))} />
                ) : null}
                <Action
                  label={removing === doc.id ? 'Tap again to remove' : 'Remove'}
                  danger
                  disabled={!actions}
                  onPress={() => {
                    if (removing !== doc.id) return setRemoving(doc.id);
                    setRemoving(null);
                    remove(doc);
                  }}
                />
              </View>

              {choosing === doc.id ? (
                <View className="gap-1">
                  <Text className="text-muted-foreground text-xs">Which course is this for? You’ll pick the file again so it’s read against that course’s topics.</Text>
                  <View className="flex-row flex-wrap gap-2">
                    {courses
                      .filter((c) => Number(c.id) !== doc.course_id)
                      .map((c) => (
                        <Pressable
                          key={c.id}
                          accessibilityRole="button"
                          onPress={() => change(doc, c)}
                          className="bg-secondary min-h-9 justify-center rounded-full px-3 active:opacity-70">
                          <Text className="text-secondary-foreground text-sm font-semibold">{c.code}</Text>
                        </Pressable>
                      ))}
                  </View>
                </View>
              ) : null}
            </View>
          );
        })}
      </View>
      {message ? <Text className="text-muted-foreground px-1 text-xs leading-5">{message}</Text> : null}
      {!online ? <Text className="text-muted-foreground px-1 text-xs">Connect to the internet to change your notes.</Text> : null}
    </View>
  );
}

function Action({ label, onPress, disabled, danger }: { label: string; onPress: () => void; disabled: boolean; danger?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={6}
      className={cn('min-h-9 justify-center', disabled && 'opacity-40')}>
      <Text className={cn('text-sm font-semibold', danger ? 'text-destructive' : 'text-primary')}>{label}</Text>
    </Pressable>
  );
}
