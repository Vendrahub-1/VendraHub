type StorefrontTokenCandidate = { token: string; header: string };

export class ShopifyConfigurationError extends Error {
  constructor() { super('Shopify catalog integration is not configured.'); this.name = 'ShopifyConfigurationError'; }
}

async function runtimeEnv(name: string): Promise<string | undefined> {
  try {
    const { env } = await import('cloudflare:workers');
    return (env as unknown as Record<string, string | undefined>)[name];
  } catch {
    return process.env[name];
  }
}

async function getStorefrontConfig() {
  const [apiVersion, publicToken2, publicToken, customerPrivateToken, privateToken2, privateToken, privateToken1] = await Promise.all([
    runtimeEnv('SHOPIFY_STOREFRONT_API_VERSION'),
    runtimeEnv('SHOPIFY_STOREFRONT_PUBLIC_TOKEN_2'),
    runtimeEnv('SHOPIFY_STOREFRONT_PUBLIC_TOKEN'),
    runtimeEnv('SHOPIFY_STOREFRONT_customer_PRIVATE_TOKEN'),
    runtimeEnv('SHOPIFY_STOREFRONT_PRIVATE_TOKEN_2'),
    runtimeEnv('SHOPIFY_STOREFRONT_PRIVATE_TOKEN'),
    runtimeEnv('SHOPIFY_STOREFRONT_PRIVATE_TOKEN1'),
  ]);
  // Customer catalogue reads use the explicitly configured merchant store.
  // Never silently pin requests to a previous Shopify account.
  const configuredDomain = ((await runtimeEnv('SHOPIFY_STORE_URI_DOMAIN')) ?? (await runtimeEnv('SHOPIFY_STORE_DOMAIN')))?.trim();
  const domain = (configuredDomain ?? '').replace(/^https?:\/\//i, '').split('/')[0].toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(domain)) {
    throw new ShopifyConfigurationError();
  }
  const tokens: StorefrontTokenCandidate[] = [
    { token: customerPrivateToken ?? '', header: 'Shopify-Storefront-Private-Token' },
    { token: publicToken2 ?? '', header: 'X-Shopify-Storefront-Access-Token' },
    { token: publicToken ?? '', header: 'X-Shopify-Storefront-Access-Token' },
    { token: privateToken2 ?? '', header: 'Shopify-Storefront-Private-Token' },
    { token: privateToken ?? '', header: 'Shopify-Storefront-Private-Token' },
    { token: privateToken1 ?? '', header: 'Shopify-Storefront-Private-Token' },
    { token: privateToken ?? '', header: 'X-Shopify-Storefront-Access-Token' },
    { token: privateToken1 ?? '', header: 'X-Shopify-Storefront-Access-Token' },
  ].filter(candidate => Boolean(candidate.token));
  return { domain, apiVersion: apiVersion || '2026-10', tokens };
}

export async function hasShopifyCatalogConfig(): Promise<boolean> {
  try {
    const config = await getStorefrontConfig();
    return config.tokens.length > 0 || Boolean((await runtimeEnv('VENDRAHUB_ADMIN_API_URL')) ?? 'https://vendrahub.vendrahub.workers.dev');
  } catch {
    return Boolean((await runtimeEnv('VENDRAHUB_ADMIN_API_URL')) ?? 'https://vendrahub.vendrahub.workers.dev');
  }
}

export type StorefrontVariant = {
  id: string; title: string; availableForSale: boolean; price: string; currencyCode: string;
  selectedOptions: Array<{ name: string; value: string }>;
};
export type StorefrontProduct = {
  id: string; title: string; handle: string; description: string; availableForSale: boolean;
  imageUrl: string | null; imageAlt: string | null; price: string; currencyCode: string;
  variantId: string | null; variants: StorefrontVariant[];
};

