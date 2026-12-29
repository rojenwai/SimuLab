import { afterEach, describe, expect, it, vi } from 'vitest';

describe('gallery API address', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('makes no request from a production build with no API configured', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('NEXT_PUBLIC_API_URL', undefined);
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    const { gallery } = await import('../src/sim/gallery');

    await expect(gallery.list()).rejects.toThrow(/not hosted/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('still defaults to the local API in development', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('NEXT_PUBLIC_API_URL', undefined);
    const { API_BASE } = await import('../src/sim/gallery');
    expect(API_BASE).toBe('http://localhost:8000');
  });
});
