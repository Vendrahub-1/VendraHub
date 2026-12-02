# VendraHub Completion Roadmap

> This plan applies to **VendraHub** (fashion and lifestyle ecommerce), not NEXORA. It is an implementation and verification plan, not a claim that every integration is already live.

## Repository and deployment decisions

- Repository: `Vendrahub-1/VendraHub`
- Production branch: `main` (protected by normal review and CI practices)
- Work branch for this roadmap: `chore/vendrahub-completion-roadmap`
- Application: preserve the existing Next.js 15 / React 19 codebase and its current app structure.
- Hosting: Cloudflare Workers using the repository's existing customer and admin deployment workflows.
- Backend: existing Supabase project; never expose service-role credentials to browser code.
- Commerce source: existing Shopify integration remains the authoritative connected catalogue unless a deliberate product-source decision is approved.
- Supplier: CJdropshipping integration is implemented and verified separately; do not replace Shopify or create duplicate catalogue records without an explicit source-of-truth rule.
- Domain work is deferred. Keep temporary Cloudflare Worker URLs until the customer and admin applications are verified.
- Do not introduce Vercel or GKE deployment.

## Architecture rule

Do not create a second monorepo or duplicate the existing customer/admin applications just to match a proposed file tree. First inspect and extend existing modules, routes, database migrations, workflows, and integration clients. Add a new package or app only when the current architecture cannot safely support the requirement.

## Workstreams and acceptance criteria

### 1. Customer storefront

- Complete responsive fashion and lifestyle shopping journeys: home, categories, search, product detail, variants, wishlist, cart, checkout, account, orders, and shipment tracking.
- Ensure product cards and details use live, correctly priced catalogue data; show stock/variant availability accurately.
- Keep customer navigation separate from admin navigation. Do not expose admin portal links in the customer experience.
- Acceptance: registration/login, browse/search, select variant, wishlist, cart, checkout initiation, order history, and tracking pass automated and manual end-to-end tests.

### 2. Admin application

- Complete secure admin login and MFA/2FA policy, role-based authorization, product create/edit/publish, inventory, orders, customers, supplier operations, payment status, refunds, reports, settings, and audit logs.
- Keep admin URL and session boundaries separate from the customer storefront.
- Require confirmation and audit logging for sensitive operations (publishing, refunds, supplier order submission, credential changes).
- Acceptance: an authorized admin can manage products and orders end-to-end; unauthorized customer/staff roles are denied server-side.

### 3. Supabase

- Verify environment configuration independently for customer and admin Workers.
- Review migrations, RLS policies, indexes, constraints, auth flows, storage policies, and service-role usage.
- Keep privileged keys server-only; use least privilege and explicit role checks.
- Acceptance: automated tests prove customer data isolation, admin permissions, order ownership, and secure server-side operations against a test project or safe test fixtures.

### 4. Shopify catalogue and order synchronization

- Verify Storefront and Admin API scopes, tokens, product variants, inventory, orders, and webhook signatures.
- Define idempotent synchronization and reconciliation rules; avoid duplicate orders or inventory drift.
- Acceptance: read catalogue and variants, perform authorized admin product updates, receive/verify webhooks, and reconcile test orders without exposing tokens.

### 5. CJdropshipping

- Verify API credentials and token refresh using a safe health/authentication check.
- Implement and test product search/details, variants, stock/price refresh, shipping quotes, order submission, cancellation where supported, and tracking.
- Persist supplier identifiers and mapping to VendraHub/Shopify products and order items.
- Require admin approval before any real supplier purchase or irreversible fulfilment action.
- Acceptance: sandbox/test-mode or non-purchasing API checks pass; live purchase remains disabled until explicit approval and a successful controlled test.

### 6. Payments and financial reconciliation

- Implement provider adapters only for providers and accounts confirmed eligible for VendraHub.
- Verify checkout creation, server-side payment verification, signed webhooks, idempotency, refunds, transaction records, currency conversion, and reconciliation.
- Never trust client-supplied payment status or amount.
- Acceptance: provider sandbox tests pass, duplicate webhook tests are safe, and financial reconciliation matches provider transactions. Live payments remain disabled until credentials and account configuration are verified.

### 7. Cloudflare deployment

- Preserve and verify existing customer and admin Worker workflows.
- Confirm build compatibility, bindings, secrets, routes, health checks, preview/production separation, and rollback procedure.
- Deploy only after CI, typecheck, production build, security checks, and relevant integration tests pass.
- Acceptance: both temporary Worker URLs return healthy responses and customer/admin critical paths work after deployment.

### 8. GitHub Actions and security

- Keep Cloudflare as the production deployment target; remove any actual GKE deployment workflow only if one is found and confirmed obsolete.
- Maintain CI, TypeScript/build checks, dependency audit, CodeQL/security scanning, and deployment smoke tests.
- Add mobile or Docker workflows only when those deliverables are approved and their source code exists.
- Acceptance: workflows run on the intended branches/events, secrets are scoped to deployment environments, and no workflow deploys to an unintended platform.

### 9. Optional mobile and container releases

These are separate delivery phases, not prerequisites for completing the web platform.

- Mobile: evaluate Expo/React Native only after customer web journeys and backend contracts are stable. Build Android APK/AAB and iOS IPA through secure release pipelines.
- Store publication: requires real Play Console and Apple Developer accounts, app identifiers, signing credentials, policy declarations, review, and approval.
- Docker: add Dockerfiles and Docker Hub publishing only if a container deployment/distribution use case is confirmed. Cloudflare Workers do not require Docker images.
- Never commit signing keys, service-account JSON, provider secrets, or production credentials.

## Execution order

1. Baseline audit: map existing routes, modules, migrations, secrets/bindings, workflows, open PRs, and deployed Worker health.
2. Reconcile open PRs and preserve in-flight work; do not merge or close them without review.
3. Close customer storefront gaps.
4. Close admin functionality and authorization gaps.
5. Verify Supabase and Shopify data flows.
6. Verify CJdropshipping in non-purchasing/test mode.
7. Complete payment sandbox and reconciliation.
8. Run end-to-end, security, and production smoke tests.
9. Deploy to Cloudflare temporary URLs and verify.
10. Consider mobile, Docker, and app-store release work as a separately approved phase.

## Change-control and safety rules

- Work on feature branches and use pull requests; do not commit broad scaffolding or placeholders to `main`.
- Preserve working production behavior and existing data.
- No destructive database migrations, domain changes, production purchases, live charges/refunds, or irreversible supplier actions without explicit approval.
- Do not claim a service is connected based only on the presence of source files or environment variable names. Verify authentication, permissions, endpoints, and a safe end-to-end operation.
- Record evidence for each acceptance criterion (workflow run, test result, health check, or provider verification).

## Current verified baseline (from the repository inspection)

- The repository already contains a Next.js 15 / React 19 application and existing customer/admin functionality.
- Supabase integration foundations and Shopify integration code already exist; completeness and live credentials still require verification.
- CJdropshipping integration code exists; live authentication and operational flows still require verification.
- Existing GitHub Actions include Next.js verification, CI, security scanning, and Cloudflare customer/admin deployment workflows.
- The inspected latest `main` workflow run reported successful TypeScript/Next.js production build and successful customer and admin Worker deployment.
- Several relevant pull requests are already open. Review and reconcile them before duplicating their work.

## Definition of done

VendraHub is complete only when customer and admin journeys work against the intended backend, supplier and payment flows are verified at the appropriate test/live level, security controls are demonstrated by tests, and both Cloudflare deployments pass production smoke checks. A directory tree, placeholder module, green build, or successful deployment alone is not sufficient.