type ShopifyProductsResponse = {
  data?: { products?: { nodes?: Array<{
    id: string; title: string; handle: string; description: string; availableForSale: boolean;
    featuredImage: { url: string; altText: string | null } | null;
    priceRange: { minVariantPrice: { amount: string; currencyCode: string } };
    variants: { nodes: Array<{ id: string; title: string; availableForSale: boolean; price: { amount: string; currencyCode: string }; selectedOptions: Array<{ name: string; value: string }> }> };
  }> } };
  errors?: Array<{ message?: string }>;
};

const PRODUCTS_QUERY = `
  query VendraHubProducts($first: Int!, $query: String) {
    products(first: $first, query: $query, sortKey: RELEVANCE) {
      nodes {
        id title handle description availableForSale
        featuredImage { url altText }
        priceRange { minVariantPrice { amount currencyCode } }
        variants(first: 100) {
          nodes { id title availableForSale price { amount currencyCode } selectedOptions { name value } }
        }
      }
    }
  }
`;

function escapeShopifySearchQuery(value: string): string {
  return value.replace(/[\\:()]/g, (character) => "\\" + character);
}

export async function searchShopifyProducts(search = '', limit = 20, allowAdminFallback = true): Promise<StorefrontProduct[]> {
  const config = await getStorefrontConfig();
  const boundedLimit = Math.min(Math.max(Math.floor(limit), 1), 100);
  const endpoint = `https://${config.domain}/api/${config.apiVersion}/graphql.json`;
  let lastAuthStatus: number | null = null;

  for (const candidate of config.tokens) {
    const response = await fetch(endpoint, {
      method: 'POST', headers: { 'Content-Type': 'application/json', [candidate.header]: candidate.token },
      body: JSON.stringify({ query: PRODUCTS_QUERY, variables: { first: boundedLimit, query: search.trim() ? escapeShopifySearchQuery(search.trim().slice(0, 100)) : null } }),
      cache: 'no-store', signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 401 || response.status === 403) { lastAuthStatus = response.status; continue; }
    if (!response.ok) throw new Error(`Shopify request failed (${response.status}).`);
    const payload = (await response.json()) as ShopifyProductsResponse;
    if (payload.errors?.length) {
      if (payload.errors.some(item => /access denied|unauthorized|forbidden/i.test(item.message ?? ''))) { lastAuthStatus = 403; continue; }
      throw new Error('Shopify returned a GraphQL error.');
    }
    if (!payload.data?.products) throw new Error('Shopify returned an incomplete product response.');
    return (payload.data.products.nodes ?? []).map(product => {
      const variants = product.variants.nodes.map(variant => ({
        id: variant.id, title: variant.title, availableForSale: variant.availableForSale,
        price: variant.price.amount, currencyCode: variant.price.currencyCode, selectedOptions: variant.selectedOptions,
      }));
      const firstAvailable = variants.find(variant => variant.availableForSale) ?? variants[0];
      return {
        id: product.id, title: product.title, handle: product.handle, description: product.description,
        availableForSale: product.availableForSale, imageUrl: product.featuredImage?.url ?? null,
        imageAlt: product.featuredImage?.altText ?? null,
        price: firstAvailable?.price ?? product.priceRange.minVariantPrice.amount,
        currencyCode: firstAvailable?.currencyCode ?? product.priceRange.minVariantPrice.currencyCode,
        variantId: firstAvailable?.id ?? null, variants,
      };
    });
  }

  // Shopify permits tokenless Storefront API access for public products and carts.
  // Try it after configured tokens are rejected; no customer or admin data is exposed.
  const publicResponse = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: PRODUCTS_QUERY, variables: { first: boundedLimit, query: search.trim() ? escapeShopifySearchQuery(search.trim().slice(0, 100)) : null } }),
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
  });
  if (publicResponse.ok) {
    const publicPayload = await publicResponse.json() as ShopifyProductsResponse;
    if (publicPayload.errors?.length) throw new Error('Shopify tokenless Storefront API returned a GraphQL error.');
    if (!publicPayload.data?.products) throw new Error('Shopify tokenless Storefront API returned an incomplete product response.');
    return (publicPayload.data.products.nodes ?? []).map(product => {
      const variants = product.variants.nodes.map(variant => ({
        id: variant.id, title: variant.title, availableForSale: variant.availableForSale,
        price: variant.price.amount, currencyCode: variant.price.currencyCode, selectedOptions: variant.selectedOptions,
      }));
      const firstAvailable = variants.find(variant => variant.availableForSale) ?? variants[0];
      return {
        id: product.id, title: product.title, handle: product.handle, description: product.description,
        availableForSale: product.availableForSale, imageUrl: product.featuredImage?.url ?? null,
        imageAlt: product.featuredImage?.altText ?? null,
        price: firstAvailable?.price ?? product.priceRange.minVariantPrice.amount,
        currencyCode: firstAvailable?.currencyCode ?? product.priceRange.minVariantPrice.currencyCode,
        variantId: firstAvailable?.id ?? null, variants,
      };
    });
  }
  if (!allowAdminFallback) throw new Error(`Shopify Storefront API failed after tokenless access (${publicResponse.status}).`);

  const adminApiOrigin = (await runtimeEnv('VENDRAHUB_ADMIN_API_URL')) ?? 'https://vendrahub.vendrahub.workers.dev';
  const adminCatalogUrl = new URL('/api/public/products', adminApiOrigin);
  adminCatalogUrl.searchParams.set('limit', String(boundedLimit));
  if (search.trim()) adminCatalogUrl.searchParams.set('q', search.trim().slice(0, 100));
  const adminResponse = await fetch(adminCatalogUrl, { method: 'GET', headers: { Accept: 'application/json' }, cache: 'no-store', signal: AbortSignal.timeout(15_000) });
  if (!adminResponse.ok) throw new Error(`Shopify Storefront API rejected all configured tokens (${lastAuthStatus ?? 'unknown'}) and Admin catalog fallback failed (${adminResponse.status}).`);
  const adminPayload = (await adminResponse.json()) as { products?: StorefrontProduct[] };
  return adminPayload.products ?? [];
}


