import Image from 'next/image';
import Link from 'next/link';
import CustomerBottomNav from '@/components/storefront/customer-bottom-nav';
import { searchShopifyProducts, ShopifyConfigurationError } from '@/lib/shopify';

export const dynamic = 'force-dynamic';
type CustomerCategoriesProps = { searchParams: Promise<{ q?: string }> };

const categories = [
  { name: 'Clothing', query: 'clothing', note: 'Everyday essentials and statement pieces' },
  { name: 'Shoes', query: 'shoes', note: 'The right foundation for every look' },
  { name: 'Bags', query: 'bags', note: 'Carry your style everywhere' },
  { name: 'Accessories', query: 'accessories', note: 'Finishing touches that feel personal' },
  { name: 'Beauty', query: 'beauty', note: 'Everyday self-care and beauty finds' },
  { name: 'Lifestyle', query: 'home lifestyle', note: 'Thoughtful pieces for everyday living' },
];

export default async function CustomerCategoriesPage({ searchParams }: CustomerCategoriesProps) {
  const params = await searchParams;
  const query = typeof params.q === 'string' ? params.q.trim().slice(0, 100) : '';
  let products: Awaited<ReturnType<typeof searchShopifyProducts>> = [];
  let unavailable = false;
  try { products = await searchShopifyProducts(query, 20); }
  catch (error) { if (!(error instanceof ShopifyConfigurationError)) unavailable = true; }
  return (
    <main className="vh-store">
      <header className="vh-store-header">
        <Link href="/customer" className="vh-store-brand"><Image src="/vendrahub-logo.svg" alt="VendraHub" width={220} height={64} priority /></Link>
      </header>
      <section className="vh-secondary-hero">
        <p className="vh-overline">FIND YOUR STYLE</p><h1>Explore the<br/><em>collections.</em></h1>
        <p>Start with a category or browse everything currently available in the VendraHub store.</p>
      </section>
      <section className="vh-category-grid" aria-label="Shop categories">
        {categories.map((category,index) => <Link key={category.name} href={`/customer/categories?q=${encodeURIComponent(category.query)}#collection`} className="vh-category-tile" aria-current={query === category.query ? 'page' : undefined}>
          <span>0{index+1} / COLLECTION</span><strong>{category.name}</strong><small>{category.note}</small><b>Explore →</b>
        </Link>)}
      </section>
      <section id="collection" className="vh-collection vh-category-live">
        <div className="vh-collection-heading">
          <div><p className="vh-overline">LIVE SHOPIFY CATALOGUE</p><h2>{query ? `Results for “${query}”` : 'Available now'}</h2><p>{query ? 'Matching products from the live VendraHub catalogue.' : 'Live product information from the VendraHub store.'}</p></div>
          <form action="/customer/categories" method="get" className="vh-search">
            <label className="vh-visually-hidden" htmlFor="category-search">Search products</label>
            <input id="category-search" name="q" type="search" defaultValue={query} maxLength={100} placeholder="Search products..." />
            <button type="submit" aria-label="Search products">Search ↗</button>
          </form>
        </div>
        {query && <p><Link className="vh-back-link" href="/customer/categories#collection">← View all products</Link></p>}
        {unavailable && <div className="vh-store-message" role="status">The live catalogue is temporarily unavailable. Please try again shortly.</div>}
        {!unavailable && products.length === 0 && <div className="vh-store-message">{query ? 'No matching products were found. Try another search or browse all products.' : 'No active products are available right now.'}</div>}
        <div className="vh-product-grid">{products.map((product,index)=><article key={product.id} className="vh-product-card">
          <Link href={`/customer/products/${encodeURIComponent(product.handle)}`} className="vh-product-card-link">
            <div className="vh-product-media">{product.imageUrl?<img src={product.imageUrl} alt={product.imageAlt??product.title} loading={index<4?'eager':'lazy'}/>:<div className="vh-product-no-image">VH</div>}</div>
            <div className="vh-product-info"><h3>{product.title}</h3><strong>{new Intl.NumberFormat('en-NG',{style:'currency',currency:product.currencyCode,maximumFractionDigits:2}).format(Number(product.price))}</strong><span>View details →</span></div>
          </Link>
        </article>)}</div>
      </section>
      <CustomerBottomNav active="Categories" />
    </main>
  );
}
