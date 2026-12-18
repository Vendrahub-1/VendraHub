alter table public.shopify_webhook_events
  add column if not exists raw_payload jsonb,
  add column if not exists attempt_count integer not null default 0,
  add column if not exists last_attempt_at timestamptz,
  add column if not exists next_retry_at timestamptz,
  add column if not exists last_error_at timestamptz,
  add column if not exists error_code text;

create index if not exists shopify_webhook_events_retry_idx
  on public.shopify_webhook_events (status, next_retry_at, received_at)
  where status in ('failed', 'processing');

create index if not exists shopify_webhook_events_stale_processing_idx
  on public.shopify_webhook_events (last_attempt_at)
  where status = 'processing';

comment on column public.shopify_webhook_events.raw_payload is
  'Verified Shopify webhook JSON payload retained for controlled replay; contains merchant data and is service-role only.';
comment on column public.shopify_webhook_events.attempt_count is
  'Number of processing attempts, including the initial webhook delivery.';
