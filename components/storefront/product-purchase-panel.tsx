'use client';

import { useMemo, useState } from 'react';
import { useVendraCart } from '@/components/storefront/cart-provider';
import WishlistButton from '@/components/storefront/wishlist-button';

type Variant = {
  id: string;
  title: string;
  availableForSale: boolean;
  price: string;
  currencyCode: string;
  selectedOptions: Array<{ name: string; value: string }>;
};
type Product = {
  id: string;
  handle: string;
  title: string;
  imageUrl: string | null;
  price: string;
  currencyCode: string;
  variantId: string | null;
  variants: Variant[];
};

function formatPrice(amount: string, currency: string) {
  const value = Number(amount);
  if (!Number.isFinite(value)) return amount + ' ' + currency;
  return new Intl.NumberFormat('en-NG', { style: 'currency', currency, maximumFractionDigits: 2 }).format(value);
}

export default function ProductPurchasePanel({ product, checkoutEnabled = false }: { product: Product; checkoutEnabled?: boolean }) {
  const { addItem } = useVendraCart();
  const variants = product.variants ?? [];
  const initialVariant = variants.find(variant => variant.id === product.variantId)
    ?? variants.find(variant => variant.availableForSale)
    ?? variants[0]
    ?? null;
  const [selectedOptions, setSelectedOptions] = useState<Record<string, string>>(() =>
    Object.fromEntries((initialVariant?.selectedOptions ?? []).map(option => [option.name, option.value]))
  );
  const [quantity, setQuantity] = useState(1);
  const [notice, setNotice] = useState('');

  const optionGroups = useMemo(() => {
    const groups = new Map<string, string[]>();
    for (const variant of variants) {
      for (const option of variant.selectedOptions ?? []) {
        const values = groups.get(option.name) ?? [];
        if (!values.includes(option.value)) values.push(option.value);
        groups.set(option.name, values);
      }
    }
    return Array.from(groups, ([name, values]) => ({ name, values }));
  }, [variants]);

  const selected = useMemo(() => variants.find(variant =>
    optionGroups.every(group => variant.selectedOptions.some(option =>
      option.name === group.name && option.value === selectedOptions[group.name]
    ))
  ) ?? null, [variants, optionGroups, selectedOptions]);

  const selectedId = selected?.id ?? '';
  const available = Boolean(selected?.availableForSale);
  const price = selected?.price ?? product.price;
  const currency = selected?.currencyCode ?? product.currencyCode;

  function isOptionAvailable(optionName: string, optionValue: string) {
    return variants.some(variant =>
      variant.availableForSale &&
      variant.selectedOptions.some(option => option.name === optionName && option.value === optionValue) &&
      optionGroups.every(group => group.name === optionName ||
        variant.selectedOptions.some(option => option.name === group.name && option.value === selectedOptions[group.name]))
    );
  }

  function add() {
    if (!selected || !available) return;
    addItem({
      variantId: selected.id,
      productId: product.id,
      handle: product.handle,
      title: product.title + (selected.title && selected.title !== 'Default Title' ? ' — ' + selected.title : ''),
      imageUrl: product.imageUrl,
      price: selected.price,
      currencyCode: selected.currencyCode,
    }, quantity);
    setNotice('Added to your shopping bag.');
  }

  async function buyNow() {
    if (!checkoutEnabled || !selected || !available) return;
    setNotice('');
    try {
      const response = await fetch('/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lines: [{ merchandiseId: selected.id, quantity }] }),
        cache: 'no-store',
      });
      const data = await response.json();
      if (!response.ok || typeof data.checkoutUrl !== 'string') throw new Error(data.error || 'Checkout could not be started.');
      const url = new URL(data.checkoutUrl);
      if (url.protocol !== 'https:' || !url.hostname.endsWith('.myshopify.com')) throw new Error('Shopify returned an invalid checkout address.');
      window.location.assign(url.toString());
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Checkout could not be started.');
    }
  }

  return <div className="vh-product-purchase-panel">
    {optionGroups.map(group => (
      <label className="vh-variant-label" key={group.name}>
        {group.name}
        <select
          value={selectedOptions[group.name] ?? ''}
          onChange={event => {
            setSelectedOptions(current => ({ ...current, [group.name]: event.target.value }));
            setNotice('');
          }}
          aria-label={'Choose ' + group.name}
        >
          <option value="" disabled>Choose {group.name.toLowerCase()}</option>
          {group.values.map(value => (
            <option key={value} value={value} disabled={!isOptionAvailable(group.name, value)}>
              {value}{isOptionAvailable(group.name, value) ? '' : ' — Unavailable'}
            </option>
          ))}
        </select>
      </label>
    ))}
    <strong className="vh-product-detail-price">{formatPrice(price, currency)}</strong>
    {selected && !available && <p className="vh-product-action-feedback" role="status">This combination is currently sold out.</p>}
    {!selected && optionGroups.length > 0 && <p className="vh-product-action-feedback" role="status">Choose available options to see the exact price and stock status.</p>}
    <label className="vh-quantity-label">Quantity
      <input
        type="number"
        min={1}
        max={20}
        step={1}
        value={quantity}
        onChange={event => {
          const next = Number(event.target.value);
          setQuantity(Number.isFinite(next) ? Math.min(20, Math.max(1, Math.floor(next))) : 1);
        }}
      />
    </label>
    <div className="vh-product-action-row">
      <button type="button" className="vh-button vh-button-dark" onClick={add} disabled={!selected || !available}>Add to bag</button>
      <button type="button" className="vh-button vh-button-outline" onClick={buyNow} disabled={!checkoutEnabled || !selected || !available}>
        {checkoutEnabled ? 'Buy now' : 'Checkout paused during testing'}
      </button>
    </div>
    <WishlistButton productId={product.id} />
    {notice && <p className="vh-product-action-feedback" role="status">{notice}</p>}
  </div>;
}
