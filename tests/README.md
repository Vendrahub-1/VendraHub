# VendraHub automated tests

## Local commands

- `npm test` — unit tests (Vitest).
- `npm run test:coverage` — unit tests with coverage output.
- `npm run test:integration` — read-only Supabase integration test; skipped unless `SUPABASE_TEST_URL` and `SUPABASE_TEST_ANON_KEY` point to a dedicated non-production test project.
- `npm run test:e2e` — Playwright storefront smoke test.

Never point integration tests at production. The Supabase test fixture should contain a minimal `store_settings` row and use a publishable/anon key subject to RLS. No service-role key is required or accepted by these tests.

## Payment/order coverage status

The checkout route tests exercise the existing disabled-by-default Shopify checkout API. Paystack signature tests cover SHA-512 HMAC verification as a pure helper, and order lifecycle tests cover a pure transition guard. These helpers are not yet wired into a Paystack payment route or persisted order-processing service. The Paystack sandbox E2E test is intentionally skipped until those real endpoints exist; it must not be reported as a passing payment test.

## Required next implementation

Implement server-side Paystack initialization, callback/webhook verification, idempotent payment-to-order reconciliation, and refund handling. Wire `verifyPaystackSignature` into the webhook route using the unmodified raw request body, and enforce `canTransitionOrderStatus` in an authorized server-side order service before claiming payment/order E2E readiness.
