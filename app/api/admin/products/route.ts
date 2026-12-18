import { NextRequest, NextResponse } from 'next/server';
import { shopifyAdminGraphql } from '@/lib/shopify-admin';
import { requireAdminOwner } from '@/lib/admin/owner-auth';
import { createClient } from '@/lib/supabase/server';
import { syncShopifyProductToSupabase } from '@/lib/shopify-sync';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });

async function ownerSession() {
  return requireAdminOwner();
}

type ProductNode = {
  id: string; title: string; handle: string; descriptionHtml: string; vendor: string; productType: string;
  status: string; publishedAt: string | null; tags: string[];
  featuredMedia: { image: { url: string; altText: string | null } | null } | null;
  media: { nodes: Array<{ id: string; mediaContentType: string; status: string; preview: { image: { url: string; altText: string | null } | null } | null }> };
  resourcePublicationsV2: { nodes: Array<{ isPublished: boolean; publication: { catalog: { title: string } | null } }> };
  options: Array<{ id: string; name: string; position: number; optionValues: Array<{ id: string; name: string }> }>;
  variants: { nodes: Array<{ id: string; title: string; price: string; sku: string | null; inventoryQuantity: number | null; availableForSale: boolean; selectedOptions: Array<{ name: string; value: string }>; inventoryItem: { id: string; inventoryLevels: { nodes: Array<{ id: string; location: { id: string; name: string }; quantities: Array<{ name: string; quantity: number }> }> } } }> };
};
type ProductList = { shop: { currencyCode: string }; products: { nodes: ProductNode[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } };

const LIST_QUERY = `
 query VendraHubAdminProducts($first: Int!, $after: String, $query: String) {
  shop { currencyCode }
  products(first: $first, after: $after, query: $query, sortKey: UPDATED_AT, reverse: true) {
   nodes { id title handle descriptionHtml vendor productType status publishedAt tags
    featuredMedia { ... on MediaImage { image { url altText } } }
    media(first: 100) { nodes { id mediaContentType status preview { image { url altText } } } }
    resourcePublicationsV2(first: 20) { nodes { isPublished publication { catalog { title } } } }
    options { id name position optionValues { id name } }
    variants(first: 250) { nodes { id title price sku inventoryQuantity availableForSale selectedOptions { name value } inventoryItem { id inventoryLevels(first: 100) { nodes { id location { id name } quantities(names: ["available"]) { name quantity } } } } } }
   }
   pageInfo { hasNextPage endCursor }
  }
 }`;

function validateProduct(input: unknown) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Product details are required.');
  const value = input as Record<string, unknown>;
  const title = typeof value.title === 'string' ? value.title.trim() : '';
  const description = typeof value.description === 'string' ? value.description.trim() : '';
  const vendor = typeof value.vendor === 'string' ? value.vendor.trim() : 'VendraHub';
  const productType = typeof value.productType === 'string' ? value.productType.trim() : '';
  const sku = typeof value.sku === 'string' ? value.sku.trim() : '';
  const price = typeof value.price === 'string' || typeof value.price === 'number' ? Number(value.price) : NaN;
  const imageUrl = typeof value.imageUrl === 'string' ? value.imageUrl.trim() : '';
  const tags = Array.isArray(value.tags) ? value.tags.filter((tag): tag is string => typeof tag === 'string').map(tag => tag.trim()).filter(Boolean).slice(0, 20) : [];
  if (title.length < 2 || title.length > 255) throw new Error('Product title must be between 2 and 255 characters.');
  if (description.length > 10000) throw new Error('Description is too long.');
  if (vendor.length > 255 || productType.length > 255 || sku.length > 100) throw new Error('Vendor, category or SKU is too long.');
  if (!Number.isFinite(price) || price < 0 || price > 1000000000) throw new Error('Enter a valid non-negative price.');
  if (imageUrl) { const url = new URL(imageUrl); if (url.protocol !== 'https:') throw new Error('Product image must use an HTTPS URL.'); }
  return { title, description, vendor, productType, sku, price: price.toFixed(2), imageUrl, tags };
}

async function recordAudit(supabase: Awaited<ReturnType<typeof createClient>>, userId: string, action: string, productId: string, details: Record<string, unknown>) {
  const { error } = await supabase.from('audit_events').insert({ actor_id: userId, action, resource_type: 'shopify_product', resource_id: productId, outcome: 'success', details });
  if (error) console.error('Product audit event could not be recorded:', error.message);
}

