import { NextRequest, NextResponse } from 'next/server';
import { shopifyAdminGraphql } from '@/lib/shopify-admin';
import { requireAdminOwner } from '@/lib/admin/owner-auth';

export const dynamic = 'force-dynamic';
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
async function ownerSession() {
  return requireAdminOwner();
}
type ProductInput = {
 title?: string; description?: string; vendor?: string; productType?: string; tags?: string[];
 price?: string | number; sku?: string; imageUrl?: string;
 variants?: Array<{ id: string; price: string | number; sku?: string }>;
};
type ShopifyProduct = { id: string; title: string; status: string; variants: { nodes: Array<{ id: string }> } };
type ProductSnapshot = {
 product: {
  id: string; title: string; descriptionHtml: string; vendor: string; productType: string; tags: string[];
  variants: { nodes: Array<{ id: string; price: string; inventoryItem: { sku: string | null } }> };
 } | null;
};
const UPDATE_PRODUCT = `
 mutation VendraHubUpdateProduct($product: ProductUpdateInput!) {
  productUpdate(product: $product) {
   product { id title status variants(first: 1) { nodes { id } } }
   userErrors { field message }
  }
 }`;
const UPDATE_VARIANT = `
 mutation VendraHubUpdateVariant($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
  productVariantsBulkUpdate(productId: $productId, variants: $variants, allowPartialUpdates: false) {
   userErrors { field message }
  }
 }`;
const PRODUCT_SNAPSHOT = `
 query VendraHubProductSnapshot($id: ID!) {
  product(id: $id) {
   id title descriptionHtml vendor productType tags
   variants(first: 100) { nodes { id price inventoryItem { sku } } }
  }
 }`;
const ADD_MEDIA = `
 mutation VendraHubAddProductImage($product: ProductUpdateInput!, $media: [CreateMediaInput!]!) {
  productUpdate(product: $product, media: $media) {
   product { id }
   userErrors { field message }
  }
 }`;
const PUBLISH_QUERY = `query VendraHubPublications { publications(first: 20) { nodes { id name } } }`;
const ACTIVATE_MUTATION = `
 mutation VendraHubActivateProduct($product: ProductUpdateInput!) {
  productUpdate(product: $product) { product { id status } userErrors { field message } }
 }`;
const PUBLISH_MUTATION = `
 mutation VendraHubPublishProduct($id: ID!, $input: [PublicationInput!]!) {
  publishablePublish(id: $id, input: $input) { userErrors { field message } }
 }`;
