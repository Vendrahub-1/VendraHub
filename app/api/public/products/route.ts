import { NextRequest, NextResponse } from "next/server";
import { shopifyAdminGraphql } from "@/lib/shopify-admin";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "@/lib/supabase/config";
export const dynamic = "force-dynamic";
type AdminProductsResponse = { products: { nodes: Array<{
  id: string; title: string; handle: string; description: string; publishedAt: string | null;
  featuredMedia: { preview: { image: { url: string; altText: string | null } | null } | null } | null;
  priceRangeV2: { minVariantPrice: { amount: string; currencyCode: string } };
  variants: { nodes: Array<{ id: string; title: string; availableForSale: boolean; price: string; selectedOptions: Array<{ name: string; value: string }> }> };
}> } };
const PUBLIC_PRODUCTS_QUERY = `
 query VendraHubPublishedProducts($first: Int!, $query: String!) {
  products(first: $first, query: $query, sortKey: RELEVANCE) {
   nodes { id title handle description publishedAt
    featuredMedia { ... on MediaImage { preview { image { url altText } } } }
    priceRangeV2 { minVariantPrice { amount currencyCode } }
    variants(first: 20) { nodes { id title availableForSale price selectedOptions { name value } } }
   }
  }
 }`;
type CustomerOrdersResponse = {
  orders: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: Array<{
    id: string; name: string; createdAt: string; cancelledAt: string | null;
    displayFinancialStatus: string; displayFulfillmentStatus: string;
    totalPriceSet: { shopMoney: { amount: string; currencyCode: string } };
    lineItems: { nodes: Array<{ title: string; quantity: number; variant: { title: string } | null }> };
    fulfillments: Array<{ createdAt: string; displayStatus: string | null; trackingInfo: Array<{ company: string | null; number: string | null; url: string | null }> }>;
  }> };
};

const CUSTOMER_ORDERS_QUERY = `
  query VendraHubCustomerOrders($first: Int!, $query: String!, $after: String) {
    orders(first: $first, after: $after, query: $query, sortKey: CREATED_AT, reverse: true) {
      pageInfo { hasNextPage endCursor }
      nodes {
        id name createdAt cancelledAt displayFinancialStatus displayFulfillmentStatus
        totalPriceSet { shopMoney { amount currencyCode } }
        lineItems(first: 30) { nodes { title quantity variant { title } } }
        fulfillments { createdAt displayStatus trackingInfo { company number url } }
      }
    }
  }
`;
type AdminWishlistProductsResponse = {
 nodes: Array<{
  id: string; title: string; handle: string; status: string; publishedAt: string | null;
  featuredMedia: { preview: { image: { url: string; altText: string | null } | null } | null } | null;
 } | null>;
};
const ADMIN_WISHLIST_PRODUCTS_QUERY = `
 query VendraHubWishlistProducts($ids: [ID!]!) {
  nodes(ids: $ids) {
   ... on Product {
    id title handle status publishedAt
    featuredMedia { ... on MediaImage { preview { image { url altText } } } }
   }
  }
 }`;

async function runtimeEnv(name: string): Promise<string | undefined> {
 try {
  const { env } = await import("cloudflare:workers");
  return (env as unknown as Record<string, string | undefined>)[name];
 } catch {
  return process.env[name];
 }
}

