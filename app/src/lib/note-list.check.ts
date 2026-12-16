// Run: node src/lib/note-list.check.ts
import assert from 'node:assert/strict';

import { bestByTopic } from '../../../supabase/functions/_shared/aggregate.ts';
import { DAILY_CAP, capFreesAt, capSentence, describeNote, isCapError, levelsFrom, sortNotes, type NoteDoc, type Reading } from './note-list.ts';

const doc = (over: Partial<NoteDoc>): NoteDoc => ({
  id: 1,
  title: 'Week 3.pdf',
  path: 'MATH1051/Week 3.pdf',
  status: 'done',
  error: null,
  course_id: 7,
  course_source: 'folder',
  updated_at: '2026-12-16T09:00:00Z',
  ...over,
});

// States, in words.
assert.equal(describeNote(doc({ status: 'pending' })).label, 'Uploading');
assert.equal(describeNote(doc({ status: 'processing' })).label, 'Analysing');
assert.deepEqual(describeNote(doc({})), { label: 'Done', tone: 'ok', reason: null, canRetry: false, aiCourse: false });

// Failures and skips carry the server's sentence and can be retried; a missing reason still gets one.
const failed = describeNote(doc({ status: 'failed', error: 'The uploaded file couldn’t be found. Sync it again.' }));
assert.equal(failed.reason, 'The uploaded file couldn’t be found. Sync it again.');
assert.ok(failed.canRetry);
const bare = describeNote(doc({ status: 'failed' }));
assert.match(bare.reason!, /^[A-Z].*\.$/, 'a full sentence');
assert.ok(describeNote(doc({ status: 'skipped', error: 'This file is over 20 MB. Split it into smaller files.' })).canRetry);

// The AI's course choice is flagged for confirmation; folder and user choices are not.
assert.ok(describeNote(doc({ course_source: 'ai' })).aiCourse);
assert.ok(!describeNote(doc({ course_source: 'user' })).aiCourse);
const unfiled = describeNote(doc({ course_id: null, course_source: null, error: 'Couldn’t tell which course this file belongs to. Choose one to include it.' }));
assert.equal(unfiled.label, 'Needs a course');
assert.match(unfiled.reason!, /Choose one/);

// The cap message notes-ingest writes is recognised.
assert.ok(isCapError(`You’ve reached today’s limit of ${DAILY_CAP} note analyses. It resets tomorrow.`));
assert.ok(!isCapError('Something went wrong reading this file. Try syncing it again.'));
assert.ok(!isCapError(null));

// The cap frees up 24 hours after the oldest analysis in the window.
const now = Date.parse('2026-12-16T12:00:00');
const hoursAgo = (h: number) => new Date(now - h * 3_600_000).toISOString();
const starts = Array.from({ length: DAILY_CAP }, (_, i) => hoursAgo(20 - i * 0.5));
assert.equal(capFreesAt(starts.slice(1), now), null, 'under the cap');
assert.equal(capFreesAt(starts, now)?.getTime(), now + 4 * 3_600_000);
// Analyses older than a day don't count.
assert.equal(capFreesAt([...starts.slice(1), hoursAgo(30)], now), null);
// Over the cap (two devices at once): enough must expire to get back under.
assert.equal(capFreesAt([hoursAgo(22), ...starts], now)?.getTime(), now + 4 * 3_600_000);

assert.equal(
  capSentence(new Date(now + 4 * 3_600_000), now),
  `You’ve reached the limit of ${DAILY_CAP} note analyses a day. You can analyse more after 4:00 pm.`,
);
assert.match(capSentence(new Date(now + 13 * 3_600_000 + 5 * 60_000), now), /after 1:05 am tomorrow\.$/);

// Levels after a removal agree with the server's aggregation, and topics with nothing left go unrated.
const left: Reading[] = [
  { topic_id: 1, level: 'weak', reason: 'p. 2' },
  { topic_id: 1, level: 'strong', reason: 'pp. 4-9' },
  { topic_id: 2, level: 'okay', reason: 'p. 11' },
];
const levels = levelsFrom([1, 2, 3], left);
const server = bestByTopic(left.map((r) => ({ topicId: r.topic_id, level: r.level, reason: r.reason })));
for (const l of levels.filter((x) => x.understanding)) assert.equal(l.understanding, server.get(l.id)?.level);
assert.deepEqual(levels[2], { id: 3, understanding: null, understanding_reason: null });
assert.equal(levels[0].understanding_reason, 'pp. 4-9');

// Newest first.
assert.deepEqual(
  sortNotes([doc({ id: 1 }), doc({ id: 2, updated_at: '2026-12-16T10:00:00Z' }), doc({ id: 3 })]).map((d) => d.id),
  [2, 3, 1],
);

console.log('note-list checks: ok');
