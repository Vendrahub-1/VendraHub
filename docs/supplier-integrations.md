# VendraHub supplier integrations

The VendraHub Admin Dashboard exposes the supplier integrations at **Admin → Suppliers**.

## Shopify store guard

The supplier dashboard checks the Shopify Admin API identity before it runs supplier connection checks. The expected store is `vendrahub-jwhcmopf.myshopify.com`. If the API reports a different store, supplier checks remain disabled.

## Supplier apps

- [Syncee Premium AI Dropshipping](https://apps.shopify.com/syncee-1) — marketplace sourcing for retailers.
- [CJ Dropshipping](https://apps.shopify.com/cucheng) — sourcing, inventory and fulfilment.
- [DSers](https://apps.shopify.com/dsers) — AliExpress supplier and order workflow.
- [Printful](https://apps.shopify.com/printful) — print-on-demand products and fulfilment.

Use the **Open app** link for an installed app, **Install / view listing** to install or review it, and **Manage installed Shopify apps** to see the store's installed-app list.

## Connection verification

- CJ Dropshipping and Printful have server-side API checks. A successful check saves the connection status and timestamp to `supplier_connections`.
- Syncee and DSers show the saved VendraHub connection record. Their third-party Shopify installation state must be confirmed in Shopify and inside the supplier app; the dashboard does not falsely infer that an app is connected just because its listing is open.
- Supplier credentials stay in Cloudflare Worker secrets. Never put supplier API tokens in browser code or commit them to Git.

## Product and order safety

Product import, publishing, supplier purchases, order forwarding and fulfilment remain disabled until a product has been reviewed and the relevant workflow is separately enabled. Review product content, photos, variants, price, stock, supplier terms, return policy and shipping costs before import or publication.

## Nigeria shipping

Shipping is supplier- and product-specific. Syncee suppliers define their own shipping destinations, costs and delivery times. CJ and DSers require a live quote or product-level shipping option. Printful ships internationally, but the destination and rate should still be checked for the specific product and fulfilment location. Do not label a product Nigeria-ready until the supplier's shipping details are confirmed.
