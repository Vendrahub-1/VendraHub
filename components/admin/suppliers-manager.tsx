'use client';

import { useCallback, useEffect, useState } from 'react';

type ConnectionState = {
  checked: boolean;
  loading: boolean;
  connected: boolean;
  detail: string;
  error: string;
};

const initial: ConnectionState = {
  checked: false,
  loading: false,
  connected: false,
  detail: '',
  error: '',
};

const providers = [
  { id: 'cj', name: 'CJ Dropshipping', description: 'Product sourcing, live inventory, shipping quotes and fulfilment.', endpoint: '/api/admin/suppliers/cj/connection' },
  { id: 'printful', name: 'Printful', description: 'Print-on-demand products and fulfilment for supported apparel and lifestyle items.', endpoint: '/api/admin/suppliers/printful/connection' },
] as const;

export default function SuppliersManager() {
  const [states, setStates] = useState<Record<string, ConnectionState>>({
    cj: initial,
    printful: initial,
  });

  const check = useCallback(async (id: 'cj' | 'printful') => {
    const provider = providers.find(item => item.id === id)!;
    setStates(current => ({ ...current, [id]: { ...current[id], loading: true, error: '' } }));
    try {
      const response = await fetch(provider.endpoint, { cache: 'no-store' });
      const payload = await response.json() as {
        connected?: boolean;
        sandbox?: boolean | null;
        store?: { id?: number; name?: string; type?: string | null };
        error?: string;
      };
      if (!response.ok || payload.connected !== true) {
        throw new Error(payload.error || 'The provider did not confirm a connection.');
      }
      const detail = id === 'cj'
        ? (payload.sandbox === true ? 'Connected · sandbox account' : payload.sandbox === false ? 'Connected · live account' : 'Connected · account verified')
        : `Connected · ${payload.store?.name || 'Printful store'}`;
      setStates(current => ({ ...current, [id]: { checked: true, loading: false, connected: true, detail, error: '' } }));
    } catch (error) {
      setStates(current => ({
        ...current,
        [id]: {
          checked: true,
          loading: false,
          connected: false,
          detail: '',
          error: error instanceof Error ? error.message : 'Connection check failed.',
        },
      }));
    }
  }, []);

  useEffect(() => {
    void check('cj');
    void check('printful');
  }, [check]);

  return (
    <section className="admin-card admin-settings-card" style={{ marginBottom: '1rem' }}>
      <div className="card-heading">
        <div>
          <h3>Supplier connections</h3>
          <p>Read-only connection checks. No products are imported, no orders are placed and no supplier is charged by these checks.</p>
        </div>
        <span className="state">Live checks</span>
      </div>
      <div className="admin-metrics">
        {providers.map(provider => {
          const state = states[provider.id];
          return (
            <article className="metric-card" key={provider.id}>
              <span>{provider.name}</span>
              <strong>{state.loading ? 'Checking…' : state.connected ? 'Connected' : state.checked ? 'Not connected' : 'Not checked'}</strong>
              <small>{provider.description}</small>
              {state.detail && <small>{state.detail}</small>}
              {state.error && <small role="status">{state.error}</small>}
              <button className="admin-products-primary" type="button" disabled={state.loading} onClick={() => void check(provider.id)}>
                {state.loading ? 'Checking…' : 'Check connection'}
              </button>
            </article>
          );
        })}
      </div>
      <div className="admin-empty" style={{ marginTop: '1rem' }}>
        <strong>Other supplier connectors</strong>
        <p>DSers and Syncee do not yet have active API integrations configured in this Worker. They are not marked connected.</p>
      </div>
      <p className="admin-products-footnote">CJ Dropshipping requires a server-side <code>CJ_API_KEY</code> (preferred) or <code>CJ_ACCESS_TOKEN</code> binding. Printful uses the existing server-side <code>PRINTFUL_API_TOKEN</code> binding. Secret values are never shown here.</p>
    </section>
  );
}
