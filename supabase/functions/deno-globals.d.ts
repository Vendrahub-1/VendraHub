// Supabase Edge Functions run on Deno; this small ambient declaration lets the
// repository's Node/Next TypeScript check include the function sources safely.
declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): void;
};
