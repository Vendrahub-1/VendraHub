import { NextRequest } from 'next/server';
import { shopifyAdminGraphql } from '@/lib/shopify-admin';
import { syncShopifyProductToSupabase } from '@/lib/shopify-sync';
import { jsonResponse as json, requireAdminOwner as requireOwner } from '@/lib/admin/owner-auth';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type Approval = {
  id: string; action_type: string; resource_type: string | null; resource_id: string | null;
  status: string; requested_by: string; reviewed_by: string | null;
  proposed_payload: Record<string, unknown>; execution_idempotency_key: string; executed_at: string | null;
};
type VariantCheck = {
  productVariant: null | {
    id: string; title: string; sku: string | null; product: { id: string };
    inventoryItem: { id: string; tracked: boolean; inventoryLevels: { nodes: Array<{ location: { id: string; name: string }; quantities: Array<{ name: string; quantity: number }> }> } };
  };
};
type ScopeCheck = { currentAppInstallation: { accessScopes: Array<{ handle: string }> } };
type ProductMirror = {
  shop: { currencyCode: string };
  product: {
    id: string; title: string; handle: string; descriptionHtml: string | null;
    vendor: string | null; productType: string | null; status: string; tags: string[];
    media: { nodes: Array<{ id: string; mediaContentType: string; status: string; preview: { image: { url: string; altText: string | null } | null } | null }> };
    variants: { nodes: Array<{ id: string; title: string; price: string; sku: string | null; inventoryQuantity: number | null; availableForSale: boolean; selectedOptions: Array<{ name: string; value: string }> }> };
  } | null;
};
type VariantMirrorCheck = { shopify_variant_gid: string; inventory_quantity: number | null };
type AdjustmentResult = { inventoryAdjustQuantities: { inventoryAdjustmentGroup: { id: string; createdAt: string; reason: string; changes: Array<{ name: string; delta: number; quantityAfterChange: number }> } | null; userErrors: Array<{ field: string[] | null; message: string }> } };

const SCOPE_QUERY = 'query VendraHubInventoryExecutionScopes { currentAppInstallation { accessScopes { handle } } }';
const PRODUCT_MIRROR_QUERY = `query VendraHubInventoryProductMirror($id: ID!) {
  shop { currencyCode }
  product(id: $id) {
    id title handle descriptionHtml vendor productType status tags
    media(first: 100) { nodes { id mediaContentType status preview { image { url altText } } } }
    variants(first: 250) { nodes { id title price sku inventoryQuantity availableForSale selectedOptions { name value } } }
  }
}`;
const VARIANT_QUERY = `query VendraHubApprovedInventoryCheck($id: ID!) {
  productVariant(id: $id) { id title sku product { id } inventoryItem { id tracked inventoryLevels(first: 50) { nodes { location { id name } quantities(names: ["available"]) { name quantity } } } } }
}`;

