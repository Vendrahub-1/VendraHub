'use client';

import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { createClient } from '@/lib/supabase/client';

type WishlistContextValue = { savedIds: string[]; ready: boolean; toggle: (productId: string) => Promise<void> };
const WishlistContext = createContext<WishlistContextValue | null>(null);

export function WishlistProvider({ children }: { children: React.ReactNode }) {
  const [savedIds, setSavedIds] = useState<string[]>([]);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;
    const supabase = createClient();

    async function refresh() {
      try {
        const response = await fetch('/api/customer/wishlist', { cache: 'no-store' });
        if (response.status === 401) {
          if (active) setSavedIds([]);
          return;
        }
        if (!response.ok) throw new Error('Could not refresh wishlist.');
        const data = await response.json();
        if (active) setSavedIds((data.items ?? []).map((item: { shopify_product_gid: string }) => item.shopify_product_gid));
      } catch {
        // Keep the current in-memory list if the network is temporarily unavailable.
      } finally {
        if (active) setReady(true);
      }
    }

    void refresh();
    const { data: { subscription } } = supabase.auth.onAuthStateChange(event => {
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT' || event === 'TOKEN_REFRESHED') void refresh();
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  async function toggle(productId: string) {
    const saved = savedIds.includes(productId);
    const response = saved
      ? await fetch('/api/customer/wishlist?product=' + encodeURIComponent(productId), { method: 'DELETE' })
      : await fetch('/api/customer/wishlist', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ shopify_product_gid: productId }) });
    const data = await response.json();
    if (!response.ok) {
      if (response.status === 401 && typeof window !== 'undefined') {
        window.location.assign('/customer/login?next=' + encodeURIComponent(window.location.pathname));
      }
      throw new Error(data.error || (response.status === 401 ? 'Sign in to save products.' : 'Could not update your wishlist.'));
    }
    setSavedIds(current => saved ? current.filter(id => id !== productId) : [...current, productId]);
  }

  const value = useMemo(() => ({ savedIds, ready, toggle }), [savedIds, ready]);
  return <WishlistContext.Provider value={value}>{children}</WishlistContext.Provider>;
}

export function useWishlist() {
  const value = useContext(WishlistContext);
  if (!value) throw new Error('useWishlist must be used inside WishlistProvider.');
  return value;
}
