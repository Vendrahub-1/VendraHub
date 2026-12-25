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

const paystackSecrets = ['PAYSTACK_PUBLIC_KEY', 'PAYSTACK_SECRET_KEY'] as const;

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
        throw new Error('Complete authenticator MFA before checking Paystack.');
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
        throw new Error(messages[payload.error ?? ''] ?? `Integration check failed (HTTP ${response.status}).`);
      }
      setResult(payload);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Paystack connection check failed.');
    } finally {
      setChecking(false);
    }
  }

  const secrets = result?.secrets ?? {};
  const bothKeysPresent = Boolean(secrets.PAYSTACK_PUBLIC_KEY && secrets.PAYSTACK_SECRET_KEY);
  const testAccepted = result?.paystack_key_mode === 'test' && result?.paystack_api_check === 'test_key_accepted';

  return (
    <section className="admin-card" aria-labelledby="paystack-check-title" style={{ marginBottom: '1rem' }}>
      <div className="card-heading">
        <div>
          <h3 id="paystack-check-title">Paystack connection verification</h3>
          <p>Run a protected server-side check of the saved Paystack keys. Secret values are never returned to this screen.</p>
        </div>
        <span className={testAccepted ? 'state' : 'state state-paused'}>{testAccepted ? 'Test key accepted' : 'Not verified'}</span>
      </div>
      {error && <p className="admin-products-error" role="alert">{error}</p>}
      <button className="admin-products-primary" type="button" onClick={runCheck} disabled={checking}>
        {checking ? 'Checking Paystack…' : 'Check Paystack Connection'}
      </button>
      {result && (
        <div className="admin-settings-check-results" aria-live="polite" style={{ marginTop: '1rem' }}>
          <ul className="readiness-list">
            {paystackSecrets.map(name => (
              <li key={name}>
                <span>{name === 'PAYSTACK_PUBLIC_KEY' ? 'Public key saved' : 'Secret key saved'}</span>
                <b className={secrets[name] ? 'state' : 'state state-warning'}>{secrets[name] ? 'Present' : 'Missing'}</b>
              </li>
            ))}
            <li><span>Key mode</span><b className={result.paystack_key_mode === 'test' ? 'state' : 'state state-warning'}>{result.paystack_key_mode ?? 'Unknown'}</b></li>
            <li><span>Paystack API response</span><b className={result.paystack_api_check === 'test_key_accepted' ? 'state' : 'state state-warning'}>{result.paystack_api_check ?? 'Not checked'}</b></li>
            <li><span>Secret values exposed</span><b className="state">{result.values_exposed === false ? 'No' : 'Unexpected response'}</b></li>
          </ul>
          {!bothKeysPresent && <p className="admin-products-footnote">Add both keys in Supabase Edge Function Secrets, then run this check again.</p>}
          {result.paystack_key_mode === 'live' && <p className="admin-products-footnote">A live key pair is present. This checker does not test live keys; keep payments paused until the approved live-payment procedure is completed.</p>}
          {testAccepted && <p className="admin-products-notice" role="status">Paystack accepted the test secret key. This verifies API authentication only; it does not create a charge or prove checkout/order completion.</p>}
          {result.checked_at && <p className="admin-products-footnote">Checked {new Date(result.checked_at).toLocaleString()}</p>}
        </div>
      )}
    </section>
  );
}
