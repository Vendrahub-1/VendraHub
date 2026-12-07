import { NextRequest, NextResponse } from "next/server";
import { shopifyAdminGraphql } from "@/lib/shopify-admin";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "@/lib/supabase/config";
import type { ShopifyWishlistProduct, StorefrontProduct } from "@/lib/shopify";

export const dynamic = "force-dynamic";

type AdminCatalogProduct = {
  id: string; title: string; handle: string; description: string; status: string;
  featuredMedia: { image: { url: string; altText: string | null } | null } | null;
  priceRangeV2: { minVariantPrice: { amount: string; currencyCode: string } };
  resourcePublicationsV2: { nodes: Array<{ isPublished: boolean; publication: { catalog: { title: string } | null } }> };
  variants: { nodes: Array<{ id: string; title: string; availableForSale: boolean; price: string; selectedOptions: Array<{ name: string; value: string }> }> };
};
type AdminCatalogResponse = { shop: { currencyCode: string }; products: { nodes: AdminCatalogProduct[] } };
type AdminCatalogNodesResponse = { shop: { currencyCode: string }; nodes: Array<AdminCatalogProduct | null> };

const PUBLIC_PRODUCTS_QUERY = `
  query VendraHubPublicProducts($first: Int!, $query: String!) {
    shop { currencyCode }
    products(first: $first, query: $query, sortKey: RELEVANCE) {
      nodes {
        id title handle description status
        featuredMedia { ... on MediaImage { image { url altText } } }
        priceRangeV2 { minVariantPrice { amount currencyCode } }
        resourcePublicationsV2(first: 20) { nodes { isPublished publication { catalog { title } } } }
        variants(first: 100) {
          nodes { id title availableForSale price selectedOptions { name value } }
        }
      }
    }
  }
`;

const PUBLIC_PRODUCTS_BY_IDS_QUERY = `
  query VendraHubPublicProductsByIds($ids: [ID!]!) {
    shop { currencyCode }
    nodes(ids: $ids) {
      ... on Product {
        id title handle description status
        featuredMedia { ... on MediaImage { image { url altText } } }
        priceRangeV2 { minVariantPrice { amount currencyCode } }
        resourcePublicationsV2(first: 20) { nodes { isPublished publication { catalog { title } } } }
        variants(first: 100) {
          nodes { id title availableForSale price selectedOptions { name value } }
        }
      }
    }
  }
`;

function isOnlineStoreProduct(product: AdminCatalogProduct) {
  return product.status === "ACTIVE" && product.resourcePublicationsV2.nodes.some(item =>
    item.isPublished && /online store/i.test(item.publication.catalog?.title ?? "")
  );
}

function toStorefrontProduct(product: AdminCatalogProduct, storeCurrency: string): StorefrontProduct {
  const currencyCode = product.priceRangeV2.minVariantPrice.currencyCode || storeCurrency;
  const variants = product.variants.nodes.map(variant => ({
    id: variant.id,
    title: variant.title,
    availableForSale: variant.availableForSale,
    price: variant.price,
    currencyCode,
    selectedOptions: variant.selectedOptions,
  }));
  const firstAvailable = variants.find(variant => variant.availableForSale) ?? variants[0];
  return {
    id: product.id,
    title: product.title,
    handle: product.handle,
    description: product.description,
    availableForSale: variants.some(variant => variant.availableForSale),
    imageUrl: product.featuredMedia?.image?.url ?? null,
    imageAlt: product.featuredMedia?.image?.altText ?? null,
    price: firstAvailable?.price ?? product.priceRangeV2.minVariantPrice.amount,
    currencyCode: firstAvailable?.currencyCode ?? currencyCode,
    variantId: firstAvailable?.id ?? null,
    variants,
  };
}

