async function runtimeEnv(name: string): Promise<string | undefined> {
  try {
    const { env } = await import('cloudflare:workers');
    return (env as unknown as Record<string, string | undefined>)[name];
  } catch {
    return process.env[name];
  }
}

type PrintfulStore = { id: number; name: string; type?: string; website?: string };
type PrintfulEnvelope<T> = { code?: number; result?: T; error?: { message?: string } };

async function printfulGet<T>(path: string): Promise<T> {
  const token = await runtimeEnv('PRINTFUL_API_TOKEN');
  if (!token) throw new Error('Printful API token is not configured in this Worker.');
  const response = await fetch(`https://api.printful.com${path}`, {
    method: 'GET',
    headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
    cache: 'no-store',
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) throw new Error('Printful rejected the configured token or its permissions.');
    throw new Error(`Printful API connection check failed (${response.status}).`);
  }
  const payload = await response.json() as PrintfulEnvelope<T>;
  if (payload.code !== 200 || payload.result == null) throw new Error('Printful returned an unsuccessful connection response.');
  return payload.result;
}

export async function verifyPrintfulConnection(): Promise<{ connected: true; store: { id: number; name: string; type: string | null } }> {
  let store: PrintfulStore;
  try {
    store = await printfulGet<PrintfulStore>('/store');
  } catch (error) {
    // The account-level endpoint is also supported by Printful; use it only if
    // the single-store endpoint is not available on this token.
    if (!(error instanceof Error) || !/404/.test(error.message)) throw error;
    const stores = await printfulGet<PrintfulStore[]>('/stores');
    if (!Array.isArray(stores) || stores.length === 0) throw new Error('Printful did not return an accessible store.');
    store = stores[0];
  }
  if (!Number.isInteger(store.id) || typeof store.name !== 'string' || !store.name.trim()) {
    throw new Error('Printful returned incomplete store information.');
  }
  return { connected: true, store: { id: store.id, name: store.name, type: store.type ?? null } };
}
