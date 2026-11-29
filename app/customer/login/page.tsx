'use client';

import { FormEvent, useEffect, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';

type AuthMode = 'signin' | 'signup' | 'forgot' | 'recovery';

export default function CustomerLoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<AuthMode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get('mode');
    if (requested === 'signup' || requested === 'recovery') setMode(requested);
  }, []);

  function callbackUrl(next: string) {
    return `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const supabase = createClient();
      const normalizedEmail = email.trim().toLowerCase();

      if (mode === 'forgot') {
        const { error: resetError } = await supabase.auth.resetPasswordForEmail(normalizedEmail, {
          redirectTo: callbackUrl('/customer/login?mode=recovery'),
        });
        if (resetError) throw resetError;
        setNotice('If an account exists for this email, a password-reset link has been sent. Check your inbox and spam folder.');
        return;
      }

      if (mode === 'recovery') {
        const { error: updateError } = await supabase.auth.updateUser({ password });
        if (updateError) throw updateError;
        setNotice('Your password has been updated. You can now sign in with your new password.');
        setPassword('');
        setMode('signin');
        return;
      }

      if (mode === 'signup') {
        const { data, error: signUpError } = await supabase.auth.signUp({
          email: normalizedEmail,
          password,
          options: {
            data: { full_name: name.trim() },
            emailRedirectTo: callbackUrl('/customer/account'),
          },
        });
        if (signUpError) throw signUpError;
        if (!data.session) {
          setNotice('Your account request was received. Check your email for the confirmation link before signing in.');
          return;
        }
        router.replace('/customer/account');
        router.refresh();
      } else {
        const { error: signInError } = await supabase.auth.signInWithPassword({
          email: normalizedEmail,
          password,
        });
        if (signInError) throw signInError;
        router.replace('/customer/account');
        router.refresh();
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Unable to complete the request.';
      setError(message.toLowerCase().includes('invalid login credentials')
        ? 'The email or password is incorrect.'
        : message);
    } finally {
      setBusy(false);
    }
  }

  const title = mode === 'signin' ? 'Welcome back'
    : mode === 'signup' ? 'Create your account'
    : mode === 'forgot' ? 'Reset your password'
    : 'Choose a new password';

  return <main className="auth-shell"><section className="auth-card">
    <Link href="/customer" className="auth-brand"><Image src="/vendrahub-logo.svg" alt="VendraHub — Shop Smart. Live Stylish." width={250} height={73} priority /></Link>
    <Link href="/customer" className="auth-back">← Back to storefront</Link>
    <p className="auth-kicker">CUSTOMER ACCOUNT</p><h1>{title}</h1>
    <p className="auth-description">Manage your VendraHub profile, saved products and support requests.</p>
    {notice && <p className="auth-description" role="status">{notice}</p>}
    {error && <p className="auth-error" role="alert">{error}</p>}
    <form className="auth-form" onSubmit={submit}>
      {mode === 'signup' && <><label htmlFor="customer-name">Full name</label><input id="customer-name" value={name} onChange={e=>setName(e.target.value)} autoComplete="name" maxLength={120} required /></>}
      {mode !== 'recovery' && <><label htmlFor="customer-email">Email</label><input id="customer-email" type="email" value={email} onChange={e=>setEmail(e.target.value)} autoComplete="email" required /></>}
      {mode !== 'forgot' && <><label htmlFor="customer-password">{mode === 'recovery' ? 'New password' : 'Password'}</label><input id="customer-password" type="password" value={password} onChange={e=>setPassword(e.target.value)} autoComplete={mode === 'signin' ? 'current-password' : 'new-password'} minLength={8} required /></>}
      <button type="submit" disabled={busy}>{busy ? 'Please wait…' : mode === 'signin' ? 'Sign in' : mode === 'signup' ? 'Create account' : mode === 'forgot' ? 'Send reset link' : 'Update password'}</button>
    </form>
    <p className="auth-footnote">
      {mode === 'signin' ? <>New to VendraHub? <button type="button" onClick={()=>{setMode('signup');setError('');setNotice('');}}>Create an account</button></>
      : mode === 'signup' ? <>Already have an account? <button type="button" onClick={()=>{setMode('signin');setError('');setNotice('');}}>Sign in</button></>
      : <> <button type="button" onClick={()=>{setMode('signin');setError('');setNotice('');}}>Back to sign in</button></>}
    </p>
    {mode === 'signin' && <p className="auth-footnote"><button type="button" onClick={()=>{setMode('forgot');setError('');setNotice('');}}>Forgot your password?</button></p>}
  </section></main>;
}