export async function POST(request: NextRequest) {
  const auth = await requireOwner();
  if ('response' in auth) return auth.response;
  let body: unknown;
  try { body = await request.json(); } catch { return json({ error: 'Valid JSON is required.' }, 400); }
  const id = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>).approvalId : null;
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) return json({ error: 'A valid approved request ID is required.' }, 400);

  const { data: approval, error: approvalError } = await auth.supabase.from('ai_approval_requests')
    .select('id,action_type,resource_type,resource_id,status,requested_by,reviewed_by,proposed_payload,execution_idempotency_key,executed_at')
    .eq('id', id).maybeSingle();
  if (approvalError || !approval) return json({ error: 'Approval request not found.' }, 404);
  const record = approval as Approval;
  if (record.action_type !== 'inventory_adjustment' || record.resource_type !== 'shopify_inventory_level') return json({ error: 'This executor only handles approved inventory adjustments.' }, 400);
  if (record.status !== 'approved' || record.reviewed_by !== auth.user.id) return json({ error: 'A current approval by the authenticated owner is required.' }, 403);
  if (record.executed_at) return json({ error: 'This approved adjustment has already been executed.', executedAt: record.executed_at }, 409);

  const p = record.proposed_payload;
  const variantId = typeof p.variantId === 'string' ? p.variantId : '';
  const locationId = typeof p.locationId === 'string' ? p.locationId : '';
  const delta = p.delta;
  const expectedAvailable = p.expectedAvailable;
  const reason = typeof p.reason === 'string' ? p.reason.trim() : '';
  if (!/^gid:\/\/shopify\/ProductVariant\/\d+$/.test(variantId) ||
      !/^gid:\/\/shopify\/Location\/\d+$/.test(locationId) ||
      record.resource_id !== variantId ||
      typeof delta !== 'number' || !Number.isInteger(delta) || delta === 0 ||
      typeof expectedAvailable !== 'number' || !Number.isInteger(expectedAvailable) || expectedAvailable < 0 ||
      reason.length < 5 || reason.length > 500) return json({ error: 'The approved stock payload is invalid. Create a new approval request.' }, 409);

  try {
    const scopes = await shopifyAdminGraphql<ScopeCheck>(SCOPE_QUERY);
    const granted = new Set(scopes.currentAppInstallation.accessScopes.map(scope => scope.handle));
    if (!granted.has('read_inventory') || !granted.has('write_inventory')) return json({ error: 'Shopify app needs read_inventory and write_inventory scopes. Add both scopes and reauthorize the app before executing stock adjustments.' }, 503);

    const checked = await shopifyAdminGraphql<VariantCheck>(VARIANT_QUERY, { id: variantId });
    const variant = checked.productVariant;
    if (!variant || !variant.inventoryItem.tracked) return json({ error: 'Shopify variant is missing or inventory tracking is disabled.' }, 409);
    const level = variant.inventoryItem.inventoryLevels.nodes.find(item => item.location.id === locationId);
    const currentAvailable = level?.quantities.find(item => item.name === 'available')?.quantity;
    if (!level || typeof currentAvailable !== 'number') return json({ error: 'The approved Shopify inventory location is no longer available.' }, 409);
    if (currentAvailable !== expectedAvailable) return json({ error: 'Stock changed after approval. No adjustment was made; refresh stock and submit a new approval.', expectedAvailable, currentAvailable }, 409);
    if (currentAvailable + delta < 0) return json({ error: 'The approved adjustment would make stock negative.' }, 409);

    const key = record.execution_idempotency_key;
    const mutation = `mutation VendraHubApprovedInventoryAdjustment($input: InventoryAdjustQuantitiesInput!) {
      inventoryAdjustQuantities(input: $input) @idempotent(key: "${key}") {
        inventoryAdjustmentGroup { id createdAt reason changes { name delta quantityAfterChange } }
        userErrors { field message }
      }
    }`;
    const result = await shopifyAdminGraphql<AdjustmentResult>(mutation, { input: {
      name: 'available', reason: 'correction',
      referenceDocumentUri: 'https://vendrahub.com/admin/approvals/' + record.id,
      changes: [{ inventoryItemId: variant.inventoryItem.id, locationId, delta, changeFromQuantity: expectedAvailable }],
    } });
    const operation = result.inventoryAdjustQuantities;
    if (operation.userErrors.length || !operation.inventoryAdjustmentGroup) {
      return json({ error: 'Shopify rejected the inventory adjustment.', details: operation.userErrors.map(item => item.message) }, 502);
    }

    const group = operation.inventoryAdjustmentGroup;
    const executedAt = group.createdAt || new Date().toISOString();
    const quantityAfterChange = group.changes[0]?.quantityAfterChange ?? null;

    // Shopify is authoritative. Re-read the product after the stock mutation, then
    // upsert the product + all variants into Supabase before reporting full success.
    let mirroredQuantity: number | null = null;
    try {
      const fresh = await shopifyAdminGraphql<ProductMirror>(PRODUCT_MIRROR_QUERY, {
        id: variant.product.id,
      });
      if (!fresh.product) throw new Error('Shopify product was not returned after inventory adjustment.');
      const freshVariant = fresh.product.variants.nodes.find(item => item.id === variantId);
      if (!freshVariant || typeof freshVariant.inventoryQuantity !== 'number') {
        throw new Error('Shopify did not return the updated variant inventory quantity.');
      }
      if (quantityAfterChange !== null && freshVariant.inventoryQuantity !== quantityAfterChange) {
        throw new Error('Shopify inventory read-back did not match the adjustment result.');
      }
      await syncShopifyProductToSupabase(auth.supabase, fresh.product, fresh.shop.currencyCode);
      const { data: mirrored, error: mirrorReadError } = await auth.supabase
        .from('product_variants')
        .select('shopify_variant_gid,inventory_quantity')
        .eq('shopify_variant_gid', variantId)
        .maybeSingle();
      if (mirrorReadError) throw new Error('Supabase inventory read-back failed: ' + mirrorReadError.message);
      if (!mirrored || mirrored.inventory_quantity !== freshVariant.inventoryQuantity) {
        throw new Error('Supabase inventory mirror does not match Shopify after synchronisation.');
      }
      mirroredQuantity = mirrored.inventory_quantity;
    } catch (mirrorError) {
      const detail = mirrorError instanceof Error ? mirrorError.message : String(mirrorError);
      console.error('Inventory mirror sync failed after Shopify adjustment:', detail);
      await auth.supabase.from('ai_approval_requests').update({
        executed_at: executedAt, execution_reference: group.id,
        execution_result: { quantityAfterChange, delta, locationId, variantId, supabaseMirrorPending: true, mirrorError: detail.slice(0, 300) },
        updated_at: new Date().toISOString(),
      }).eq('id', record.id).is('executed_at', null);
      return json({
        error: 'Shopify stock was changed, but Supabase inventory could not be verified. The adjustment is recorded and must be reconciled; do not execute it again.',
        partial: true, supabaseMirrorPending: true, shopifyAdjustmentId: group.id,
        shopifyQuantity: quantityAfterChange,
      }, 503);
    }
    const { error: saveError } = await auth.supabase.from('ai_approval_requests').update({
      executed_at: executedAt, execution_reference: group.id,
      execution_result: { quantityAfterChange, delta, locationId, variantId, supabaseMirrored: true, mirroredQuantity },
      updated_at: new Date().toISOString(),
    }).eq('id', record.id).is('executed_at', null);
    if (saveError) {
      console.error('Inventory execution result persistence failed:', saveError.message);
      return json({ error: 'Shopify accepted the adjustment, but VendraHub could not save the execution receipt. Do not create another request; contact support and reconcile using the Shopify adjustment reference.', shopifyAdjustmentId: group.id }, 503);
    }

    const audit = await auth.supabase.from('audit_events').insert({
      actor_id: auth.user.id, action: 'inventory.adjustment.executed', resource_type: 'shopify_inventory_adjustment',
      resource_id: group.id, outcome: 'success',
      details: { approval_id: record.id, variant_id: variantId, location_id: locationId, delta, previous_available: expectedAvailable, quantity_after: quantityAfterChange, supabase_mirrored: true, mirrored_quantity: mirroredQuantity },
    });
    if (audit.error) {
      console.error('Inventory execution audit failed:', audit.error.message);
      return json({ message: 'Shopify stock was updated and the execution receipt was saved, but the audit event could not be written. Reconcile this action before further changes.', auditPending: true, shopifyAdjustmentId: group.id }, 202);
    }
    return json({ message: 'Approved inventory adjustment executed; Shopify and Supabase inventory were read-back verified.', shopifyAdjustmentId: group.id, quantityAfterChange, mirroredQuantity, source: 'shopify_supabase_verified' });
  } catch (error) {
    console.error('Approved inventory execution failed:', error instanceof Error ? error.message : String(error));
    return json({ error: 'Shopify could not safely complete the approved adjustment. The same approval uses a stable idempotency key; refresh the approval status before retrying.' }, 502);
  }
}
