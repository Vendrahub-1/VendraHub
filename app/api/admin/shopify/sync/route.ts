import { NextRequest, NextResponse } from 'next/server';
import { requireAdminOwner } from '@/lib/admin/owner-auth';
import { shopifyAdminGraphql } from '@/lib/shopify-admin-supabase';
import { syncShopifyProductToSupabase } from '@/lib/shopify-sync';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const json = (body: unknown, status = 200) => NextResponse.json(body, {
  status,
  headers: { 'Cache-Control': 'private, no-store' },
});

type Product = {
  id: string;
  title: string;
  handle: string;
  descriptionHtml: string;
  vendor: string;
  productType: string;
  status: string;
  tags: string[];
  media: { nodes: Array<{
    id: string;
    mediaContentType: string;
    status: string;
    preview: { image: { url: string; altText: string | null } | null } | null;
  }> };
  variants: { nodes: Array<{
    id: string;
    title: string;
    price: string;
    sku: string | null;
    inventoryQuantity: number | null;
    availableForSale: boolean;
    selectedOptions: Array<{ name: string; value: string }>;
  }> };
};

type Page = {
  shop: { currencyCode: string };
  products: {
    nodes: Product[];
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
  };
};

const CATALOG_PAGE_QUERY = `
  query VendraHubFullCatalogSync($after: String) {
    shop { currencyCode }
    products(first: 2, after: $after, sortKey: ID) {
      nodes {
        id title handle descriptionHtml vendor productType status tags
        media(first: 100) {
          nodes {
            id mediaContentType status
            preview { image { url altText } }
          }
        }
        variants(first: 250) {
          nodes {
            id title price sku inventoryQuantity availableForSale
            selectedOptions { name value }
          }
        }
      }
      pageInfo { hasNextPage endCursor }
    }
  }
`;

export async function POST(request: NextRequest) {
  const auth = await requireAdminOwner();
  if ('response' in auth) return auth.response;

  const after = request.nextUrl.searchParams.get('after');
  const maxPagesRaw = Number(request.nextUrl.searchParams.get('pages') ?? 5);
  const maxPages = Number.isFinite(maxPagesRaw) ? Math.min(5, Math.max(1, Math.floor(maxPagesRaw))) : 5;

  let cursor = after;
  let syncedProducts = 0;
  let syncedVariants = 0;
  let syncedImages = 0;
  let currencyCode = 'USD';
  let hasNextPage = true;

  try {
    for (let pageNumber = 0; pageNumber < maxPages && hasNextPage; pageNumber += 1) {
      const page = await shopifyAdminGraphql<Page>(CATALOG_PAGE_QUERY, { after: cursor });
      currencyCode = page.shop.currencyCode;
      for (const product of page.products.nodes) {
        await syncShopifyProductToSupabase(auth.supabase, product, currencyCode);
        syncedProducts += 1;
        syncedVariants += product.variants.nodes.length;
        syncedImages += product.media.nodes.filter(media =>
          media.mediaContentType === 'IMAGE' && Boolean(media.preview?.image?.url)
        ).length;
      }
      hasNextPage = page.products.pageInfo.hasNextPage;
      cursor = page.products.pageInfo.endCursor;
      if (!page.products.nodes.length) break;
    }

    return json({
      success: true,
      source: 'shopify_admin',
      destination: 'supabase',
      currencyCode,
      syncedProducts,
      syncedVariants,
      syncedImages,
      hasNextPage,
      nextCursor: hasNextPage ? cursor : null,
      message: hasNextPage
        ? 'Batch saved. Continue with nextCursor to finish the Shopify catalogue.'
        : 'Shopify product catalogue sync completed.',
    });
  } catch (error) {
    console.error('Shopify catalogue sync failed:', error instanceof Error ? error.message : String(error));
    return json({
      success: false,
      syncedProducts,
      syncedVariants,
      syncedImages,
      hasNextPage: true,
      nextCursor: cursor,
      error: error instanceof Error ? error.message : 'Shopify catalogue sync failed.',
    }, 502);
  }
}
