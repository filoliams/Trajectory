# 04: Notes status and course correction

**What to build:** A list of the student's synced notes. Each note shows its state (uploading, analysing, done, failed, skipped) with a plain-English reason when it didn't work. A failed note can be retried. When Claude chose the course itself (no course code in the file name), the note shows the guessed course and the student can confirm or change it. Changing the course re-runs analysis against the new course's topics.

**Blocked by:** 03 (Pick notes and get AI topic levels)

**Status:** built, awaiting the owner: run migration `20261216000000_documents_realtime.sql` (live states), then check on a device. Ticket 03's iPad check still stands.

- [x] States update live while a note is processing
- [x] Failure and skip reasons are full sentences, never stack traces or error codes
- [x] Retry re-sends the same file without creating a duplicate document
- [x] AI-chosen courses are visibly marked and can be confirmed or changed; changing re-analyses and updates topic levels
- [x] Hitting the 25-per-day cap shows when the student can try again
- [x] Removing a note from the list removes its topic contributions so levels recompute

Notes on the build (2026-12-16):

- The list is "Your notes" under a course's topics (`components/notes-list.tsx`); its logic is `lib/note-list.ts` with `note-list.check.ts`, and its reads and writes are `lib/note-docs.ts`.
- Originals are deleted after reading (L1), so Retry and Change course ask the student to pick the file again. It's sent as the same note (same path), so no second document is made on the same device.
- Live states need `documents` in the realtime publication (the new migration). Until it runs, the list still refreshes after each upload, retry and change.
- Remove deletes the document (its `document_topics` go with it) and recomputes those topics' levels in the app with the same best-reading rule as `notes-ingest`. No function redeploy is needed.
