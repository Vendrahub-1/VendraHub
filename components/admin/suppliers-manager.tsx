'use client';

import { useCallback, useEffect, useState } from 'react';

type SupplierId = 'cj' | 'printful' | 'syncee' | 'dsers';

type ConnectionState = {
  checked: boolean;
  loading: boolean;
  connected: boolean;
  detail: string;
  error: string;
};

type SupplierRecord = {
  supplier_code: string;
  connection_status: string;
  integration_method?: string;
  last_checked_at?: string | null;
};

const initial: ConnectionState = {
  checked: false,
  loading: false,
  connected: false,
  detail: '',
  error: '',
};

const providers: Array<{
  id: SupplierId;
  name: string;
  description: string;
  appHandle: string;
  appStoreUrl: string;
  endpoint?: string;
  verification: 'live_api' | 'shopify_authorisation';
}> = [
  {
    id: 'syncee',
    name: 'Syncee',
    description: 'Fashion, clothing, footwear, bags, accessories, beauty and lifestyle products from marketplace suppliers.',
    appHandle: 'syncee-1',
    appStoreUrl: 'https://apps.shopify.com/syncee-1',
    verification: 'shopify_authorisation',
  },
  {
    id: 'cj',
    name: 'CJ Dropshipping',
    description: 'Product sourcing, supplier catalogue, live inventory, shipping quotes and fulfilment.',
    appHandle: 'cucheng',
    appStoreUrl: 'https://apps.shopify.com/cucheng',
    endpoint: '/api/admin/suppliers/cj/connection',
    verification: 'live_api',
  },
  {
    id: 'dsers',
    name: 'DSers',
    description: 'AliExpress and other marketplace sourcing, product imports, order processing and tracking synchronisation.',
    appHandle: 'dsers',
    appStoreUrl: 'https://apps.shopify.com/dsers',
    verification: 'shopify_authorisation',
  },
  {
    id: 'printful',
    name: 'Printful',
    description: 'Print-on-demand apparel, bags, footwear and lifestyle products with fulfilment.',
    appHandle: 'printful',
    appStoreUrl: 'https://apps.shopify.com/printful',
    endpoint: '/api/admin/suppliers/printful/connection',
    verification: 'live_api',
  },
];

const SHOPIFY_ADMIN = 'https://admin.shopify.com/store/cgexzb-0z';

export default function SuppliersManager() {
  const [states, setStates] = useState<Record<SupplierId, ConnectionState>>({
    cj: initial,
    printful: initial,
    syncee: initial,
    dsers: initial,
  });

  const check = useCallback(async (id: SupplierId) => {
    const provider = providers.find(item => item.id === id)!;
    setStates(current => ({
      ...current,
      [id]: { ...current[id], loading: true, error: '' },
    }));

    try {
      if (provider.verification === 'live_api' && provider.endpoint) {
        const response = await fetch(provider.endpoint, { method: 'POST', cache: 'no-store' });
        const payload = await response.json() as {
          connected?: boolean;
          sandbox?: boolean | null;
          store?: { id?: number; name?: string; type?: string | null };
          error?: string;
        };
        if (!response.ok || payload.connected !== true) {
          throw new Error(payload.error || 'The supplier did not confirm a live API connection.');
        }

        const detail = id === 'cj'
          ? (payload.sandbox === true
            ? 'CJ API authenticated · sandbox account'
            : payload.sandbox === false
              ? 'CJ API authenticated · live account'
              : 'CJ API authenticated')
          : `Printful API authenticated · ${payload.store?.name || 'store verified'}`;

        setStates(current => ({
          ...current,
          [id]: { checked: true, loading: false, connected: true, detail, error: '' },
        }));
        return;
      }

      const response = await fetch('/api/admin/dashboard', { cache: 'no-store' });
      const payload = await response.json() as { suppliers?: SupplierRecord[]; error?: string };
      if (!response.ok || !Array.isArray(payload.suppliers)) {
        throw new Error(payload.error || 'Could not read the saved Shopify app authorisation status.');
      }

      const record = payload.suppliers.find(item => item.supplier_code === id);
      const status = record?.connection_status || 'not_connected';
      const connected = status === 'connected';
      const detail = connected
        ? 'VendraHub connection record is marked connected; confirm the supplier app opens successfully'
        : status === 'pending_authorisation'
          ? 'Waiting for Shopify app authorisation to complete'
          : status === 'error'
            ? 'The last saved connection attempt reported an error'
            : 'Shopify app authorisation has not been confirmed';

      setStates(current => ({
        ...current,
        [id]: { checked: true, loading: false, connected, detail, error: '' },
      }));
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

  const checkAll = useCallback(() => {
    providers.forEach(provider => void check(provider.id));
  }, [check]);

  useEffect(() => {
    checkAll();
  }, [checkAll]);

  const connectedCount = providers.filter(provider => states[provider.id].connected).length;

  return (
    <section className="admin-card admin-settings-card" style={{ marginBottom: '1rem' }}>
      <div className="card-heading">
        <div>
          <h3>Supplier integrations</h3>
          <p>Manage supplier apps for the VendraHub Shopify store. Connection badges are based on live API checks or saved Shopify authorisation records; opening an app does not mark it connected.</p>
        </div>
        <span className="state">{connectedCount} of {providers.length} connected records</span>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '1rem' }}>
        <a className="admin-products-secondary" href={`${SHOPIFY_ADMIN}/apps`} target="_blank" rel="noopener noreferrer">Manage installed Shopify apps</a>
      </div>
      <div className="admin-metrics">
        {providers.map(provider => {
          const state = states[provider.id];
          const openUrl = `${SHOPIFY_ADMIN}/apps/${provider.appHandle}`;

          return (
            <article className="metric-card" key={provider.id}>
              <span>{provider.name}</span>
              <strong>
                {state.loading
                  ? 'Checking…'
                  : state.connected
                    ? 'Connected'
                    : state.checked
                      ? 'Not connected'
                      : 'Not checked'}
              </strong>
              <small>{provider.description}</small>
              <small>
                {provider.verification === 'live_api'
                  ? 'Verification: live supplier API authentication'
                  : 'Verification: saved VendraHub connection record; confirm installation inside Shopify'}
              </small>
              {state.detail && <small>{state.detail}</small>}
              {state.error && <small role="status">{state.error}</small>}

              <div className="admin-supplier-actions" style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.75rem' }}>
                <a
                  className="admin-products-primary"
                  href={openUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open app
                </a>
                <a
                  className="admin-products-primary"
                  href={provider.appStoreUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Install / view listing
                </a>
                <button
                  className="admin-products-primary"
                  type="button"
                  disabled={state.loading}
                  onClick={() => void check(provider.id)}
                >
                  {state.loading ? 'Checking…' : provider.verification === 'live_api' ? 'Test connection' : 'Refresh status'}
                </button>
              </div>
            </article>
          );
        })}
      </div>

      <div className="admin-empty" style={{ marginTop: '1rem' }}>
        <strong>Product import safety</strong>
        <p>Supplier products must first be reviewed for product quality, variants, stock, price and shipping to Nigeria. This screen does not import, publish, purchase or fulfil products automatically.</p>
      </div>
      <p className="admin-products-footnote">
        Target Shopify store: <code>cgexzb-0z.myshopify.com</code>. Supplier credentials remain server-side in Cloudflare. Syncee and DSers require their official Shopify app authorisation; a link or app installation alone is not proof of a completed connection.
      </p>
    </section>
  );
}