export async function GET(request: NextRequest) {
  const auth = await ownerSession();
  if ('response' in auth) return auth.response;
  const search = (request.nextUrl.searchParams.get('q') ?? '').trim().slice(0, 100);
  const status = request.nextUrl.searchParams.get('status') ?? 'ALL';
  const after = request.nextUrl.searchParams.get('after');
  const queryParts: string[] = [];
  if (status === 'ACTIVE' || status === 'DRAFT' || status === 'ARCHIVED') queryParts.push(`status:${status.toLowerCase()}`);
  if (search) queryParts.push(`title:*${search.replace(/[^\p{L}\p{N}\s-]/gu, ' ')}*`);
  try {
    const data = await shopifyAdminGraphql<ProductList>(LIST_QUERY, { first: 40, after: after || null, query: queryParts.join(' ') || null });
    const mirrored = await Promise.all(data.products.nodes.map(product => syncShopifyProductToSupabase(auth.supabase, product, data.shop.currencyCode)));
    const products = mirrored.map((stored) => {
      const product = stored as ProductNode;
      return ({
      ...product,
      featuredImage: product.featuredMedia?.image ?? null,
      onlineStorePublished: product.resourcePublicationsV2.nodes.some(item =>
        item.isPublished && /online store/i.test(item.publication.catalog?.title ?? '')
      ),
    });
    });
    return json({ products, currencyCode: data.shop.currencyCode, pageInfo: data.products.pageInfo });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error('Admin Shopify product list failed:', detail);
    if (/credentials are not configured|domain is missing or invalid/i.test(detail)) {
      return json({ error: 'Shopify credentials were not available at runtime. The Worker must expose SHOPIFY_STORE_DOMAIN, SHOPIFY_CLIENT_ID and SHOPIFY_CLIENT_SECRET as server-side bindings.' }, 503);
    }
    if (/token exchange failed.*401|invalid_client|unauthorized_client/i.test(detail)) {
      return json({ error: 'Shopify rejected the Admin API app credentials. Verify the Client ID and Client Secret in Cloudflare and confirm the app belongs to this Shopify store organization.' }, 503);
    }
    if (/access denied|not authorized|permission|scope|read_products/i.test(detail)) {
      return json({ error: 'Shopify denied product access. Grant read_products to this app, approve/reinstall the app on the store, and retry.' }, 502);
    }
    return json({ error: 'Shopify Admin API product request failed: ' + detail.slice(0, 220) }, 502);
  }
}

const PRODUCT_MIRROR_QUERY = `
 query VendraHubProductMirror($id: ID!) {
  shop { currencyCode }
  product(id: $id) {
   id title handle descriptionHtml vendor productType status publishedAt tags
   featuredMedia { ... on MediaImage { image { url altText } } }
   media(first: 20) { nodes { mediaContentType status preview { image { url altText } } } }
   resourcePublicationsV2(first: 20) { nodes { isPublished publication { catalog { title } } } }
   options { id name position optionValues { id name } }
   variants(first: 250) { nodes { id title price sku inventoryQuantity availableForSale selectedOptions { name value } } }
  }
 }`;

const CREATE_MUTATION = `
 mutation VendraHubCreateProduct($product: ProductCreateInput!) {
  productCreate(product: $product) {
   product { id title status variants(first: 1) { nodes { id } } }
   userErrors { field message }
  }
 }`;
const VARIANT_UPDATE = `
 mutation VendraHubUpdateVariant($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
  productVariantsBulkUpdate(productId: $productId, variants: $variants) {
   product { id }
   userErrors { field message }
  }
 }`;
const DELETE_CREATED_PRODUCT = `
 mutation VendraHubRollbackCreatedProduct($id: ID!) {
  productDelete(input: { id: $id }) { deletedProductId userErrors { field message } }
 }`;
const ADD_MEDIA = `
 mutation VendraHubAddProductImage($product: ProductUpdateInput!, $media: [CreateMediaInput!]!) {
  productUpdate(product: $product, media: $media) {
   product { id }
   userErrors { field message }
  }
 }`;