type ShopifyProductByHandleResponse = {
  data?: {
    product?: {
      id: string; title: string; handle: string; description: string; availableForSale: boolean;
      featuredImage: { url: string; altText: string | null } | null;
      priceRange: { minVariantPrice: { amount: string; currencyCode: string } };
      variants: { nodes: Array<{ id: string; title: string; availableForSale: boolean; price: { amount: string; currencyCode: string }; selectedOptions: Array<{ name: string; value: string }> }> };
    } | null;
  };
  errors?: Array<{ message?: string }>;
};

const PRODUCT_BY_HANDLE_QUERY = `
  query VendraHubProductByHandle($handle: String!) {
    product(handle: $handle) {
      id title handle description availableForSale
      featuredImage { url altText }
      priceRange { minVariantPrice { amount currencyCode } }
      variants(first: 100) {
        nodes { id title availableForSale price { amount currencyCode } selectedOptions { name value } }
      }
    }
  }
`;

export async function getShopifyProductByHandle(handle: string, allowAdminFallback = true): Promise<StorefrontProduct | null> {
  const safeHandle = handle.trim().slice(0, 255);
  if (!/^[a-zA-Z0-9][a-zA-Z0-9-]*$/.test(safeHandle)) return null;
  const config = await getStorefrontConfig();

  const endpoint = `https://${config.domain}/api/${config.apiVersion}/graphql.json`;
  let lastAuthStatus: number | null = null;

  for (const candidate of config.tokens) {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', [candidate.header]: candidate.token },
      body: JSON.stringify({ query: PRODUCT_BY_HANDLE_QUERY, variables: { handle: safeHandle } }),
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 401 || response.status === 403) {
      lastAuthStatus = response.status;
      continue;
    }
    if (!response.ok) throw new Error(`Shopify product lookup failed (${response.status}).`);

    const payload = await response.json() as ShopifyProductByHandleResponse;
    if (payload.errors?.length) {
      if (payload.errors.some(item => /access denied|unauthorized|forbidden/i.test(item.message ?? ''))) {
        lastAuthStatus = 403;
        continue;
      }
      throw new Error('Shopify returned a product lookup error.');
    }
    if (!payload.data || !('product' in payload.data)) throw new Error('Shopify returned an incomplete product response.');
    const product = payload.data.product;
    if (!product) return null;

    const variants = product.variants.nodes.map(variant => ({
      id: variant.id,
      title: variant.title,
      availableForSale: variant.availableForSale,
      price: variant.price.amount,
      currencyCode: variant.price.currencyCode,
      selectedOptions: variant.selectedOptions,
    }));
    const firstAvailable = variants.find(variant => variant.availableForSale) ?? variants[0];
    return {
      id: product.id,
      title: product.title,
      handle: product.handle,
      description: product.description,
      availableForSale: product.availableForSale,
      imageUrl: product.featuredImage?.url ?? null,
      imageAlt: product.featuredImage?.altText ?? null,
      price: firstAvailable?.price ?? product.priceRange.minVariantPrice.amount,
      currencyCode: firstAvailable?.currencyCode ?? product.priceRange.minVariantPrice.currencyCode,
      variantId: firstAvailable?.id ?? null,
      variants,
    };
  }

  const publicResponse = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: PRODUCT_BY_HANDLE_QUERY, variables: { handle: safeHandle } }),
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
  });
  if (publicResponse.ok) {
    const publicPayload = await publicResponse.json() as ShopifyProductByHandleResponse;
    if (publicPayload.errors?.length) throw new Error('Shopify tokenless product lookup returned a GraphQL error.');
    if (!publicPayload.data || !('product' in publicPayload.data)) throw new Error('Shopify returned an incomplete product response.');
    const product = publicPayload.data.product;
    if (!product) return null;
    const variants = product.variants.nodes.map(variant => ({
      id: variant.id, title: variant.title, availableForSale: variant.availableForSale,
      price: variant.price.amount, currencyCode: variant.price.currencyCode, selectedOptions: variant.selectedOptions,
    }));
    const firstAvailable = variants.find(variant => variant.availableForSale) ?? variants[0];
    return {
      id: product.id, title: product.title, handle: product.handle, description: product.description,
      availableForSale: product.availableForSale, imageUrl: product.featuredImage?.url ?? null,
      imageAlt: product.featuredImage?.altText ?? null,
      price: firstAvailable?.price ?? product.priceRange.minVariantPrice.amount,
      currencyCode: firstAvailable?.currencyCode ?? product.priceRange.minVariantPrice.currencyCode,
      variantId: firstAvailable?.id ?? null, variants,
    };
  }
  if (!allowAdminFallback) throw new Error(`Shopify tokenless product lookup failed (${publicResponse.status}).`);

  const adminApiOrigin = (await runtimeEnv('VENDRAHUB_ADMIN_API_URL')) ?? 'https://vendrahub.vendrahub.workers.dev';
  const adminCatalogUrl = new URL('/api/public/products', adminApiOrigin);
  adminCatalogUrl.searchParams.set('handle', safeHandle);
  const adminResponse = await fetch(adminCatalogUrl, { method: 'GET', headers: { Accept: 'application/json' }, cache: 'no-store', signal: AbortSignal.timeout(15_000) });
  if (!adminResponse.ok) throw new Error(`Shopify product lookup failed through Storefront API (${lastAuthStatus ?? 'not configured'}) and Admin catalog fallback (${adminResponse.status}).`);
  const adminPayload = await adminResponse.json() as { products?: StorefrontProduct[] };
  return adminPayload.products?.[0] ?? null;
}

