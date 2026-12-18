'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

type Product = {
 id: string; title: string; handle: string; descriptionHtml: string; vendor: string; productType: string; markupPercent: number; supplierCurrency: string;
 status: 'ACTIVE' | 'DRAFT' | 'ARCHIVED'; publishedAt: string | null; onlineStorePublished: boolean; tags: string[];
 resourcePublicationsV2: { nodes: Array<{ isPublished: boolean; publication: { catalog: { title: string } | null } }> };
 featuredImage: { url: string; altText: string | null } | null;
 media: { nodes: Array<{ id: string; mediaContentType: string; status: string; preview: { image: { url: string; altText: string | null } | null } | null }> };
 options: Array<{ id: string; name: string; position: number; optionValues: Array<{ id: string; name: string }> }>;
 variants: { nodes: Array<{ id: string; title: string; price: string; sku: string | null; inventoryQuantity: number | null; availableForSale: boolean; selectedOptions: Array<{ name: string; value: string }> }> };
};
type ProductVariantForm = { id: string; title: string; price: string; sku: string };
type ProductForm = { title: string; description: string; vendor: string; productType: string; price: string; sku: string; imageUrl: string; tags: string; markupPercent: string; variants: ProductVariantForm[] };
const emptyForm: ProductForm = { title: '', description: '', vendor: 'VendraHub', productType: '', price: '', sku: '', imageUrl: '', tags: '', markupPercent: '30', variants: [] };
const statuses = ['ALL', 'ACTIVE', 'DRAFT', 'ARCHIVED'] as const;

