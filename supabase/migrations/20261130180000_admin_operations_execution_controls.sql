-- Additive execution metadata for one-time, audited inventory approval execution.
alter table public.ai_approval_requests
  add column if not exists execution_idempotency_key uuid not null default gen_random_uuid(),
  add column if not exists executed_at timestamptz,
  add column if not exists execution_reference text,
  add column if not exists execution_result jsonb not null default '{}'::jsonb;

create unique index if not exists ai_approval_execution_idempotency_key_uidx
  on public.ai_approval_requests (execution_idempotency_key);

alter table public.ai_approval_requests
  add constraint ai_approval_execution_reference_length
  check (execution_reference is null or char_length(execution_reference) <= 255);
