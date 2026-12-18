import { createClient } from '@/lib/supabase/server';

export type SupabaseCatalogVariant = {
  id: string;
  title: string;
  availableForSale: boolean;
  price: string;
  currencyCode: string;
  selectedOptions: Array<{ name: string; value: string }>;
};
export type SupabaseCatalogProduct = {
  id: string;
  title: string;
  handle: string;
  description: string;
  availableForSale: boolean;
  imageUrl: string | null;
  imageAlt: string | null;
  price: string;
  currencyCode: string;
  variantId: string | null;
  variants: SupabaseCatalogVariant[];
};

type CatalogRow = {
  shopify_product_gid: string;
  title: string;
  handle: string | null;
  description: string | null;
  status: string;
  currency: string | null;
  markup_percent: number | string | null;
  shopify_payload: Record<string, unknown> | null;
  product_variants: Array<{
    shopify_variant_gid: string;
    title: string;
    price: number | string;
    currency: string | null;
    inventory_quantity: number | null;
    available_for_sale: boolean | null;
    shopify_payload: Record<string, unknown> | null;
  }> | null;
  product_images: Array<{ image_url: string; alt_text: string | null; position: number }> | null;
};

function mapProduct(row: CatalogRow): SupabaseCatalogProduct {
  const payload = row.shopify_payload ?? {};
  const rawVariants = row.product_variants ?? [];
  const markupPercent = Math.min(40, Math.max(30, Number(row.markup_percent ?? 30)));
  const variants = rawVariants.map((variant) => {
    const source = variant.shopify_payload ?? {};
    const selected = Array.isArray(source.selectedOptions) ? source.selectedOptions : [];
    return {
      id: variant.shopify_variant_gid,
      title: variant.title,
      availableForSale: variant.available_for_sale ?? (variant.inventory_quantity ?? 0) > 0,
      price: String(Number(variant.price ?? 0) * ((variant.currency ?? row.currency ?? 'USD') === 'USD' ? (1 + markupPercent / 100) : 1)),
      currencyCode: variant.currency ?? row.currency ?? 'USD',
      selectedOptions: selected.filter((item): item is { name: string; value: string } =>
        Boolean(item && typeof item === 'object' && typeof (item as {name?:unknown}).name === 'string' && typeof (item as {value?:unknown}).value === 'string')
      ),
    };
  });
  const chosen = variants.find((variant) => variant.availableForSale) ?? variants[0] ?? null;
  const images = [...(row.product_images ?? [])].sort((a,b) => a.position - b.position);
  const media = payload.media && typeof payload.media === 'object' ? (payload.media as {nodes?:Array<{preview?:{image?:{url?:string;altText?:string|null}}}>}).nodes ?? [] : [];
  const payloadFeatured = payload.featuredMedia && typeof payload.featuredMedia === 'object'
    ? (payload.featuredMedia as {image?:{url?:string;altText?:string|null}}).image : null;
  const imageUrl = images[0]?.image_url ?? payloadFeatured?.url ?? media.find(item => item.preview?.image?.url)?.preview?.image?.url ?? null;
  const imageAlt = images[0]?.alt_text ?? payloadFeatured?.altText ?? media.find(item => item.preview?.image?.url)?.preview?.image?.altText ?? row.title;
  return {
    id: row.shopify_product_gid,
    title: row.title,
    handle: row.handle ?? '',
    description: row.description ?? '',
    availableForSale: Boolean(chosen?.availableForSale ?? variants.some((variant) => variant.availableForSale)),
    imageUrl,
    imageAlt,
    price: chosen?.price ?? '0',
    currencyCode: chosen?.currencyCode ?? row.currency ?? 'USD',
    variantId: chosen?.id ?? null,
    variants,
  };
}

const CATALOG_SELECT = 'shopify_product_gid,title,handle,description,status,currency,markup_percent,shopify_payload,product_variants(shopify_variant_gid,title,price,currency,inventory_quantity,available_for_sale,shopify_payload),product_images(image_url,alt_text,position)';

export async function listSupabaseCatalogProducts(search = '', limit = 100): Promise<SupabaseCatalogProduct[]> {
  const supabase = await createClient();
  let query = supabase.from('products').select(CATALOG_SELECT)
    .eq('status', 'active').eq('storefront_published', true).order('updated_at', { ascending: false })
    .limit(Math.min(Math.max(Math.floor(limit), 1), 100));
  const term = search.trim().slice(0, 100);
  const { data, error } = await query;
  if (error) throw new Error('Supabase catalogue read failed: ' + error.message);
  const rows = (data ?? []) as unknown as CatalogRow[];
  const matches = term ? rows.filter(row => row.title.toLocaleLowerCase().includes(term.toLocaleLowerCase())) : rows;
  return matches.slice(0, limit).map(mapProduct);
}

export async function getSupabaseCatalogProductByHandle(handle: string): Promise<SupabaseCatalogProduct | null> {
  const safeHandle = handle.trim().slice(0, 255);
  if (!/^[a-zA-Z0-9][a-zA-Z0-9-]*$/.test(safeHandle)) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.from('products').select(CATALOG_SELECT)
    .eq('status', 'active').eq('storefront_published', true).eq('handle', safeHandle).maybeSingle();
  if (error) throw new Error('Supabase product detail read failed: ' + error.message);
  return data ? mapProduct(data as unknown as CatalogRow) : null;
}

export async function getSupabaseCatalogProductsByIds(ids: string[]): Promise<SupabaseCatalogProduct[]> {
  const safeIds = [...new Set(ids)].filter(id => /^gid:\/\/shopify\/Product\/\d+$/.test(id)).slice(0, 50);
  if (!safeIds.length) return [];
  const supabase = await createClient();
  const { data, error } = await supabase.from('products').select(CATALOG_SELECT)
    .eq('status', 'active').eq('storefront_published', true).in('shopify_product_gid', safeIds);
  if (error) throw new Error('Supabase wishlist product read failed: ' + error.message);
  return ((data ?? []) as unknown as CatalogRow[]).map(mapProduct);
}
