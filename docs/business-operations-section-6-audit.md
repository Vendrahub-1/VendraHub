# VendraHub Section 6 — Business Operations audit

Audit date: 2026-11-30
Base: main at bf688aea334a507b4b54729aa1915d6f86208d0f
Scope: staff access, suppliers, finance/reconciliation, notifications, settings, AI safeguards.

## Verified baseline

- Staff profiles, role assignments and role-permission tables exist. The admin section currently renders a read-only staff table; no staff invitation, role assignment or lifecycle management UI was found in the inspected section.
- Supplier connection rows exist for Syncee, DSers and CJ Dropshipping. The visible section is a connection/status view, not a complete supplier directory, contact register, contract/terms register, purchase-order ledger or supplier-balance ledger.
- Finance and Reports both read `sales_records` as generic tables. The inspected UI has no date-range filters, settlement import, payment/refund matching, fees/cost ledger, reconciliation status or export workflow. Do not present sales records as reconciled profit.
- Notifications reads `system_alerts`; the settings screen explicitly marks email notifications, low-stock alerts, weekly summaries and persisted dashboard preferences as not configured. No verified end-to-end delivery/retry/acknowledgement workflow was found.
- Settings screen is read-only. The database foundation includes `store_settings`, but the inspected page does not expose a validated, audited settings update flow.
- AI assistant route requires owner authentication and AAL2, validates message input, has no tools/live data access, and explicitly instructs the model not to claim or execute business actions. AI approval requests are stored separately from execution. Preserve this design.

## Security and correctness constraints

- Keep all owner-only and staff-permission checks server-side; UI hiding is not authorization.
- Do not grant broad access to staff or expose customer PII in reports, logs, exports or notifications.
- Financial totals must be sourced from verified Shopify/payment/settlement records and carry currency and source timestamps. Never infer profit from gross sales.
- Reconciliation must preserve unmatched/partially matched states and must not mutate payment-provider records.
- Supplier balances and purchase orders must be auditable; no supplier payment or purchase submission in this phase.
- Notification delivery must remain disabled until verified sender credentials, recipients, consent/preferences, retry handling and audit coverage are configured.
- AI may summarize/recommend/draft only. Refunds, payouts, inventory writes, supplier orders, role grants and settings changes require a separate authorized approval and a separately implemented execution endpoint.

## Implementation plan

1. Staff & access: permission matrix, owner-only invite/role/status actions, least-privilege server authorization, audit events, and safeguards preventing removal/demotion of the final active owner.
2. Suppliers: supplier master records, contact details, status, supplied SKU mappings, terms/currency, purchase-order draft records and immutable balance ledger. Keep external ordering/payment disabled.
3. Finance: date/currency filters, source-labelled Shopify order/refund data, fee/cost inputs with provenance, CSV export, and reconciliation workspace with explicit matched/unmatched/exception states. Do not calculate net profit until required costs are present.
4. Notifications: preference schema and in-app acknowledgement first; email/SMS delivery only after provider and recipient configuration is verified. No fabricated delivery status.
5. Settings: schema-validated settings read/update endpoints, owner-only access, allowlisted keys, audit log, optimistic concurrency and safe defaults.
6. AI safeguards: retain no-tools boundary; add explicit permission-aware context only from approved server-side sources, redact secrets/PII, cap usage, and convert consequential suggestions into approval requests only.

## Deployment gate

No production code or database migration is deployed by this audit document. Production deployment must follow implementation on this feature branch, successful TypeScript/production build and security tests, reviewed migration SQL, merged main commit, and successful Cloudflare customer/admin deployment jobs. Then verify Worker health and authenticated owner flows separately; a successful build alone is not an end-to-end acceptance test.
