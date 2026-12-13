'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useVendraCart } from '@/components/storefront/cart-provider';

export default function AddToCartButton({
  product,
  available,
}: {
  product: {
    id: string;
    handle: string;
    title: string;
    imageUrl: string | null;
    price: string;
    currencyCode: string;
    variantId: string | null;
    variants?: Array<{ id: string; title: string; availableForSale: boolean; price: string; currencyCode: string }>;
  };
  available: boolean;
}) {
  const { addItem } = useVendraCart();
  const [added, setAdded] = useState(false);

  // A listing card must not silently choose a size/colour for the customer.
  if ((product.variants?.length ?? 0) > 1) {
    return <Link className="vh-button vh-button-dark" href={`/customer/products/${encodeURIComponent(product.handle)}`}>Choose options</Link>;
  }

  function add() {
    if (!product.variantId || !available) return;
    const variant = product.variants?.[0];
    addItem({
      variantId: variant?.id ?? product.variantId,
      productId: product.id,
      handle: product.handle,
      title: product.title + (variant?.title && variant.title !== 'Default Title' ? ' — ' + variant.title : ''),
      imageUrl: product.imageUrl,
      price: variant?.price ?? product.price,
      currencyCode: variant?.currencyCode ?? product.currencyCode,
    });
    setAdded(true);
    window.setTimeout(() => setAdded(false), 1800);
  }

  return (
    <button type="button" className="vh-button vh-button-dark" onClick={add} disabled={!product.variantId || !available}>
      {added ? 'Added to bag ✓' : available && product.variantId ? 'Add to bag' : 'Unavailable'}
    </button>
  );
}
