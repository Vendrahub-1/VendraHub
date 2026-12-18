import { createClient } from '@/lib/supabase/server';

async function runtimeEnv(name: string): Promise<string | undefined> {
  try {
    const { env } = await import('cloudflare:workers');
    return (env as unknown as Record<string, string | undefined>)[name];
  } catch {
    return process.env[name];
  }
}

type CartLine = { merchandiseId: string; quantity: number };

const CART_CREATE = `
  mutation VendraHubCartCreate($input: CartInput!) {
    cartCreate(input: $input) {
      cart { id checkoutUrl }
      userErrors { field message }
    }
  }
`;

const VARIANT_STOCK_QUERY = `
  query VendraHubCartStock($ids: [ID!]!) {
    nodes(ids: $ids) {
      ... on ProductVariant {
        id
        availableForSale
        currentlyNotInStock
        quantityAvailable
      }
    }
  }
`;

export async function createShopifyCheckout(lines: CartLine[]) {
  const [apiVersion, publicToken2, publicToken, customerPrivateToken, privateToken2, privateToken, privateToken1] = await Promise.all([
    runtimeEnv('SHOPIFY_STOREFRONT_API_VERSION'),
    runtimeEnv('SHOPIFY_STOREFRONT_PUBLIC_TOKEN_2'),
    runtimeEnv('SHOPIFY_STOREFRONT_PUBLIC_TOKEN'),
    runtimeEnv('SHOPIFY_STOREFRONT_customer_PRIVATE_TOKEN'),
    runtimeEnv('SHOPIFY_STOREFRONT_PRIVATE_TOKEN_2'),
    runtimeEnv('SHOPIFY_STOREFRONT_PRIVATE_TOKEN'),
    runtimeEnv('SHOPIFY_STOREFRONT_PRIVATE_TOKEN1'),
  ]);
  // Resolve checkout against the same configured Shopify store used by the storefront and Admin API.
  const configuredDomain = ((await runtimeEnv('SHOPIFY_STORE_URI_DOMAIN')) ?? (await runtimeEnv('SHOPIFY_STORE_DOMAIN')))?.trim();
  const shopifyDomain = (configuredDomain ?? '').replace(/^https?:\/\//i, '').split('/')[0].toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(shopifyDomain)) {
    throw new Error('SHOPIFY_STORE_DOMAIN must be set to the connected Shopify store domain.');
  }
  const version = apiVersion || '2026-10';
  const tokenCandidates = [
    { token: customerPrivateToken ?? '', header: 'Shopify-Storefront-Private-Token' },
    { token: publicToken2 ?? '', header: 'X-Shopify-Storefront-Access-Token' },
    { token: publicToken ?? '', header: 'X-Shopify-Storefront-Access-Token' },
    { token: privateToken2 ?? '', header: 'Shopify-Storefront-Private-Token' },
    { token: privateToken ?? '', header: 'Shopify-Storefront-Private-Token' },
    { token: privateToken1 ?? '', header: 'Shopify-Storefront-Private-Token' },
    { token: privateToken ?? '', header: 'X-Shopify-Storefront-Access-Token' },
    { token: privateToken1 ?? '', header: 'X-Shopify-Storefront-Access-Token' },
  ].filter((candidate): candidate is { token: string; header: string } => Boolean(candidate.token));

  if (!Array.isArray(lines) || lines.length < 1 || lines.length > 50) {
    throw new Error('A cart must contain between 1 and 50 lines.');
  }
  const normalized = lines.map((line) => {
    if (!/^gid:\/\/shopify\/ProductVariant\/\d+$/.test(line.merchandiseId)) {
      throw new Error('Invalid Shopify product variant identifier.');
    }
    if (!Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 20) {
      throw new Error('Quantity must be an integer between 1 and 20.');
    }
    return { merchandiseId: line.merchandiseId, quantity: line.quantity };
  });

  // Enforce Supabase publication approval before any checkout operation.
  const supabase = await createClient();
  const { data: approvedVariants, error: approvalError } = await supabase
    .from('product_variants')
    .select('shopify_variant_gid,products!inner(status,storefront_published)')
    .in('shopify_variant_gid', normalized.map(line => line.merchandiseId))
    .eq('products.status', 'active')
    .eq('products.storefront_published', true);
  if (approvalError) throw new Error('Supabase could not verify storefront publication. Checkout was stopped.');
  const approvedIds = new Set((approvedVariants ?? []).map(item => item.shopify_variant_gid));
  if (normalized.some(line => !approvedIds.has(line.merchandiseId))) {
    throw new Error('One or more items are not approved for the VendraHub storefront. Refresh your shopping bag.');
  }

  let lastAuthStatus: number | null = null;
  // Storefront API permits public product/cart operations without a token.
  // Keep that as the final attempt if every configured token is rejected.
  for (const candidate of [...tokenCandidates, { token: '', header: '' }]) {
    const endpoint = `https://${shopifyDomain}/api/${version}/graphql.json`;
    const stockResponse = await fetch(endpoint, {
      method: 'POST',
      headers: candidate.header ? { 'Content-Type': 'application/json', [candidate.header]: candidate.token } : { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: VARIANT_STOCK_QUERY, variables: { ids: normalized.map(line => line.merchandiseId) } }),
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    });
    if (stockResponse.status === 401 || stockResponse.status === 403) {
      lastAuthStatus = stockResponse.status;
      continue;
    }
    if (!stockResponse.ok) throw new Error(`Shopify stock validation is unavailable (${stockResponse.status}).`);
    const stockPayload = await stockResponse.json() as {
      data?: { nodes?: Array<{ id: string; availableForSale: boolean; currentlyNotInStock: boolean; quantityAvailable: number | null } | null> };
      errors?: Array<{ message?: string }>;
    };
    if (stockPayload.errors?.length) {
      if (stockPayload.errors.some(item => /access denied|unauthorized|forbidden/i.test(item.message ?? ''))) {
        lastAuthStatus = 403;
        continue;
      }
      throw new Error('Shopify could not verify current stock. Checkout was stopped.');
    }
    const stockNodes = stockPayload.data?.nodes;
    if (!Array.isArray(stockNodes)) throw new Error('Shopify returned no stock verification. Checkout was stopped.');
    for (const line of normalized) {
      const stock = stockNodes.find(item => item?.id === line.merchandiseId);
      if (!stock || !stock.availableForSale || (!stock.currentlyNotInStock && (stock.quantityAvailable === null || stock.quantityAvailable < line.quantity))) {
        throw new Error('One or more items are no longer available in the requested quantity. Refresh your shopping bag and try again.');
      }
    }

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: candidate.header ? {
        'Content-Type': 'application/json',
        [candidate.header]: candidate.token,
      } : { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: CART_CREATE, variables: { input: { lines: normalized } } }),
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    });

    if (response.status === 401 || response.status === 403) {
      lastAuthStatus = response.status;
      continue;
    }
    if (!response.ok) throw new Error(`Shopify checkout service is unavailable (${response.status}).`);

    const payload = await response.json() as {
      data?: { cartCreate?: { cart?: { id: string; checkoutUrl: string }; userErrors?: Array<{ message: string }> } };
      errors?: Array<{ message?: string }>;
    };
    if (payload.errors?.length) {
      const accessDenied = payload.errors.some((item) => /access denied|unauthorized|forbidden/i.test(item.message ?? ''));
      if (accessDenied) {
        lastAuthStatus = 403;
        continue;
      }
      throw new Error('Shopify could not create the checkout cart.');
    }

    const result = payload.data?.cartCreate;
    if (result?.userErrors?.length) throw new Error(result.userErrors.map(error => error.message).join('; '));
    if (!result?.cart?.checkoutUrl) throw new Error('Shopify did not return a checkout URL.');

    const checkout = new URL(result.cart.checkoutUrl);
    if (checkout.protocol !== 'https:' || !checkout.hostname.endsWith('.myshopify.com')) {
      throw new Error('Shopify returned an unexpected checkout destination.');
    }
    return { cartId: result.cart.id, checkoutUrl: checkout.toString() };
  }

  throw new Error(`Shopify Storefront API could not verify live stock after configured-token and tokenless attempts (${lastAuthStatus ?? 'unknown'}). Checkout was stopped.`);
}