export type ShopifyWishlistProduct = {
  id: string;
  title: string;
  handle: string;
  imageUrl: string | null;
  imageAlt: string | null;
};

type ShopifyWishlistProductsResponse = {
  data?: { nodes?: Array<{
    id: string;
    title: string;
    handle: string;
    featuredImage: { url: string; altText: string | null } | null;
  } | null> };
  errors?: Array<{ message?: string }>;
};

const WISHLIST_PRODUCTS_QUERY = `
  query VendraHubWishlistProducts($ids: [ID!]!) {
    nodes(ids: $ids) {
      ... on Product {
        id title handle
        featuredImage { url altText }
      }
    }
  }
`;

export async function getShopifyProductsByIds(ids: string[], allowAdminFallback = true): Promise<ShopifyWishlistProduct[]> {
  const safeIds = [...new Set(ids)].filter(id => /^gid:\/\/shopify\/Product\/\d+$/.test(id)).slice(0, 50);
  if (!safeIds.length) return [];
  const config = await getStorefrontConfig();
  const endpoint = `https://${config.domain}/api/${config.apiVersion}/graphql.json`;
  let lastAuthStatus: number | null = null;

  for (const candidate of config.tokens) {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', [candidate.header]: candidate.token },
      body: JSON.stringify({ query: WISHLIST_PRODUCTS_QUERY, variables: { ids: safeIds } }),
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 401 || response.status === 403) {
      lastAuthStatus = response.status;
      continue;
    }
    if (!response.ok) throw new Error(`Shopify wishlist lookup failed (${response.status}).`);
    const payload = await response.json() as ShopifyWishlistProductsResponse;
    if (payload.errors?.length) {
      if (payload.errors.some(item => /access denied|unauthorized|forbidden/i.test(item.message ?? ''))) {
        lastAuthStatus = 403;
        continue;
      }
      throw new Error('Shopify returned a wishlist product lookup error.');
    }
    if (!payload.data?.nodes) throw new Error('Shopify returned an incomplete wishlist product response.');
    return payload.data.nodes.filter((product): product is NonNullable<typeof product> => Boolean(product)).map(product => ({
      id: product.id,
      title: product.title,
      handle: product.handle,
      imageUrl: product.featuredImage?.url ?? null,
      imageAlt: product.featuredImage?.altText ?? null,
    }));
  }

  const publicResponse = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: WISHLIST_PRODUCTS_QUERY, variables: { ids: safeIds } }),
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
  });
  if (publicResponse.ok) {
    const publicPayload = await publicResponse.json() as ShopifyWishlistProductsResponse;
    if (publicPayload.errors?.length) throw new Error('Shopify tokenless wishlist lookup returned a GraphQL error.');
    if (!publicPayload.data?.nodes) throw new Error('Shopify returned an incomplete wishlist product response.');
    return publicPayload.data.nodes.filter((product): product is NonNullable<typeof product> => Boolean(product)).map(product => ({
      id: product.id, title: product.title, handle: product.handle,
      imageUrl: product.featuredImage?.url ?? null, imageAlt: product.featuredImage?.altText ?? null,
    }));
  }
  if (!allowAdminFallback) throw new Error(`Shopify tokenless wishlist lookup failed (${publicResponse.status}).`);

  const adminApiOrigin = (await runtimeEnv('VENDRAHUB_ADMIN_API_URL')) ?? 'https://vendrahub.vendrahub.workers.dev';
  const adminCatalogUrl = new URL('/api/public/products', adminApiOrigin);
  adminCatalogUrl.searchParams.set('ids', safeIds.join(','));
  const adminResponse = await fetch(adminCatalogUrl, { method: 'GET', headers: { Accept: 'application/json' }, cache: 'no-store', signal: AbortSignal.timeout(15_000) });
  if (!adminResponse.ok) throw new Error(`Shopify wishlist lookup failed through Storefront API (${lastAuthStatus ?? 'not configured'}) and Admin catalog fallback (${adminResponse.status}).`);
  const adminPayload = await adminResponse.json() as { products?: ShopifyWishlistProduct[] };
  return adminPayload.products ?? [];
}
