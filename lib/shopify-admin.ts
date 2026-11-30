type ShopifyTokenResponse = {
  access_token?: string;
  expires_in?: number;
  scope?: string;
  error?: string;
  error_description?: string;
};

type ShopifyGraphqlResponse<T> = {
  data?: T;
  errors?: Array<{ message?: string; extensions?: { code?: string } }>;
};

function safeProviderMessage(value: unknown): string {
  return String(value ?? 'Unknown provider error')
    .replace(/(shpat_|shpca_|shppa_|shpss_)[A-Za-z0-9_-]+/g, '[REDACTED_TOKEN]')
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, '$1[REDACTED]')
    .replace(/[\r\n]+/g, ' ')
    .slice(0, 240);
}

function safeProviderMessage(value: unknown): string {
  return String(value ?? 'Unknown provider error')
    .replace(/(shpat_|shpca_|shppa_|shpss_)[A-Za-z0-9_-]+/g, '[REDACTED_TOKEN]')
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, '$1[REDACTED]')
    .replace(/[\r\n]+/g, ' ')
    .slice(0, 240);
}

let cachedToken: { value: string; expiresAt: number } | null = null;

async function runtimeEnv(name: string): Promise<string | undefined> {
  // Load Cloudflare's runtime-only module on demand. A top-level import makes
  // Next.js execute the Cloudflare module while collecting route data in CI.
  try {
    const { env } = await import("cloudflare:workers");
    return (env as unknown as Record<string, string | undefined>)[name];
  } catch {
    // Keep local Node.js development and generic Next.js build environments usable.
    return process.env[name];
  }
}

async function getShopifyConfig() {
  const [rawDomain, clientId, clientSecret] = await Promise.all([
    runtimeEnv("SHOPIFY_STORE_DOMAIN"),
    runtimeEnv("SHOPIFY_CLIENT_ID"),
    runtimeEnv("SHOPIFY_CLIENT_SECRET"),
  ]);
  const domain = rawDomain?.trim().toLowerCase();

  if (!domain || !/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(domain)) {
    throw new Error("Shopify store domain is missing or invalid.");
  }
  if (!clientId || !clientSecret) {
    throw new Error("Shopify Admin API credentials are not configured.");
  }

  return { domain, clientId, clientSecret };
}

export async function getShopifyAdminAccessToken(): Promise<string> {
  const adminAccessToken = (await runtimeEnv("SHOPIFY_ADMIN_ACCESS_TOKEN"))?.trim();
  if (adminAccessToken) return adminAccessToken;

  if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) {
    return cachedToken.value;
  }

  const { domain, clientId, clientSecret } = await getShopifyConfig();
  const response = await fetch(`https://${domain}/admin/oauth/access_token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: "client_credentials",
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });

  const payload = (await response.json().catch(() => ({}))) as ShopifyTokenResponse;
  if (!response.ok) {
    const errorCode =
      typeof payload.error === "string"
        ? payload.error
        : typeof payload.error_description === "string"
          ? payload.error_description.slice(0, 80)
          : "unknown";
    throw new Error(`Shopify Admin token exchange failed (${response.status}): ${errorCode}.`);
  }
  if (!payload.access_token) {
    throw new Error("Shopify did not return an Admin API access token.");
  }

  const lifetime = Math.max(60, Number(payload.expires_in ?? 86_399));
  cachedToken = {
    value: payload.access_token,
    expiresAt: Date.now() + lifetime * 1000,
  };

  return cachedToken.value;
}

export async function shopifyAdminGraphql<T>(
  query: string,
  variables?: Record<string, unknown>,
): Promise<T> {
  const [{ domain }, token, configuredVersion] = await Promise.all([
    getShopifyConfig(),
    getShopifyAdminAccessToken(),
    runtimeEnv("SHOPIFY_ADMIN_API_VERSION"),
  ]);
  const version = configuredVersion ?? "2026-10";

  const response = await fetch(
    `https://${domain}/admin/api/${version}/graphql.json`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Shopify-Access-Token": token,
      },
      body: JSON.stringify({ query, variables }),
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    },
  );

  const rawBody = await response.text();
  let payload: ShopifyGraphqlResponse<T> = {};
  try {
    payload = JSON.parse(rawBody) as ShopifyGraphqlResponse<T>;
  } catch {
    // Preserve a sanitized provider response when Shopify returns non-JSON.
  }

  if (!response.ok) {
    const providerErrors = (payload.errors ?? []).map(error => {
      const code = error.extensions?.code ? "[" + error.extensions.code + "] " : "";
      return code + safeProviderMessage(error.message);
    });
    const bodyMessage = providerErrors.length
      ? providerErrors.join("; ")
      : safeProviderMessage(rawBody || response.statusText);
    throw new Error("Shopify Admin GraphQL HTTP " + response.status + ": " + bodyMessage);
  }

  if (payload.errors?.length || !payload.data) {
    const messages = (payload.errors ?? []).map(error => {
      const code = error.extensions?.code ? "[" + error.extensions.code + "] " : "";
      return code + safeProviderMessage(error.message ?? "GraphQL error");
    });
    throw new Error(
      "Shopify Admin GraphQL returned an error" +
      (messages.length ? ": " + messages.join("; ") : " (empty data response)") +
      "."
    );
  }

  return payload.data;
}
