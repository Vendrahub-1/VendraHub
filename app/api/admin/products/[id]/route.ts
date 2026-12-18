import { NextRequest, NextResponse } from 'next/server';
import { shopifyAdminGraphql } from '@/lib/shopify-admin-supabase';
import { requireAdminOwner } from '@/lib/admin/owner-auth';
import { syncShopifyProductToSupabase } from '@/lib/shopify-sync';

export const dynamic = 'force-dynamic';
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
const PRODUCT_MIRROR_QUERY = `
 query VendraHubProductMirror($id: ID!) {
  shop { currencyCode }
  product(id: $id) {
   id title handle descriptionHtml vendor productType status publishedAt tags
   featuredMedia { ... on MediaImage { image { url altText } } }
   media(first: 100) { nodes { id mediaContentType status preview { image { url altText } } } }
   resourcePublicationsV2(first: 20) { nodes { isPublished publication { catalog { title } } } }
   options { id name position optionValues { id name } }
   variants(first: 250) { nodes { id title price sku inventoryQuantity availableForSale selectedOptions { name value } } }
  }
 }`;
async function mirrorProduct(supabase: Parameters<typeof syncShopifyProductToSupabase>[0], id: string) {
 const data = await shopifyAdminGraphql<{ shop: { currencyCode: string }; product: Parameters<typeof syncShopifyProductToSupabase>[1] | null }>(PRODUCT_MIRROR_QUERY, { id });
 if (!data.product) throw new Error('Shopify product was not available for Supabase synchronisation.');
 return await syncShopifyProductToSupabase(supabase, data.product, data.shop.currencyCode);
}
async function ownerSession() {
  return requireAdminOwner();
}
type ProductInput = {
 title?: string; description?: string; vendor?: string; productType?: string; tags?: string[];
 price?: string | number; sku?: string; imageUrl?: string; markupPercent?: number;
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
const PUBLISH_QUERY = `query VendraHubPublications { publications(first: 20) { nodes { id catalog { title } } } }`;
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

  productChanged = true;
  const updated = await shopifyAdminGraphql<{ productUpdate: { product: ShopifyProduct | null; userErrors: Array<{ message: string }> } }>(UPDATE_PRODUCT, {
   product: { id, title, descriptionHtml: description, vendor, productType, tags: Array.isArray(input.tags) ? input.tags.filter(item => typeof item === 'string').map(item => item.trim()).filter(Boolean).slice(0, 20) : [] },
  });
  if (updated.productUpdate.userErrors.length || !updated.productUpdate.product) {
   await restore();
   return json({ error: updated.productUpdate.userErrors.map(item => item.message).join(' ') || 'Product update failed; previous variant values were restored.' }, 422);
  }

  if (imageUrl) {
   const media = await shopifyAdminGraphql<{ productUpdate: { userErrors: Array<{ message: string }> } }>(ADD_MEDIA, { product: { id }, media: [{ mediaContentType: 'IMAGE', originalSource: imageUrl, alt: title }] });
   if (media.productUpdate.userErrors.length) {
    await restore();
    return json({ error: media.productUpdate.userErrors.map(item => item.message).join(' ') || 'Image addition failed; product and variant changes were rolled back.' }, 422);
   }
  }
  const mirroredProduct = await mirrorProduct(auth.supabase, id);
  if (markupPercent !== undefined) {
   const { error: markupError } = await auth.supabase.from('products').update({ markup_percent: markupPercent }).eq('shopify_product_gid', id);
   if (markupError) throw new Error('Product details were saved, but the VendraHub markup could not be saved. Refresh and retry the markup change.');
  }
  await auth.supabase.from('audit_events').insert({ actor_id: auth.user.id, action: 'product.updated', resource_type: 'shopify_product', resource_id: id, outcome: 'success', details: { title, variantCount: updates.length, imageAdded: Boolean(imageUrl) } });
  return json({ product: mirroredProduct, message: 'Product details and variant prices/SKUs saved.', source: 'supabase_mirror' });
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
 let body: Record<string, unknown>;
 try { body = await request.json(); } catch { return json({ error: 'A valid JSON body is required.' }, 400); }
 const action = typeof body.action === 'string' ? body.action : '';
 if (action === 'create-option') {
  const optionName = typeof body.optionName === 'string' ? body.optionName.trim() : '';
  const values = Array.isArray(body.values) ? [...new Set(body.values.filter((value): value is string => typeof value === 'string').map(value => value.trim()).filter(Boolean))] : [];
  if (optionName.length < 1 || optionName.length > 100 || values.length < 2 || values.length > 100 || values.some(value => value.length > 100)) return json({ error: 'Provide an option name and at least two unique values (maximum 100).' }, 400);
  try {
   const productState = await shopifyAdminGraphql<{ product: { options: Array<{ id: string; name: string; position: number }> } | null }>(`query VendraHubProductOptions($id: ID!) { product(id: $id) { options { id name position } } }`, { id });
   if (!productState.product) return json({ error: 'Product was not found.' }, 404);
   const existing = productState.product.options.find(option => option.name.toLowerCase() === optionName.toLowerCase());
   if (existing) return json({ error: 'An option with that name already exists. Add values to the existing option in Shopify first.' }, 409);
   const position = productState.product.options.filter(option => option.name.toLowerCase() !== 'title').length + 1;
   const created = await shopifyAdminGraphql<{ productOptionsCreate: { product: { id: string } | null; userErrors: Array<{ message: string }> } }>(`
    mutation VendraHubCreateProductOption($productId: ID!, $options: [OptionCreateInput!]!, $variantStrategy: ProductOptionCreateVariantStrategy) {
     productOptionsCreate(productId: $productId, options: $options, variantStrategy: $variantStrategy) { product { id } userErrors { field message } }
    }`, { productId: id, options: [{ name: optionName, position, values: values.map(name => ({ name })) }], variantStrategy: 'CREATE' });
   if (created.productOptionsCreate.userErrors.length) return json({ error: created.productOptionsCreate.userErrors.map(item => item.message).join(' ') }, 422);
   await mirrorProduct(auth.supabase, id);
   await auth.supabase.from('audit_events').insert({ actor_id: auth.user.id, action: 'product.option_created', resource_type: 'shopify_product', resource_id: id, outcome: 'success', details: { optionName, valueCount: values.length } });
   return json({ success: true, message: `Option "${optionName}" created with ${values.length} values. Shopify generated the initial variants.` });
  } catch (error) {
   console.error('Shopify product option creation failed:', error instanceof Error ? error.message : String(error));
   return json({ error: 'Could not create the product option. Verify Shopify variant-write permissions.' }, 502);
  }
 }
 if (action === 'add-variant') {
  const priceValue = Number(body.price);
  const skuValue = typeof body.sku === 'string' ? body.sku.trim() : '';
  const optionValues = Array.isArray(body.optionValues) ? body.optionValues : [];
  if (!Number.isFinite(priceValue) || priceValue < 0 || priceValue > 1000000000 || skuValue.length > 100) return json({ error: 'Enter a valid variant price and SKU.' }, 400);
  try {
   const productState = await shopifyAdminGraphql<{ product: { options: Array<{ id: string; name: string }> } | null }>(`query VendraHubProductOptions($id: ID!) { product(id: $id) { options { id name } } }`, { id });
   if (!productState.product) return json({ error: 'Product was not found.' }, 404);
   const allowed = new Map(productState.product.options.filter(option => option.name.toLowerCase() !== 'title').map(option => [option.id, option.name]));
   const normalized = optionValues.filter((item): item is { optionId: string; value: string } => Boolean(item && typeof item === 'object' && typeof (item as { optionId?: unknown }).optionId === 'string' && typeof (item as { value?: unknown }).value === 'string')).map(item => ({ optionId: item.optionId, name: item.value.trim() }));
   if (!allowed.size || normalized.length !== allowed.size || normalized.some(item => !allowed.has(item.optionId) || !item.name || item.name.length > 100)) return json({ error: 'Select one valid value for every product option before adding a variant.' }, 400);
   const created = await shopifyAdminGraphql<{ productVariantsBulkCreate: { productVariants: Array<{ id: string; title: string }>; userErrors: Array<{ message: string }> } }>(`
    mutation VendraHubAddVariant($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
     productVariantsBulkCreate(productId: $productId, variants: $variants) { productVariants { id title } userErrors { field message } }
    }`, { productId: id, variants: [{ price: priceValue.toFixed(2), inventoryItem: { sku: skuValue || null, tracked: true }, optionValues: normalized }] });
   if (created.productVariantsBulkCreate.userErrors.length) return json({ error: created.productVariantsBulkCreate.userErrors.map(item => item.message).join(' ') }, 422);
   await mirrorProduct(auth.supabase, id);
   await auth.supabase.from('audit_events').insert({ actor_id: auth.user.id, action: 'product.variant_created', resource_type: 'shopify_product', resource_id: id, outcome: 'success', details: { sku: skuValue, variantCount: created.productVariantsBulkCreate.productVariants.length } });
   return json({ success: true, variants: created.productVariantsBulkCreate.productVariants, message: 'Product variant created.' }, 201);
  } catch (error) {
   console.error('Shopify product variant creation failed:', error instanceof Error ? error.message : String(error));
   return json({ error: 'Could not create the variant. Verify Shopify variant-write permissions and option values.' }, 502);
  }
 }
 if (action !== 'publish' && action !== 'unpublish') return json({ error: 'Unsupported product action.' }, 400);
 if (action === 'unpublish') {
  const hidden = await auth.supabase.from('products')
   .update({ storefront_published: false, updated_at: new Date().toISOString() })
   .eq('shopify_product_gid', id)
   .select('id')
   .maybeSingle();
  if (hidden.error || !hidden.data) return json({ error: 'Could not safely hide this product in Supabase. Shopify publication was not changed.' }, 503);
 }
 try {
  const publications = await shopifyAdminGraphql<{ publications: { nodes: Array<{ id: string; catalog: { title: string } | null }> } }>(PUBLISH_QUERY);
  const publication = publications.publications.nodes.find(item => /online store/i.test(item.catalog?.title ?? '')) ?? publications.publications.nodes.find(item => /online/i.test(item.catalog?.title ?? ''));
  if (!publication) return json({ error: 'The Shopify Online Store sales channel publication was not found. Connect the Online Store channel first.' }, 409);
  let previousStatus: string | null = null;
  if (action === 'publish') {
   const current = await shopifyAdminGraphql<{ product: { status: string } | null }>(`query VendraHubProductStatus($id: ID!) { product(id: $id) { status } }`, { id });
   if (!current.product) return json({ error: 'Product was not found.' }, 404);
   previousStatus = current.product.status;
   const activated = await shopifyAdminGraphql<{ productUpdate: { userErrors: Array<{ message: string }> } }>(ACTIVATE_MUTATION, { product: { id, status: 'ACTIVE' } });
   if (activated.productUpdate.userErrors.length) return json({ error: activated.productUpdate.userErrors.map(item => item.message).join(' ') }, 422);
  }
  const mutation = action === 'publish' ? PUBLISH_MUTATION : UNPUBLISH_MUTATION;
  const key = action === 'publish' ? 'publishablePublish' : 'publishableUnpublish';
  const result = await shopifyAdminGraphql<Record<string, { userErrors: Array<{ message: string }> }>>(mutation, { id, input: [{ publicationId: publication.id }] });
  const errors = result[key]?.userErrors ?? [];
  if (errors.length) {
   if (action === 'publish' && previousStatus && previousStatus !== 'ACTIVE') {
    const restored = await shopifyAdminGraphql<{ productUpdate: { userErrors: Array<{ message: string }> } }>(ACTIVATE_MUTATION, { product: { id, status: previousStatus } });
    if (restored.productUpdate.userErrors.length) return json({ error: 'Publishing failed and the previous product status could not be restored. Inspect the product in Shopify.', partial: true }, 502);
   }
   return json({ error: errors.map(item => item.message).join(' ') }, 422);
  }
  await mirrorProduct(auth.supabase, id);
  const visibility = await auth.supabase.from('products')
   .update({ storefront_published: action === 'publish', updated_at: new Date().toISOString() })
   .eq('shopify_product_gid', id)
   .select('id')
   .maybeSingle();
  if (visibility.error || !visibility.data) {
   if (action === 'publish') {
    try {
     await shopifyAdminGraphql(UNPUBLISH_MUTATION, { id, input: [{ publicationId: publication.id }] });
    } catch (rollbackError) {
     console.error('Shopify unpublish rollback failed after Supabase visibility write failed:', rollbackError instanceof Error ? rollbackError.message : String(rollbackError));
    }
   }
   return json({ error: 'Shopify publication changed, but Supabase storefront approval could not be saved. The product remains hidden in VendraHub until the approval state is repaired.', partial: true }, 502);
  }
  const audit = await auth.supabase.from('audit_events').insert({ actor_id: auth.user.id, action: action === 'publish' ? 'product.published' : 'product.unpublished', resource_type: 'shopify_product', resource_id: id, outcome: 'success', details: { publication: publication.catalog?.title ?? 'Online Store', storefrontPublished: action === 'publish' } });
  if (audit.error) console.error('Product publication audit event failed:', audit.error.message);
  return json({ success: true, storefrontPublished: action === 'publish', source: 'supabase', message: action === 'publish' ? 'Product approved and published to the VendraHub storefront.' : 'Product removed from the VendraHub storefront.' });
 } catch (error) {
  console.error('Shopify product publication failed:', error instanceof Error ? error.message : String(error));
  return json({ error: 'Shopify could not change the product publication. Verify product publish permissions.' }, 502);
 }
}
