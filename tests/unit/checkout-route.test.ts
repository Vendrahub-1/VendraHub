import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/shopify-cart', () => ({ createShopifyCheckout: vi.fn() }));
import { createShopifyCheckout } from '@/lib/shopify-cart';
import { POST } from '@/app/api/checkout/route';

const checkout = vi.mocked(createShopifyCheckout);
const request = (body: unknown = { lines: [] }, origin = 'https://vendrahub.test') => new Request('https://vendrahub.test/api/checkout', {
  method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body),
});

describe('POST /api/checkout', () => {
  beforeEach(() => { vi.resetAllMocks(); process.env.CHECKOUT_ENABLED = 'false'; });
  it('keeps checkout disabled by default and does not call Shopify', async () => {
    const response = await POST(request());
    expect(response.status).toBe(503);
    expect(checkout).not.toHaveBeenCalled();
  });
  it('rejects missing or mismatched origins when enabled', async () => {
    process.env.CHECKOUT_ENABLED = 'true';
    const response = await POST(request({}, 'https://attacker.example'));
    expect(response.status).toBe(403);
    expect(checkout).not.toHaveBeenCalled();
  });
  it('hands valid cart lines to Shopify and returns the result', async () => {
    process.env.CHECKOUT_ENABLED = 'true';
    const result = { checkoutUrl: 'https://checkout.example/session' };
    checkout.mockResolvedValue(result as Awaited<ReturnType<typeof createShopifyCheckout>>);
    const lines = [{ merchandiseId: 'gid://shopify/ProductVariant/1', quantity: 2 }];
    const response = await POST(request({ lines }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(result);
    expect(checkout).toHaveBeenCalledWith(lines);
  });
});
