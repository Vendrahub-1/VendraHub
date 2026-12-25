'use client';

import { useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from '@/lib/supabase/config';

type CheckResult = {
  ok?: boolean;
  error?: string;
  checked_at?: string;
  secrets?: Record<string, boolean>;
  paystack_key_mode?: string;
  paystack_api_check?: string;
  values_exposed?: boolean;
};

const ADMIN_WORKER_URL = 'https://vendrahub.vendrahub.workers.dev/admin';
const CUSTOMER_WORKER_URL = 'https://vendrahub-customer.vendrahub.workers.dev';
const paystackSecrets = ['PAYSTACK_PUBLIC_KEY', 'PAYSTACK_SECRET_KEY'] as const;

function providerReady(secrets: Record<string, boolean>, pattern: RegExp) {
  const keys = Object.keys(secrets).filter(name => pattern.test(name));
  return keys.length > 0 && keys.every(name => Boolean(secrets[name]));
}

export default function PaystackConnectionCheck() {
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<CheckResult | null>(null);
  const [error, setError] = useState('');

  async function runCheck() {
    setChecking(true);
    setError('');
    setResult(null);
    try {
      const supabase = createClient();
      const [{ data: { user }, error: userError }, { data: { session }, error: sessionError }, { data: assurance, error: assuranceError }] = await Promise.all([
        supabase.auth.getUser(),
        supabase.auth.getSession(),
        supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
      ]);

      if (userError || sessionError || assuranceError || !user || !session?.access_token) {
        throw new Error('Your secure administrator session could not be verified. Sign in again and retry.');
      }
      if (!user.email_confirmed_at) {
        throw new Error('Verify the administrator email address before running this check.');
      }
      if (assurance?.currentLevel !== 'aal2') {
        throw new Error('Complete authenticator MFA before running platform checks.');
      }

      const response = await fetch(`${SUPABASE_URL}/functions/v1/integration-config-check`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          apikey: SUPABASE_PUBLISHABLE_KEY,
          Accept: 'application/json',
          'Cache-Control': 'no-store',
        },
        cache: 'no-store',
      });
      const payload = await response.json().catch(() => ({})) as CheckResult;
      if (!response.ok || payload.ok !== true) {
        const messages: Record<string, string> = {
          admin_aal2_required: 'The function requires the verified owner account and authenticator MFA.',
          admin_not_allowlisted: 'This owner account is not enabled in the Supabase admin allowlist.',
          unauthorized: 'The Supabase session was rejected. Sign in again and retry.',
          supabase_admin_environment_unavailable: 'Supabase server-side admin configuration is incomplete.',
          admin_allowlist_check_failed: 'Supabase could not verify the owner allowlist.',
          admin_allowlist_check_unavailable: 'The owner allowlist service is temporarily unavailable.',
        };
        throw new Error(messages[payload.error ?? ''] ?? `Platform check failed (HTTP ${response.status}).`);
      }
      setResult(payload);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Platform connection check failed.');
    } finally {
      setChecking(false);
    }
  }

  const secrets = result?.secrets ?? {};
  const bothKeysPresent = Boolean(secrets.PAYSTACK_PUBLIC_KEY && secrets.PAYSTACK_SECRET_KEY);
  const testAccepted = result?.paystack_key_mode === 'test' && result?.paystack_api_check === 'test_key_accepted';
  const liveKeysPresent = result?.paystack_key_mode === 'live' && bothKeysPresent;
  const shopifyReady = providerReady(secrets, /SHOPIFY/i);
  const cjReady = providerReady(secrets, /CJ(DROPSHIPPING)?/i);
  const printfulReady = providerReady(secrets, /PRINTFUL/i);

  return (
    <section className="admin-card" aria-labelledby="platform-launch-title" style={{ marginBottom: '1rem' }}>
      <div className="card-heading">
        <div>
          <h3 id="platform-launch-title">Platform connections &amp; launch readiness</h3>
          <p>Run the protected integration check before testing customer journeys. Secret values are never returned to this screen.</p>
        </div>
        <span className={testAccepted ? 'state' : 'state state-paused'}>{testAccepted ? 'Test API accepted' : 'Launch checks pending'}</span>
      </div>

      <div className="admin-settings-check-results">
        <ul className="readiness-list">
          <li><span>Admin Worker</span><a href={ADMIN_WORKER_URL} target="_blank" rel="noreferrer">Open admin ↗</a></li>
          <li><span>Customer storefront Worker</span><a href={CUSTOMER_WORKER_URL} target="_blank" rel="noreferrer">Open storefront ↗</a></li>
        </ul>
      </div>

      {error && <p className="admin-products-error" role="alert">{error}</p>}
      <button className="admin-products-primary" type="button" onClick={runCheck} disabled={checking}>
        {checking ? 'Checking platform connections…' : 'Run platform connection check'}
      </button>

      {result && (
        <div className="admin-settings-check-results" aria-live="polite" style={{ marginTop: '1rem' }}>
          <h4>Integration configuration</h4>
          <ul className="readiness-list">
            <li><span>Shopify credentials</span><b className={shopifyReady ? 'state' : 'state state-warning'}>{shopifyReady ? 'Present' : 'Incomplete / not reported'}</b></li>
            <li><span>CJdropshipping credentials</span><b className={cjReady ? 'state' : 'state state-warning'}>{cjReady ? 'Present' : 'Incomplete / not reported'}</b></li>
            <li><span>Printful credentials</span><b className={printfulReady ? 'state' : 'state state-warning'}>{printfulReady ? 'Present' : 'Incomplete / not reported'}</b></li>
            {paystackSecrets.map(name => (
              <li key={name}>
                <span>{name === 'PAYSTACK_PUBLIC_KEY' ? 'Paystack public key' : 'Paystack secret key'}</span>
                <b className={secrets[name] ? 'state' : 'state state-warning'}>{secrets[name] ? 'Present' : 'Missing'}</b>
              </li>
            ))}
            <li><span>Paystack key mode</span><b className={result.paystack_key_mode === 'test' || result.paystack_key_mode === 'live' ? 'state' : 'state state-warning'}>{result.paystack_key_mode ?? 'Unknown'}</b></li>
            <li><span>Paystack API authentication</span><b className={testAccepted ? 'state' : 'state state-warning'}>{result.paystack_api_check ?? 'Not verified'}</b></li>
            <li><span>Secret values exposed to browser</span><b className={result.values_exposed === false ? 'state' : 'state state-warning'}>{result.values_exposed === false ? 'No' : 'Unexpected response'}</b></li>
          </ul>
          {!bothKeysPresent && <p className="admin-products-footnote">Add both Paystack keys in Supabase Edge Function Secrets, then run this check again.</p>}
          {testAccepted && <p className="admin-products-notice" role="status">Paystack accepted the test secret key. This confirms API authentication only; it does not create a charge, verify checkout completion, or create an order.</p>}
          {liveKeysPresent && <p className="admin-products-footnote">Live keys are present, but this is not a live transaction test and does not prove that the customer checkout and order reconciliation are ready.</p>}
          {result.checked_at && <p className="admin-products-footnote">Checked {new Date(result.checked_at).toLocaleString()}</p>}
        </div>
      )}

      <div className="admin-card" style={{ marginTop: '1rem', padding: '1rem', border: '1px solid var(--admin-border, #ddd)' }}>
        <div className="card-heading">
          <div>
            <h4>Live sales mode</h4>
            <p>Real customer payments stay locked until a complete Paystack checkout, verified webhook, order reconciliation and refund path have passed end-to-end tests.</p>
          </div>
          <span className="state state-paused">Not ready to activate</span>
        </div>
        <button className="admin-products-primary" type="button" disabled title="Live mode is locked until the end-to-end payment workflow is implemented and verified">
          Live mode locked — complete checkout verification first
        </button>
        <p className="admin-products-footnote">The current checkout API creates a Shopify-hosted checkout. It does not yet initiate a Paystack payment. Do not advertise or accept live Paystack payments until that workflow is implemented and tested.</p>
      </div>
    </section>
  );
}
