do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'cadence_snapshots'
  ) then
    execute 'alter publication supabase_realtime add table public.cadence_snapshots';
  end if;
end
$$;