async function getPublicProductsByIds(ids: string[]): Promise<ShopifyWishlistProduct[]> {
  const data = await shopifyAdminGraphql<AdminCatalogNodesResponse>(PUBLIC_PRODUCTS_BY_IDS_QUERY, { ids });
  return data.nodes.filter((node): node is AdminCatalogProduct => Boolean(node) && isOnlineStoreProduct(node as AdminCatalogProduct))
    .map(product => ({
      id: product.id,
      title: product.title,
      handle: product.handle,
      imageUrl: product.featuredMedia?.image?.url ?? null,
      imageAlt: product.featuredMedia?.image?.altText ?? null,
    }));
}

async function getPublicProducts(search: string, limit: number): Promise<StorefrontProduct[]> {
  const searchParts = ["status:active", "published_status:published"];
  if (search) searchParts.push(`title:*${search.replace(/[^\p{L}\p{N}\s-]/gu, " ")}*`);
  const data = await shopifyAdminGraphql<AdminCatalogResponse>(PUBLIC_PRODUCTS_QUERY, {
    first: limit,
    query: searchParts.join(" "),
  });
  return data.products.nodes.filter(isOnlineStoreProduct).map(product => toStorefrontProduct(product, data.shop.currencyCode));
}

async function getPublicProductByHandle(handle: string): Promise<StorefrontProduct | null> {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(handle)) return null;
  const data = await shopifyAdminGraphql<AdminCatalogResponse>(PUBLIC_PRODUCTS_QUERY, {
    first: 1,
    query: `status:active published_status:published handle:${handle}`,
  });
  const product = data.products.nodes.find(isOnlineStoreProduct);
  return product ? toStorefrontProduct(product, data.shop.currencyCode) : null;
}


type CustomerOrdersResponse = {
  orders: { nodes: Array<{
    id: string; name: string; createdAt: string; cancelledAt: string | null;
    displayFinancialStatus: string; displayFulfillmentStatus: string;
    totalPriceSet: { shopMoney: { amount: string; currencyCode: string } };
    lineItems: { nodes: Array<{ title: string; quantity: number; variant: { title: string } | null }> };
    fulfillments: Array<{ createdAt: string; displayStatus: string | null; trackingInfo: Array<{ company: string | null; number: string | null; url: string | null }> }>;
  }> };
};

const CUSTOMER_ORDERS_QUERY = `
  query VendraHubCustomerOrders($first: Int!, $query: String!) {
    orders(first: $first, query: $query, sortKey: CREATED_AT, reverse: true) {
      nodes {
        id name createdAt cancelledAt displayFinancialStatus displayFulfillmentStatus
        totalPriceSet { shopMoney { amount currencyCode } }
        lineItems(first: 30) { nodes { title quantity variant { title } } }
        fulfillments { createdAt displayStatus trackingInfo { company number url } }
      }
    }
  }
`;

async function runtimeEnv(name: string): Promise<string | undefined> {
  try {
    const { env } = await import("cloudflare:workers");
    return (env as unknown as Record<string, string | undefined>)[name];
  } catch {
    return process.env[name];
  }
}

function json(body: unknown, status = 200, isPrivate = false) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": isPrivate ? "private, no-store" : "public, max-age=60, stale-while-revalidate=300" },
  });
}