export async function POST(request: NextRequest) {
  const auth = await ownerSession();
  if ('response' in auth) return auth.response;
  let input: ReturnType<typeof validateProduct>;
  try { input = validateProduct(await request.json()); }
  catch (error) { return json({ error: error instanceof Error ? error.message : 'Invalid product details.' }, 400); }
  let createdProductId: string | null = null;
  try {
    const created = await shopifyAdminGraphql<{ productCreate: { product: { id: string; title: string; status: string; variants: { nodes: Array<{ id: string }> } } | null; userErrors: Array<{ field: string[] | null; message: string }> } }>(CREATE_MUTATION, {
      product: { title: input.title, descriptionHtml: input.description, vendor: input.vendor, productType: input.productType, tags: input.tags, status: 'DRAFT' },
    });
    const result = created.productCreate;
    if (result.userErrors.length || !result.product) return json({ error: result.userErrors.map(item => item.message).join(' ') || 'Shopify did not create the product.' }, 422);
    createdProductId = result.product.id;
    const variantId = result.product.variants.nodes[0]?.id;
    if (variantId) {
      const updated = await shopifyAdminGraphql<{ productVariantsBulkUpdate: { userErrors: Array<{ message: string }> } }>(VARIANT_UPDATE, {
        productId: result.product.id,
        variants: [{ id: variantId, price: input.price, inventoryItem: { sku: input.sku || null, tracked: true } }],
      });
      if (updated.productVariantsBulkUpdate.userErrors.length) {
        const rollback = await shopifyAdminGraphql<{ productDelete: { deletedProductId: string | null; userErrors: Array<{ message: string }> } }>(DELETE_CREATED_PRODUCT, { id: result.product.id });
        if (rollback.productDelete.userErrors.length || !rollback.productDelete.deletedProductId) return json({ error: 'Variant setup failed and Shopify could not remove the incomplete draft. Inspect the draft before retrying.', partial: true, productId: result.product.id }, 502);
        createdProductId = null;
        return json({ error: updated.productVariantsBulkUpdate.userErrors.map(item => item.message).join(' ') || 'Variant setup failed; the incomplete draft was removed.' }, 422);
      }
    }
    if (input.imageUrl) {
      const media = await shopifyAdminGraphql<{ productUpdate: { userErrors: Array<{ message: string }> } }>(ADD_MEDIA, {
        product: { id: result.product.id },
        media: [{ mediaContentType: 'IMAGE', originalSource: input.imageUrl, alt: input.title }],
      });
      if (media.productUpdate.userErrors.length) {
        const rollback = await shopifyAdminGraphql<{ productDelete: { deletedProductId: string | null; userErrors: Array<{ message: string }> } }>(DELETE_CREATED_PRODUCT, { id: result.product.id });
        if (rollback.productDelete.userErrors.length || !rollback.productDelete.deletedProductId) return json({ error: 'Image processing failed and Shopify could not remove the incomplete draft. Inspect the draft before retrying.', partial: true, productId: result.product.id }, 502);
        createdProductId = null;
        return json({ error: media.productUpdate.userErrors.map(item => item.message).join(' ') || 'Image processing failed; the incomplete draft was removed.' }, 422);
      }
    }
    const mirror = await shopifyAdminGraphql<{ shop: { currencyCode: string }; product: ProductNode | null }>(PRODUCT_MIRROR_QUERY, { id: result.product.id });
    if (!mirror.product) return json({ error: 'Shopify created the draft, but it could not be loaded into the Supabase catalogue mirror. Refresh the product sync before retrying.', partial: true, productId: result.product.id }, 502);
    const mirroredProduct = await syncShopifyProductToSupabase(auth.supabase, mirror.product, mirror.shop.currencyCode);
    await recordAudit(auth.supabase, auth.user.id, 'product.created_draft', result.product.id, { title: input.title, supabaseMirrored: true });
    createdProductId = null;
    return json({ product: mirroredProduct, message: 'Product created as a draft. Review it and publish when ready.', source: 'supabase_mirror' }, 201);
  } catch (error) {
    if (createdProductId) {
      try {
        const rollback = await shopifyAdminGraphql<{ productDelete: { deletedProductId: string | null; userErrors: Array<{ message: string }> } }>(DELETE_CREATED_PRODUCT, { id: createdProductId });
        if (rollback.productDelete.userErrors.length || !rollback.productDelete.deletedProductId) return json({ error: 'Product creation failed after Shopify created a draft, and automatic cleanup failed. Inspect this draft before retrying.', partial: true, productId: createdProductId }, 502);
      } catch {
        return json({ error: 'Product creation failed after Shopify created a draft, and automatic cleanup failed. Inspect this draft before retrying.', partial: true, productId: createdProductId }, 502);
      }
    }
    console.error('Shopify product create failed:', error instanceof Error ? error.message : String(error));
    return json({ error: 'Product could not be created. Any incomplete draft was automatically removed; verify Shopify Admin API product write permissions.' }, 502);
  }
}
