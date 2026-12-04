import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};
function json(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}
function authorized(req: Request) {
  const header = req.headers.get("Authorization") ?? "";
  const token = header.replace(/^Bearer\s+/i, "");
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  try {
    const encoded = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const claims = JSON.parse(atob(encoded + "=".repeat((4 - encoded.length % 4) % 4)));
    const verified = claims.email_verified === true || claims.email_verified === "true";
    return String(claims.email ?? "").toLowerCase() === "vendrahub@hotmail.com"
      && verified
      && claims.aal === "aal2";
  } catch { return false; }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "GET") return json({ ok: false, error: "method_not_allowed" }, 405);
  if (!authorized(req)) return json({ ok: false, connected: false, error: "admin_mfa_required" }, 403);
  const domain = Deno.env.get("SHOPIFY_STORE_DOMAIN")?.trim() ?? "";
  const staticToken = Deno.env.get("SHOPIFY_ADMIN_ACCESS_TOKEN")?.trim();
  const clientId = Deno.env.get("SHOPIFY_CLIENT_ID")?.trim() || Deno.env.get("SHOPIFY_ADMIN_CLIENT_ID")?.trim();
  const clientSecret = Deno.env.get("SHOPIFY_CLIENT_SECRET")?.trim() || Deno.env.get("SHOPIFY_ADMIN_CLIENT_SECRET")?.trim();
  const normalizedDomain = domain.replace(/^https?:\/\//, "").split("/")[0].toLowerCase();
  if (!normalizedDomain || !/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(normalizedDomain)) {
    return json({ ok: false, connected: false, error: "invalid_store_domain" }, 400);
  }
  if (!staticToken && (!clientId || !clientSecret)) return json({
    ok: false, connected: false, error: "missing_shopify_credentials",
    required_secrets: ["SHOPIFY_CLIENT_ID", "SHOPIFY_CLIENT_SECRET"],
  }, 503);
  let accessToken = staticToken ?? "";
  try {
    if (clientId && clientSecret) {
      const tokenResponse = await fetch(`https://${normalizedDomain}/admin/oauth/access_token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
        body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, grant_type: "client_credentials" }),
        signal: AbortSignal.timeout(15000),
      });
      const tokenPayload = await tokenResponse.json().catch(() => ({}));
      if (!tokenResponse.ok || typeof tokenPayload?.access_token !== "string") {
        return json({ ok: false, connected: false, error: "shopify_token_exchange_failed", provider_status: tokenResponse.status }, 503);
      }
      accessToken = tokenPayload.access_token;
    }
    const response = await fetch(`https://${normalizedDomain}/admin/api/2026-10/graphql.json`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": accessToken },
      body: JSON.stringify({ query: "query VerifyShopConnection { shop { name myshopifyDomain } }" }),
      signal: AbortSignal.timeout(15000),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || payload?.errors?.length || !payload?.data?.shop?.myshopifyDomain) {
      return json({ ok: false, connected: false, error: response.status === 401 || response.status === 403 ? "shopify_token_rejected_or_scope_missing" : "shopify_api_error", provider_status: response.status }, 502);
    }
    return json({
      ok: true, connected: true, provider: "shopify",
      shop_name: payload.data.shop.name,
      myshopify_domain: payload.data.shop.myshopifyDomain,
      api_version: "2026-10",
      tested_operation: "read_shop_identity",
      write_operations_performed: false,
    });
  } catch {
    return json({ ok: false, connected: false, error: "provider_unreachable" }, 502);
  }
});