export default function ProductsManager() {
 const [products, setProducts] = useState<Product[]>([]);
 const [currencyCode, setCurrencyCode] = useState('NGN');
 const [nextCursor, setNextCursor] = useState<string | null>(null);
 const [hasNextPage, setHasNextPage] = useState(false);
 const [loadingMore, setLoadingMore] = useState(false);
 const [query, setQuery] = useState('');
 const [status, setStatus] = useState<(typeof statuses)[number]>('ALL');
 const [loading, setLoading] = useState(true);
 const [saving, setSaving] = useState(false);
 const [syncing, setSyncing] = useState(false);
 const [error, setError] = useState('');
 const [notice, setNotice] = useState('');
 const [editing, setEditing] = useState<Product | null>(null);
 const [creating, setCreating] = useState(false);
 const [form, setForm] = useState<ProductForm>(emptyForm);
 const [optionName, setOptionName] = useState('');
 const [optionValuesText, setOptionValuesText] = useState('');
 const [variantPrice, setVariantPrice] = useState('');
 const [variantSku, setVariantSku] = useState('');
 const [variantSelections, setVariantSelections] = useState<Record<string, string>>({});
 const filterKey = `${status}:${query.trim()}`;
 const loadRequestRef = useRef(0);
 const filterKeyRef = useRef(filterKey);
 filterKeyRef.current = filterKey;

 const load = useCallback(async () => {
  const requestId = ++loadRequestRef.current;
  setLoading(true); setError('');
  try {
   const params = new URLSearchParams({ status });
   if (query.trim()) params.set('q', query.trim());
   const response = await fetch('/api/admin/products?' + params.toString(), { cache: 'no-store' });
   const data = await response.json();
   if (!response.ok) throw new Error(data.error || 'Could not load products.');
   if (requestId !== loadRequestRef.current) return;
   setProducts(data.products ?? []);
   setCurrencyCode(data.currencyCode || 'NGN');
   setNextCursor(data.pageInfo?.endCursor ?? null);
   setHasNextPage(Boolean(data.pageInfo?.hasNextPage));
  } catch (reason) { if (requestId === loadRequestRef.current) setError(reason instanceof Error ? reason.message : 'Could not load products.'); }
  finally { if (requestId === loadRequestRef.current) setLoading(false); }
 }, [query, status]);

 useEffect(() => { void load(); }, [load]);

 const loadMore = useCallback(async () => {
  if (!nextCursor || loadingMore) return;
  const requestedFilterKey = filterKey;
  setLoadingMore(true); setError('');
  try {
   const params = new URLSearchParams({ status, after: nextCursor });
   if (query.trim()) params.set('q', query.trim());
   const response = await fetch('/api/admin/products?' + params.toString(), { cache: 'no-store' });
   const data = await response.json();
   if (!response.ok) throw new Error(data.error || 'Could not load more products.');
   if (filterKeyRef.current !== requestedFilterKey) return;
   setProducts(current => [...current, ...(data.products ?? [])]);
   setNextCursor(data.pageInfo?.endCursor ?? null);
   setHasNextPage(Boolean(data.pageInfo?.hasNextPage));
  } catch (reason) {
   setError(reason instanceof Error ? reason.message : 'Could not load more products.');
  } finally {
   setLoadingMore(false);
  }
 }, [filterKey, loadingMore, nextCursor, query, status]);

 async function syncCatalogue() {
  if (syncing) return;
  setSyncing(true); setError(''); setNotice('Starting Shopify → Supabase reconciliation for products, inventory, orders, customers and fulfilments…');
  const cursors: { products: string | null; orders: string | null; customers: string | null } = { products: null, orders: null, customers: null };
  const totals = { products: 0, variants: 0, images: 0, orders: 0, customers: 0 };
  try {
   for (let batch = 0; batch < 30; batch += 1) {
    const params = new URLSearchParams({ resource: 'all', pages: '5' });
    if (cursors.products) params.set('productAfter', cursors.products);
    if (cursors.orders) params.set('orderAfter', cursors.orders);
    if (cursors.customers) params.set('customerAfter', cursors.customers);
    const response = await fetch('/api/admin/shopify/sync?' + params.toString(), { method: 'POST', cache: 'no-store' });
    const data = await response.json() as {
     success?: boolean;
     resources?: {
      products?: { synced?: number; variants?: number; images?: number; hasNextPage?: boolean; nextCursor?: string | null; error?: string };
      orders?: { synced?: number; hasNextPage?: boolean; nextCursor?: string | null; error?: string };
      customers?: { synced?: number; hasNextPage?: boolean; nextCursor?: string | null; error?: string };
     };
     message?: string;
    };
    const products = data.resources?.products, orders = data.resources?.orders, customers = data.resources?.customers;
    totals.products += Number(products?.synced ?? 0);
    totals.variants += Number(products?.variants ?? 0);
    totals.images += Number(products?.images ?? 0);
    totals.orders += Number(orders?.synced ?? 0);
    totals.customers += Number(customers?.synced ?? 0);
    const failures = [products, orders, customers].filter(item => item?.error).map(item => item?.error);
    if (!response.ok || data.success === false || failures.length) {
     throw new Error(failures.join(' | ') || data.message || 'Shopify reconciliation did not complete.');
    }
    cursors.products = products?.nextCursor ?? null;
    cursors.orders = orders?.nextCursor ?? null;
    cursors.customers = customers?.nextCursor ?? null;
    const more = Boolean(products?.hasNextPage || orders?.hasNextPage || customers?.hasNextPage);
    if (!more) {
     setNotice('Sync complete: ' + totals.products + ' products, ' + totals.variants + ' variants, ' + totals.images + ' images, ' + totals.orders + ' orders/fulfilment records and ' + totals.customers + ' customers saved to Supabase.');
     await load();
     return;
    }
    setNotice('Synchronised ' + totals.products + ' products, ' + totals.orders + ' orders and ' + totals.customers + ' customers so far…');
   }
   throw new Error('Sync stopped safely after 30 batches. Run it again to continue from the next available records.');
  } catch (reason) {
   setError(reason instanceof Error ? reason.message : 'Shopify reconciliation failed.');
   setNotice('Saved so far: ' + totals.products + ' products, ' + totals.variants + ' variants, ' + totals.images + ' images, ' + totals.orders + ' orders and ' + totals.customers + ' customers.');
   await load();
  } finally { setSyncing(false); }
 }
 const openCreate = () => { setEditing(null); setForm(emptyForm); setCreating(true); setNotice(''); };
 const openEdit = (product: Product) => {
  const variant = product.variants.nodes[0];
  setEditing(product); setCreating(false);
  setForm({ title: product.title, description: product.descriptionHtml.replace(/<[^>]*>/g, ' '), vendor: product.vendor, productType: product.productType, price: variant?.price ?? '', sku: variant?.sku ?? '', imageUrl: '', tags: product.tags.join(', '), markupPercent: String(product.markupPercent ?? 30), variants: product.variants.nodes.map(item => ({ id: item.id, title: item.title, price: item.price, sku: item.sku ?? '' })) });
  setVariantSelections(Object.fromEntries(product.options.filter(option => option.name.toLowerCase() !== 'title').map(option => [option.id, option.optionValues[0]?.name ?? ''])));
  setVariantPrice(''); setVariantSku(''); setOptionName(''); setOptionValuesText('');
  setNotice('');
 };
 const closeForm = () => { if (!saving) { setCreating(false); setEditing(null); } };
 const setField = (key: keyof ProductForm, value: string) => setForm(current => ({ ...current, [key]: value }));

 async function save(event: React.FormEvent<HTMLFormElement>) {
  event.preventDefault(); setSaving(true); setError(''); setNotice('');
  const payload = { title: form.title, description: form.description, vendor: form.vendor, productType: form.productType, price: form.price, sku: form.sku, imageUrl: form.imageUrl, markupPercent: Number(form.markupPercent), tags: form.tags.split(',').map(tag => tag.trim()).filter(Boolean), ...(editing ? { variants: form.variants.map(variant => ({ id: variant.id, price: variant.price, sku: variant.sku })) } : {}) };
  try {
   const response = await fetch(editing ? '/api/admin/products/' + encodeURIComponent(editing.id) : '/api/admin/products', { method: editing ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
   const data = await response.json();
   if (!response.ok && response.status !== 207) throw new Error(data.error || 'Could not save product.');
   setCreating(false); setEditing(null);
   setNotice(data.warning ? 'Product saved with a warning: ' + data.warning : data.message || 'Product saved.');
   await load();
  } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not save product.'); }
  finally { setSaving(false); }
 }

 async function createProductOption() {
  if (!editing) return;
  setSaving(true); setError(''); setNotice('');
  try {
   const values = optionValuesText.split(',').map(value => value.trim()).filter(Boolean);
   const response = await fetch('/api/admin/products/' + encodeURIComponent(editing.id), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'create-option', optionName, values }) });
   const data = await response.json();
   if (!response.ok) throw new Error(data.error || 'Could not create product option.');
   setNotice(data.message); setEditing(null); await load();
  } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not create product option.'); }
  finally { setSaving(false); }
 }

 async function addProductVariant() {
  if (!editing) return;
  setSaving(true); setError(''); setNotice('');
  try {
   const optionValues = editing.options.filter(option => option.name.toLowerCase() !== 'title').map(option => ({ optionId: option.id, value: variantSelections[option.id] ?? '' }));
   const response = await fetch('/api/admin/products/' + encodeURIComponent(editing.id), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'add-variant', optionValues, price: variantPrice, sku: variantSku }) });
   const data = await response.json();
   if (!response.ok) throw new Error(data.error || 'Could not add product variant.');
   setNotice(data.message); setEditing(null); await load();
  } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not add product variant.'); }
  finally { setSaving(false); }
 }

 async function publication(product: Product, action: 'publish' | 'unpublish') {
  const confirmation = action === 'publish'
   ? window.confirm('Publish “' + product.title + '” to the Shopify Online Store now? Customers may be able to purchase it.')
   : window.confirm('Unpublish “' + product.title + '” from the Shopify Online Store?');
  if (!confirmation) return;
  setError(''); setNotice('');
  try {
   const response = await fetch('/api/admin/products/' + encodeURIComponent(product.id), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }) });
   const data = await response.json();
   if (!response.ok) throw new Error(data.error || 'Publication change failed.');
   setNotice(data.message); await load();
  } catch (reason) { setError(reason instanceof Error ? reason.message : 'Publication change failed.'); }
 }

 const activeCount = useMemo(() => products.filter(product => product.onlineStorePublished).length, [products]);
 return <section className="admin-products-manager">
  <div className="admin-metrics">
   <article className="metric-card"><span>Products shown</span><strong>{products.length}</strong><small>Current Supabase result page</small></article>
   <article className="metric-card"><span>Published in results</span><strong>{activeCount}</strong><small>Admin-approved for the customer storefront</small></article>
   <article className="metric-card"><span>Hidden in storefront</span><strong>{products.filter(product => !product.onlineStorePublished).length}</strong><small>Approve publication in the admin to make visible</small></article>
   <article className="metric-card"><span>Catalogue source</span><strong>Supabase</strong><small>Synced from Shopify</small></article>
  </div>
  <div className="admin-card admin-products-toolbar">
   <div className="admin-products-filters">
    <label>Search products<input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search by product title…" /></label>
    <label>Product status<select value={status} onChange={event => setStatus(event.target.value as (typeof statuses)[number])}>{statuses.map(value => <option key={value} value={value}>{value === 'ALL' ? 'All statuses' : value}</option>)}</select></label>
   </div>
   <div className="admin-products-toolbar-actions"><button type="button" className="admin-products-secondary" onClick={() => void syncCatalogue()} disabled={syncing || loading}>{syncing ? "Synchronising…" : "Sync Shopify records to Supabase"}</button><button type="button" className="admin-products-primary" onClick={openCreate}>+ Add product</button></div>
  </div>
  {notice && <p className="admin-products-notice" role="status">{notice}</p>}
  {error && <p className="admin-products-error" role="alert">{error}</p>}
  {(creating || editing) && <form className="admin-card admin-product-form" onSubmit={save}>
   <div className="card-heading"><div><h3>{editing ? 'Edit product' : 'Add a product'}</h3><p>{editing ? 'Product edits are sent through Supabase to Shopify, then mirrored back into Supabase.' : 'New products are created in Shopify and mirrored to the central Supabase catalogue.'}</p></div><button type="button" className="admin-products-secondary" onClick={closeForm} disabled={saving}>Close</button></div>
   <div className="admin-product-form-grid">
    <label>Product title *<input required minLength={2} maxLength={255} value={form.title} onChange={event => setField('title', event.target.value)} /></label>
    <label>Vendor / brand<input maxLength={255} value={form.vendor} onChange={event => setField('vendor', event.target.value)} /></label>
    <label>Category / product type<input maxLength={255} value={form.productType} onChange={event => setField('productType', event.target.value)} /></label>
    {editing && <label>VendraHub markup (%)<input required type="number" min="30" max="40" step="1" value={form.markupPercent} onChange={event => setField('markupPercent', event.target.value)} /><small>30% default; adjustable from 30% to 40%. Applies to supplier USD cost.</small></label>}
    {!editing && <><label>Initial variant price *<input required type="number" min="0" step="0.01" value={form.price} onChange={event => setField('price', event.target.value)} /></label><label>Initial variant SKU<input maxLength={100} value={form.sku} onChange={event => setField('sku', event.target.value)} /></label></>}
    {editing && <div className="admin-product-description"><strong>Variant prices and SKUs</strong><p>Each existing variant is saved together. Shopify rejects the whole variant batch if one row is invalid.</p>{form.variants.map((variant, index) => <div key={variant.id} className="admin-product-form-grid"><label>{variant.title} — price *<input required type="number" min="0" step="0.01" value={variant.price} onChange={event => setForm(current => ({ ...current, variants: current.variants.map((item, itemIndex) => itemIndex === index ? { ...item, price: event.target.value } : item) }))} /></label><label>{variant.title} — SKU<input maxLength={100} value={variant.sku} onChange={event => setForm(current => ({ ...current, variants: current.variants.map((item, itemIndex) => itemIndex === index ? { ...item, sku: event.target.value } : item) }))} /></label></div>)}</div>}
    <label>Additional product image URL (HTTPS)<input type="url" value={form.imageUrl} onChange={event => setField('imageUrl', event.target.value)} placeholder="https://…" /></label>
    {editing && <div className="admin-product-description">
     <strong>Variant options and SKU management</strong>
     <p>Existing variants can be repriced and have SKUs updated above. Adding options may generate new variants in Shopify. Variant deletion is intentionally not exposed.</p>
     <label>New option name<input value={optionName} onChange={event => setOptionName(event.target.value)} placeholder="Size or Color" maxLength={100} /></label>
     <label>Option values (comma separated)<input value={optionValuesText} onChange={event => setOptionValuesText(event.target.value)} placeholder="Small, Medium, Large" /></label>
     <button type="button" className="admin-products-secondary" disabled={saving || !optionName.trim() || !optionValuesText.trim()} onClick={() => void createProductOption()}>Create option and generate variants</button>
     {editing.options.some(option => option.name.toLowerCase() !== 'title' && option.optionValues.length > 0) && <>
      <h4>Add a variant</h4>
      {editing.options.filter(option => option.name.toLowerCase() !== 'title').map(option => <label key={option.id}>{option.name}<select value={variantSelections[option.id] ?? ''} onChange={event => setVariantSelections(current => ({ ...current, [option.id]: event.target.value }))}>{option.optionValues.map(value => <option key={value.id} value={value.name}>{value.name}</option>)}</select></label>)}
      <label>Variant price<input type="number" min="0" step="0.01" value={variantPrice} onChange={event => setVariantPrice(event.target.value)} /></label>
      <label>Variant SKU<input maxLength={100} value={variantSku} onChange={event => setVariantSku(event.target.value)} /></label>
      <button type="button" className="admin-products-primary" disabled={saving || !variantPrice || !editing.options.some(option => option.name.toLowerCase() !== 'title')} onClick={() => void addProductVariant()}>Add variant</button>
     </>}
    </div>}
    <label className="admin-product-description">Description<textarea rows={5} maxLength={10000} value={form.description} onChange={event => setField('description', event.target.value)} /></label>
    <label>Tags (comma separated)<input value={form.tags} onChange={event => setField('tags', event.target.value)} placeholder="new, featured, clothing" /></label>
   </div>
   <div className="admin-product-form-actions"><button type="submit" className="admin-products-primary" disabled={saving}>{saving ? 'Saving…' : editing ? 'Save changes' : 'Create product'}</button></div>
  </form>}
  <section className="admin-card admin-data-panel">
   <div className="card-heading"><div><h3>Shopify product catalogue</h3><p>Manage product details and Online Store publication.</p></div><span className="muted-tag">{products.length} PRODUCTS</span></div>
   {loading ? <div className="admin-empty">Loading Shopify products…</div> : products.length === 0 ? <div className="admin-empty"><strong>No products found</strong><p>{error ? 'Resolve the connection issue above and retry.' : 'Add your first product or change the filters.'}</p><button type="button" className="admin-products-secondary" onClick={() => void load()}>Refresh</button></div> : <div className="admin-table-wrap"><table className="admin-data-table"><thead><tr><th>Product</th><th>Supplier price</th><th>VendraHub markup</th><th>Customer price</th><th>SKU</th><th>Status</th><th>Inventory</th><th>Actions</th></tr></thead><tbody>{products.map(product => { return <tr key={product.id}><td><div className="admin-product-cell">{product.featuredImage?.url && <img src={product.featuredImage.url} alt={product.featuredImage.altText ?? product.title} />}{product.media?.nodes?.filter(item => item.mediaContentType === 'IMAGE' && item.status === 'READY' && item.preview?.image?.url && item.preview.image.url !== product.featuredImage?.url).slice(0, 4).map((item, imageIndex) => <img key={item.preview!.image!.url + imageIndex} src={item.preview!.image!.url} alt={item.preview!.image!.altText ?? product.title + ' image ' + (imageIndex + 2)} />)}<div><strong>{product.title}</strong><small>{product.vendor || '—'} · {product.productType || 'Uncategorised'} · {product.variants.nodes.length} variants</small></div></div></td><td><div className="admin-product-variant-list">{product.variants.nodes.map(item => <span key={item.id}><strong>{item.title}</strong> · {new Intl.NumberFormat('en-US', { style: 'currency', currency: product.supplierCurrency || currencyCode }).format(Number(item.price))}</span>)}</div></td><td><div className="admin-product-variant-list">{product.variants.nodes.map(item => <span key={item.id}>{item.title}: {product.supplierCurrency === 'USD' ? new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(item.price) * (Number(product.markupPercent ?? 30) / 100)) + ' (' + Number(product.markupPercent ?? 30) + '%)' : 'USD cost conversion required'}</span>)}</div></td><td><div className="admin-product-variant-list">{product.variants.nodes.map(item => <span key={item.id}>{item.title}: {product.supplierCurrency === 'USD' ? new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(item.price) * (1 + Number(product.markupPercent ?? 30) / 100)) : 'Awaiting USD conversion'}</span>)}</div></td><td><div className="admin-product-variant-list">{product.variants.nodes.map(item => <span key={item.id}>{item.title}: {item.sku || '—'}</span>)}</div></td><td><span className={'admin-product-status status-' + product.status.toLowerCase()}>{product.onlineStorePublished ? 'Published to Online Store' : product.status}</span></td><td><div className="admin-product-variant-list">{product.variants.nodes.map(item => <span key={item.id}>{item.title}: {item.inventoryQuantity ?? 'Not tracked'}</span>)}</div></td><td><div className="admin-product-actions"><button type="button" className="admin-products-secondary" onClick={() => openEdit(product)}>Edit</button>{product.onlineStorePublished ? <button type="button" className="admin-products-secondary" onClick={() => void publication(product, 'unpublish')}>Unpublish</button> : <button type="button" className="admin-products-primary" onClick={() => void publication(product, 'publish')} disabled={product.status === 'ARCHIVED'}>Publish</button>}</div></td></tr>; })}</tbody></table></div>}
  </section>
  {hasNextPage && <div className="admin-products-pagination"><button type="button" className="admin-products-secondary" onClick={() => void loadMore()} disabled={loadingMore}>{loadingMore ? 'Loading…' : 'Load more Shopify products'}</button></div>}
  <p className="admin-products-footnote">Showing all variants and available product images returned by Shopify. Supplier prices remain unchanged in Shopify. Customer price = supplier USD price + VendraHub markup. NGN supplier records require a verified USD conversion before customer pricing.</p>
 </section>;
}
