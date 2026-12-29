import { describe, expect, it } from 'vitest';
import { canTransitionOrderStatus } from '@/lib/order-lifecycle';

describe('order lifecycle transition rules', () => {
  it('allows the normal paid-to-delivered progression', () => {
    expect(canTransitionOrderStatus('pending', 'paid')).toBe(true);
    expect(canTransitionOrderStatus('paid', 'processing')).toBe(true);
    expect(canTransitionOrderStatus('processing', 'shipped')).toBe(true);
    expect(canTransitionOrderStatus('shipped', 'delivered')).toBe(true);
  });
  it('rejects invalid transitions and terminal-state changes', () => {
    expect(canTransitionOrderStatus('pending', 'shipped')).toBe(false);
    expect(canTransitionOrderStatus('cancelled', 'paid')).toBe(false);
    expect(canTransitionOrderStatus('refunded', 'processing')).toBe(false);
  });
});