export async function GET(request: NextRequest) {
 const [adminAccessToken, clientId, clientSecret] = await Promise.all([
  runtimeEnv("SHOPIFY_ADMIN_ACCESS_TOKEN"),
  runtimeEnv("SHOPIFY_CLIENT_ID"),
  runtimeEnv("SHOPIFY_CLIENT_SECRET"),
 ]);
 if (!adminAccessToken?.trim() && (!clientId?.trim() || !clientSecret?.trim())) {
  return NextResponse.json({ error: "Not found." }, { status: 404 });
 }
 const url = new URL(request.url);
 const requestedIds = url.searchParams.get("ids");
 if (requestedIds) {
  const ids = [...new Set(requestedIds.split(",").filter(id => /^gid:\/\/shopify\/Product\/\d+$/.test(id)))].slice(0, 50);
  if (!ids.length) return NextResponse.json({ products: [] }, { headers: { "Cache-Control": "public, max-age=60, stale-while-revalidate=300" } });
  try {
   const data = await shopifyAdminGraphql<AdminWishlistProductsResponse>(ADMIN_WISHLIST_PRODUCTS_QUERY, { ids });
   const products = data.nodes.filter((product): product is NonNullable<typeof product> => product !== null && product.status === "ACTIVE" && Boolean(product.publishedAt)).map(product => ({
    id: product.id, title: product.title, handle: product.handle,
    imageUrl: product.featuredMedia?.preview?.image?.url ?? null,
    imageAlt: product.featuredMedia?.preview?.image?.altText ?? null,
   }));
   return NextResponse.json({ products }, { headers: { "Cache-Control": "public, max-age=60, stale-while-revalidate=300" } });
  } catch (error) {
   console.error("Public Shopify wishlist lookup failed:", error instanceof Error ? error.message : String(error));
   return NextResponse.json({ error: "Could not load saved product details." }, { status: 502 });
  }
 }
 if (url.searchParams.get("resource") === "customer-orders") {
  const authorization = request.headers.get("authorization") ?? "";
  const accessToken = authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
  if (!accessToken) return NextResponse.json({ error: "Authentication required." }, { status: 401, headers: { "Cache-Control": "private, no-store" } });

  const authClient = createSupabaseClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
   auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
  const { data: authData, error: authError } = await authClient.auth.getUser(accessToken);
  const user = authData.user;
  if (authError || !user?.email || !user.email_confirmed_at) {
   return NextResponse.json({ error: "A verified customer session is required." }, { status: 401, headers: { "Cache-Control": "private, no-store" } });
  }

  try {
   const email = user.email.trim().toLowerCase();
   const safeEmail = email.replace(/[^a-z0-9@._+-]/gi, "");
   const after = url.searchParams.get("after");\n   if (after && after.length > 512) return NextResponse.json({ error: "Invalid order cursor." }, { status: 400, headers: { "Cache-Control": "private, no-store" } });\n   const data = await shopifyAdminGraphql<CustomerOrdersResponse>(CUSTOMER_ORDERS_QUERY, { first: 30, after: after || null, query: `email:${safeEmail}` });
   const orders = data.orders.nodes.map(order => ({
    id: order.id, name: order.name, createdAt: order.createdAt, cancelledAt: order.cancelledAt,
    financialStatus: order.displayFinancialStatus, fulfillmentStatus: order.displayFulfillmentStatus,
    total: order.totalPriceSet.shopMoney, items: order.lineItems.nodes,
    fulfillments: order.fulfillments.map(fulfillment => ({
     createdAt: fulfillment.createdAt, status: fulfillment.displayStatus,
     tracking: fulfillment.trackingInfo.filter(info => info.url || info.number).map(info => ({ company: info.company, number: info.number, url: info.url })),
    })),
   }));
   return NextResponse.json({ orders, pageInfo: data.orders.pageInfo, source: "shopify" }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
   console.error("Authenticated customer order lookup failed:", error instanceof Error ? error.message : String(error));
   return NextResponse.json({ error: "Order history is temporarily unavailable. Please try again later." }, { status: 503, headers: { "Cache-Control": "private, no-store" } });
  }
 }
 const requestedLimit = Number(url.searchParams.get("limit") ?? 20);
 const handle = (url.searchParams.get("handle") ?? "").trim().toLowerCase();
 const limit = handle ? 1 : Math.min(Math.max(Number.isFinite(requestedLimit) ? Math.floor(requestedLimit) : 20, 1), 20);
 const search = (url.searchParams.get("q") ?? "").slice(0, 100).replace(/[^\p{L}\p{N}\s-]/gu, " ").trim();
 const safeHandle = /^[a-z0-9][a-z0-9-]*$/.test(handle) ? handle : "";
 const query = ["status:active", safeHandle ? `handle:${safeHandle}` : search ? `title:*${search}*` : null].filter(Boolean).join(" ");
 try {
  const data = await shopifyAdminGraphql<AdminProductsResponse>(PUBLIC_PRODUCTS_QUERY, { first: limit, query });
  const products = data.products.nodes.filter(product => Boolean(product.publishedAt)).map(product => {
   const variants = product.variants.nodes.map(variant => ({ id: variant.id, title: variant.title, availableForSale: variant.availableForSale, price: variant.price, currencyCode: product.priceRangeV2.minVariantPrice.currencyCode, selectedOptions: variant.selectedOptions }));
   const variant = variants.find(item => item.availableForSale) ?? variants[0];
   return { id: product.id, title: product.title, handle: product.handle, description: product.description,
    availableForSale: variants.some(item => item.availableForSale), imageUrl: product.featuredMedia?.preview?.image?.url ?? null,
    imageAlt: product.featuredMedia?.preview?.image?.altText ?? null, price: variant?.price ?? product.priceRangeV2.minVariantPrice.amount,
    currencyCode: variant?.currencyCode ?? product.priceRangeV2.minVariantPrice.currencyCode, variantId: variant?.id ?? null, variants };
  });
  return NextResponse.json({ products }, { headers: { "Cache-Control": "public, max-age=60, stale-while-revalidate=300" } });
 } catch (error) {
  console.error("Public Shopify catalog request failed:", error instanceof Error ? error.message : String(error));
  return NextResponse.json({ error: "Could not load products from Shopify." }, { status: 502 });
 }
}