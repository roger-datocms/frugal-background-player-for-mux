import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getBandwidthEstimate, requestPreloadSlot, resetCoordinator, setBandwidthEstimate } from '../../src/coordinator.js';

beforeEach(() => {
  resetCoordinator();
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('preload queue', () => {
  it('lets one player preload at a time, closest to the viewport first', () => {
    const order: string[] = [];
    const releaseA = requestPreloadSlot(() => 500, () => order.push('a'));
    requestPreloadSlot(() => 900, () => order.push('far'));
    const releaseNear = requestPreloadSlot(() => 100, () => order.push('near'));
    expect(order).toEqual(['a']);
    releaseA();
    expect(order).toEqual(['a', 'near']);
    releaseNear();
    expect(order).toEqual(['a', 'near', 'far']);
  });

  it('ignores a second release, and lets a queued player leave', () => {
    const order: string[] = [];
    const releaseA = requestPreloadSlot(() => 1, () => order.push('a'));
    const releaseB = requestPreloadSlot(() => 2, () => order.push('b'));
    requestPreloadSlot(() => 3, () => order.push('c'));
    releaseB();
    releaseA();
    releaseA();
    expect(order).toEqual(['a', 'c']);
  });

  it('frees a slot whose player never reports back', () => {
    const order: string[] = [];
    requestPreloadSlot(() => 1, () => order.push('stuck'));
    requestPreloadSlot(() => 2, () => order.push('next'));
    vi.advanceTimersByTime(7999);
    expect(order).toEqual(['stuck']);
    vi.advanceTimersByTime(1);
    expect(order).toEqual(['stuck', 'next']);
  });
});

describe('bandwidth estimate', () => {
  it('keeps the last valid measurement', () => {
    expect(getBandwidthEstimate()).toBeNull();
    setBandwidthEstimate(2_000_000);
    setBandwidthEstimate(Number.NaN);
    setBandwidthEstimate(0);
    expect(getBandwidthEstimate()).toBe(2_000_000);
  });
});
