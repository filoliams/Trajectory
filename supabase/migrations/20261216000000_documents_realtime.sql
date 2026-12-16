-- Live note states (ticket 04): send documents changes to the student's signed-in app, so each note's
-- state (uploading, analysing, done, failed, skipped) updates while it's processed. Row-level security
-- still decides who receives each row. Run by hand in the Supabase SQL editor; safe to run twice.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'documents'
  ) then
    alter publication supabase_realtime add table public.documents;
  end if;
end;
$$;
