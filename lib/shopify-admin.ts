type ShopifyTokenResponse = {
  access_token?: string;
  expires_in?: number;
  scope?: string;
  error?: string;
  error_description?: string;
};

type ShopifyGraphqlResponse<T> = {
  data?: T;
  errors?: unknown;
};

export function safeProviderMessage(value: unknown): string {
  return String(value ?? 'Unknown provider error')
    .replace(/(shpat_|shpca_|shppa_|shpss_)[A-Za-z0-9_-]+/g, '[REDACTED_TOKEN]')
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, '$1[REDACTED]')
    .replace(/[\r\n]+/g, ' ')
    .slice(0, 240);
}

function formatGraphqlErrors(errors: unknown): string[] {
  if (errors == null) return [];
  const entries = Array.isArray(errors) ? errors : [errors];
  return entries.map((entry: unknown) => {
    if (typeof entry === 'string') return safeProviderMessage(entry);
    if (entry && typeof entry === 'object') {
      const value = entry as { message?: unknown; extensions?: { code?: unknown } };
      const code = typeof value.extensions?.code === 'string' ? '[' + value.extensions.code + '] ' : '';
      return code + safeProviderMessage(value.message ?? JSON.stringify(entry));
    }
    return safeProviderMessage(entry);
  });
}

let cachedToken: { value: string; expiresAt: number; domain: string } | null = null;

async function runtimeEnv(name: string): Promise<string | undefined> {
  try {
    const { env } = await import("cloudflare:workers");
    return (env as unknown as Record<string, string | undefined>)[name];
  } catch {
    return process.env[name];
  }
}

async function firstConfigured(...names: string[]): Promise<string | undefined> {
  const values = await Promise.all(names.map(runtimeEnv));
  return values.find(value => typeof value === 'string' && value.trim().length > 0)?.trim();
}

async function getShopifyConfig() {
  const [clientId, clientSecret, configuredDomain] = await Promise.all([
    firstConfigured("Shopify_client_ID_v2", "SHOPIFY_ADMIN_CLIENT_ID", "SHOPIFY_CLIENT_ID"),
    firstConfigured("Shopify_Cline_secret_V2", "SHOPIFY_ADMIN_CLIENT_SECRET", "SHOPIFY_CLIENT_SECRET"),
    firstConfigured("SHOPIFY_STORE_ADMIN_DOMAIN", "SHOPIFY_STORE_DOMAIN"),
  ]);
  const domain = (configuredDomain ?? "").replace(/^https?:\/\//i, "").split("/")[0].toLowerCase();
  if (!domain || !/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(domain)) {
    throw new Error("Shopify admin store domain is missing or invalid. Set SHOPIFY_STORE_ADMIN_DOMAIN to the connected store's myshopify.com domain.");
  }
  return { domain, clientId, clientSecret };
}

export async function getShopifyAdminAccessToken(forceClientCredentials = false): Promise<string> {
  const { domain, clientId, clientSecret } = await getShopifyConfig();
  const staticToken = await firstConfigured(
    "SHOPIFY_ADMIN_API_ACCESS_TOKEN",
    "SHOPIFY_ADMIN_API_TOKEN",
    "SHOPIFY_ADMIN_ACCESS_TOKEN",
  );

  // Reuse a previously exchanged token while it remains valid. Otherwise try the
  // configured static token first, then allow callers to force client-credentials
  // exchange when Shopify rejects that static token.
  if (!forceClientCredentials && cachedToken && cachedToken.domain === domain && cachedToken.expiresAt > Date.now() + 60_000) return cachedToken.value;
  if (staticToken && !forceClientCredentials) return staticToken;

  if (clientId && clientSecret) {
    const response = await fetch(`https://${domain}/admin/oauth/access_token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, grant_type: "client_credentials" }),
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });

    const payload = (await response.json().catch(() => ({}))) as ShopifyTokenResponse;
    if (!response.ok) {
      const errorCode = typeof payload.error === "string" ? payload.error : "unknown";
      const errorDetail = typeof payload.error_description === "string"
        ? safeProviderMessage(payload.error_description)
        : "";
      throw new Error(
        `Shopify Admin token exchange failed (${response.status}): ${errorCode}` +
        (errorDetail ? ` — ${errorDetail}` : "") +
        "."
      );
    }
    if (!payload.access_token) throw new Error("Shopify did not return an Admin API access token.");

    const lifetime = Math.max(60, Number(payload.expires_in ?? 86_399));
    cachedToken = { value: payload.access_token, expiresAt: Date.now() + lifetime * 1000, domain };
    return cachedToken.value;
  }

  throw new Error("Shopify Admin credentials are missing. Configure SHOPIFY_STORE_ADMIN_DOMAIN and SHOPIFY_ADMIN_ACCESS_TOKEN, or the matching SHOPIFY_CLIENT_ID/SHOPIFY_CLIENT_SECRET pair.");
}

export async function shopifyAdminGraphql<T>(query: string, variables?: Record<string, unknown>): Promise<T> {
  const [{ domain }, token, configuredVersion] = await Promise.all([
    getShopifyConfig(),
    getShopifyAdminAccessToken(),
    firstConfigured("SHOPIFY_ADMIN_API_VERSION", "SHOPIFY_API_VERSION"),
  ]);
  const version = configuredVersion ?? "2026-10";
  const endpoint = `https://${domain}/admin/api/${version}/graphql.json`;
  const sendQuery = (accessToken: string) => fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": accessToken },
    body: JSON.stringify({ query, variables }),
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });

  let response = await sendQuery(token);
  // Cloudflare may still hold a revoked or copied-from-another-app static token.
  // On authentication/authorization failure, retry once with the configured app's
  // client-credentials token. A successful exchange is cached for later requests.
  if (response.status === 401 || response.status === 403) {
    const clientCredentialsToken = await getShopifyAdminAccessToken(true);
    if (clientCredentialsToken !== token) response = await sendQuery(clientCredentialsToken);
  }

  const rawBody = await response.text();
  let payload: ShopifyGraphqlResponse<T> = {};
  try { payload = JSON.parse(rawBody) as ShopifyGraphqlResponse<T>; } catch { /* sanitized below */ }
  const providerErrors = formatGraphqlErrors(payload.errors);
  if (!response.ok) {
    const bodyMessage = providerErrors.length ? providerErrors.join("; ") : safeProviderMessage(rawBody || response.statusText);
    throw new Error("Shopify Admin GraphQL HTTP " + response.status + ": " + bodyMessage);
  }
  if (providerErrors.length || !payload.data) {
    throw new Error("Shopify Admin GraphQL returned an error" +
      (providerErrors.length ? ": " + providerErrors.join("; ") : " (empty data response)") + ".");
  }
  return payload.data;
}