const UNPUBLISH_MUTATION = `
 mutation VendraHubUnpublishProduct($id: ID!, $input: [PublicationInput!]!) {
  publishableUnpublish(id: $id, input: $input) { userErrors { field message } }
 }`;

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
 const auth = await ownerSession(); if ('response' in auth) return auth.response;
 const { id } = await params;
 if (!/^gid:\/\/shopify\/Product\/\d+$/.test(id)) return json({ error: 'Invalid Shopify product ID.' }, 400);
 let input: ProductInput;
 try { input = await request.json(); } catch { return json({ error: 'A valid JSON body is required.' }, 400); }
 const title = typeof input.title === 'string' ? input.title.trim() : '';
 const description = typeof input.description === 'string' ? input.description.trim() : '';
 const vendor = typeof input.vendor === 'string' ? input.vendor.trim() : '';
 const productType = typeof input.productType === 'string' ? input.productType.trim() : '';
 const price = Number(input.price);
 const sku = typeof input.sku === 'string' ? input.sku.trim() : '';
 const imageUrl = typeof input.imageUrl === 'string' ? input.imageUrl.trim() : '';
 if (title.length < 2 || title.length > 255 || description.length > 10000 || vendor.length > 255 || productType.length > 255) return json({ error: 'Check the product title, description, vendor and product type.' }, 400);
 if (!Array.isArray(input.variants) && (!Number.isFinite(price) || price < 0 || price > 1000000000 || sku.length > 100)) return json({ error: 'Enter a valid non-negative price and SKU.' }, 400);
 if (imageUrl) { try { if (new URL(imageUrl).protocol !== 'https:') throw new Error(); } catch { return json({ error: 'Product image must be a valid HTTPS URL.' }, 400); } }

 let before: ProductSnapshot['product'] = null;
 let productChanged = false;
 let variantsChanged = false;
 const restore = async () => {
  if (!before) return;
  if (productChanged) {
   const restored = await shopifyAdminGraphql<{ productUpdate: { userErrors: Array<{ message: string }> } }>(UPDATE_PRODUCT, {
    product: { id, title: before.title, descriptionHtml: before.descriptionHtml, vendor: before.vendor, productType: before.productType, tags: before.tags },
   });
   if (restored.productUpdate.userErrors.length) throw new Error('Product detail rollback failed.');
  }
  if (variantsChanged) {
   const restored = await shopifyAdminGraphql<{ productVariantsBulkUpdate: { userErrors: Array<{ message: string }> } }>(UPDATE_VARIANT, {
    productId: id,
    variants: before.variants.nodes.map(variant => ({ id: variant.id, price: variant.price, inventoryItem: { sku: variant.inventoryItem?.sku ?? null } })),
   });
   if (restored.productVariantsBulkUpdate.userErrors.length) throw new Error('Variant rollback failed.');
  }
 };

 try {
  const snapshot = await shopifyAdminGraphql<ProductSnapshot>(PRODUCT_SNAPSHOT, { id });
  before = snapshot.product;
  if (!before) return json({ error: 'Product was not found in Shopify.' }, 404);

  const requestedVariants = Array.isArray(input.variants) ? input.variants : [{
   id: '', price: input.price ?? '', sku,
  }];
  const validVariantIds = new Set(before.variants.nodes.map(variant => variant.id));
  const updates = requestedVariants.map(variant => {
   const variantPrice = Number(variant.price);
   if (!Number.isFinite(variantPrice) || variantPrice < 0 || variantPrice > 1000000000 || (variant.sku ?? '').trim().length > 100) {
    throw new Error('Every variant needs a valid non-negative price and a SKU of 100 characters or fewer.');
   }
   if (variant.id && !validVariantIds.has(variant.id)) throw new Error('A submitted variant does not belong to this product.');
   return { id: variant.id || before!.variants.nodes[0]?.id, price: variantPrice.toFixed(2), inventoryItem: { sku: (variant.sku ?? '').trim() || null } };
  }).filter((variant): variant is { id: string; price: string; inventoryItem: { sku: string | null } } => Boolean(variant.id));
  if (!updates.length) return json({ error: 'This product has no editable variant.' }, 409);

  const variantUpdate = await shopifyAdminGraphql<{ productVariantsBulkUpdate: { userErrors: Array<{ message: string }> } }>(UPDATE_VARIANT, { productId: id, variants: updates });
  if (variantUpdate.productVariantsBulkUpdate.userErrors.length) return json({ error: variantUpdate.productVariantsBulkUpdate.userErrors.map(item => item.message).join(' ') }, 422);
  variantsChanged = true;

  const updated = await shopifyAdminGraphql<{ productUpdate: { product: ShopifyProduct | null; userErrors: Array<{ message: string }> } }>(UPDATE_PRODUCT, {
   product: { id, title, descriptionHtml: description, vendor, productType, tags: Array.isArray(input.tags) ? input.tags.filter(item => typeof item === 'string').map(item => item.trim()).filter(Boolean).slice(0, 20) : [] },
  });
  if (updated.productUpdate.userErrors.length || !updated.productUpdate.product) {
   await restore();
   return json({ error: updated.productUpdate.userErrors.map(item => item.message).join(' ') || 'Product update failed; previous variant values were restored.' }, 422);
  }
  productChanged = true;

  if (imageUrl) {
   const media = await shopifyAdminGraphql<{ productUpdate: { userErrors: Array<{ message: string }> } }>(ADD_MEDIA, { product: { id }, media: [{ mediaContentType: 'IMAGE', originalSource: imageUrl, alt: title }] });
   if (media.productUpdate.userErrors.length) {
    await restore();
    return json({ error: media.productUpdate.userErrors.map(item => item.message).join(' ') || 'Image addition failed; product and variant changes were rolled back.' }, 422);
   }
  }
  await auth.supabase.from('audit_events').insert({ actor_id: auth.user.id, action: 'product.updated', resource_type: 'shopify_product', resource_id: id, outcome: 'success', details: { title, variantCount: updates.length, imageAdded: Boolean(imageUrl) } });
  return json({ product: updated.productUpdate.product, message: 'Product details and variant prices/SKUs saved.' });
 } catch (error) {
  if (before && (productChanged || variantsChanged)) {
   try { await restore(); } catch {
    return json({ error: 'The update encountered an error and Shopify could not fully restore the previous values. Inspect this product in Shopify before retrying.', partial: true }, 502);
   }
  }
  console.error('Shopify product update failed:', error instanceof Error ? error.message : String(error));
  return json({ error: error instanceof Error ? error.message : 'Product could not be updated. Verify Shopify Admin API write permissions.' }, 502);
 }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
 const auth = await ownerSession(); if ('response' in auth) return auth.response;
 const { id } = await params;
 if (!/^gid:\/\/shopify\/Product\/\d+$/.test(id)) return json({ error: 'Invalid Shopify product ID.' }, 400);
 let action: string;
 try { action = (await request.json()).action; } catch { return json({ error: 'A valid action is required.' }, 400); }
 if (action !== 'publish' && action !== 'unpublish') return json({ error: 'Unsupported product action.' }, 400);
 try {
  const publications = await shopifyAdminGraphql<{ publications: { nodes: Array<{ id: string; name: string }> } }>(PUBLISH_QUERY);
  const publication = publications.publications.nodes.find(item => /online store/i.test(item.name)) ?? publications.publications.nodes.find(item => /online/i.test(item.name));
  if (!publication) return json({ error: 'The Shopify Online Store sales channel publication was not found. Connect the Online Store channel first.' }, 409);
  if (action === 'publish') {
   const activated = await shopifyAdminGraphql<{ productUpdate: { userErrors: Array<{ message: string }> } }>(ACTIVATE_MUTATION, { product: { id, status: 'ACTIVE' } });
   if (activated.productUpdate.userErrors.length) return json({ error: activated.productUpdate.userErrors.map(item => item.message).join(' ') }, 422);
  }
  const mutation = action === 'publish' ? PUBLISH_MUTATION : UNPUBLISH_MUTATION;
  const key = action === 'publish' ? 'publishablePublish' : 'publishableUnpublish';
  const result = await shopifyAdminGraphql<Record<string, { userErrors: Array<{ message: string }> }>>(mutation, { id, input: [{ publicationId: publication.id }] });
  const errors = result[key]?.userErrors ?? [];
  if (errors.length) return json({ error: errors.map(item => item.message).join(' ') }, 422);
  await auth.supabase.from('audit_events').insert({ actor_id: auth.user.id, action: action === 'publish' ? 'product.published' : 'product.unpublished', resource_type: 'shopify_product', resource_id: id, outcome: 'success', details: { publication: publication.name } });
  return json({ success: true, message: action === 'publish' ? 'Product published to the Online Store channel.' : 'Product unpublished from the Online Store channel.' });
 } catch (error) {
  console.error('Shopify product publication failed:', error instanceof Error ? error.message : String(error));
  return json({ error: 'Shopify could not change the product publication. Verify product publish permissions.' }, 502);
 }
}
