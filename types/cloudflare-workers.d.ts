declare module "cloudflare:workers" {
  /**
   * Runtime bindings injected by the Cloudflare Workers environment.
   * Values are validated and narrowed by the application at their use sites.
   */
  export const env: Record<string, unknown>;
}