export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const requestedIds = url.searchParams.get("ids");

  // Public catalogue and saved-product lookups use Shopify's Storefront API.
  // They must not depend on Admin API credentials being copied to the customer Worker.
  if (requestedIds !== null) {
    const ids = [...new Set(requestedIds.split(",").filter(id => /^gid:\/\/shopify\/Product\/\d+$/.test(id)))].slice(0, 50);
    if (!ids.length) return json({ products: [] });
    try {
      return json({ products: await getPublicProductsByIds(ids) });
    } catch (error) {
      console.error("Public Shopify wishlist lookup failed:", error instanceof Error ? error.message : String(error));
      return json({ error: "Could not load saved product details." }, 502);
    }
  }

  const resource = url.searchParams.get("resource");

  // Customer order history is served by the admin Worker through its service binding.
  // The admin Worker validates the Supabase JWT again before querying Shopify.
  if (resource === "customer-orders") {
    const authorization = request.headers.get("authorization") ?? "";
    const accessToken = authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
    if (!accessToken) return json({ error: "Authentication required." }, 401, true);

    try {
      const { env } = await import("cloudflare:workers");
      const adminWorker = (env as unknown as {
        WORKER_SELF_REFERENCE?: { fetch: (request: Request) => Promise<Response> };
      }).WORKER_SELF_REFERENCE;
      if (!adminWorker) return json({ error: "Order history service is not configured." }, 503, true);

      const internalUrl = new URL("https://vendrahub.internal/api/public/products");
      internalUrl.searchParams.set("resource", "customer-orders-internal");
      const internalResponse = await adminWorker.fetch(new Request(internalUrl, {
        method: "GET",
        headers: { authorization: `Bearer ${accessToken}`, accept: "application/json" },
      }));
      return new NextResponse(internalResponse.body, {
        status: internalResponse.status,
        headers: { "Content-Type": "application/json", "Cache-Control": "private, no-store" },
      });
    } catch (error) {
      console.error("Customer order service forwarding failed:", error instanceof Error ? error.message : String(error));
      return json({ error: "Order history is temporarily unavailable. Please try again later." }, 503, true);
    }
  }

  // This branch runs only on the admin Worker, which owns the Shopify Admin credentials.
  if (resource === "customer-orders-internal") {
    const authorization = request.headers.get("authorization") ?? "";
    const accessToken = authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
    if (!accessToken) return json({ error: "Authentication required." }, 401, true);

    const authClient = createSupabaseClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    });
    const { data: authData, error: authError } = await authClient.auth.getUser(accessToken);
    const user = authData.user;
    if (authError || !user?.email || !user.email_confirmed_at) {
      return json({ error: "A verified customer session is required." }, 401, true);
    }

    try {
      const email = user.email.trim().toLowerCase();
      const safeEmail = email.replace(/[^a-z0-9@._+-]/gi, "");
      const data = await shopifyAdminGraphql<CustomerOrdersResponse>(CUSTOMER_ORDERS_QUERY, {
        first: 30,
        query: `email:${safeEmail}`,
      });
      const orders = data.orders.nodes.map(order => ({
        id: order.id, name: order.name, createdAt: order.createdAt, cancelledAt: order.cancelledAt,
        financialStatus: order.displayFinancialStatus, fulfillmentStatus: order.displayFulfillmentStatus,
        total: order.totalPriceSet.shopMoney, items: order.lineItems.nodes,
        fulfillments: order.fulfillments.map(fulfillment => ({
          createdAt: fulfillment.createdAt, status: fulfillment.displayStatus,
          tracking: fulfillment.trackingInfo.filter(info => info.url || info.number).map(info => ({
            company: info.company, number: info.number, url: info.url,
          })),
        })),
      }));
      return json({ orders, source: "shopify" }, 200, true);
    } catch (error) {
      console.error("Authenticated customer order lookup failed:", error instanceof Error ? error.message : String(error));
      return json({ error: "Order history is temporarily unavailable. Please try again later." }, 503, true);
    }
  }

  const requestedLimit = Number(url.searchParams.get("limit") ?? 20);
  const handle = (url.searchParams.get("handle") ?? "").trim().toLowerCase();
  const limit = handle ? 1 : Math.min(Math.max(Number.isFinite(requestedLimit) ? Math.floor(requestedLimit) : 20, 1), 100);
  const search = (url.searchParams.get("q") ?? "").slice(0, 100).replace(/[^\p{L}\p{N}\s-]/gu, " ").trim();

  try {
    const product = handle ? await getPublicProductByHandle(handle) : null;
    const products = handle ? (product ? [product] : []) : await getPublicProducts(search, limit);
    return json({ products });
  } catch (error) {
    console.error("Public Shopify catalog request failed:", error instanceof Error ? error.message : String(error));
    return json({ error: "Could not load products from Shopify." }, 502);
  }
}
