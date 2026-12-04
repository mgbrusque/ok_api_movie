import { afterEach, describe, expect, it, vi } from 'vitest';
import { nativePlayback } from './webos';

afterEach(() => vi.unstubAllGlobals());

describe('local webOS video resolution', () => {
  it('leaves ordinary browsers on the public backend', () => {
    vi.stubGlobal('window', {});
    expect(nativePlayback('123', new AbortController().signal)).toBeNull();
  });
  it('calls only the dedicated video service with the browser identity', async () => {
    let callback: (raw: string) => void = () => {};
    const call = vi.fn(); const cancel = vi.fn();
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Web0S; Linux/SmartTV)' });
    vi.stubGlobal('window', { setTimeout, clearTimeout, PalmServiceBridge: class {
      call = call; cancel = cancel;
      set onservicecallback(fn: (raw: string) => void) { callback = fn; }
    } });
    const pending = nativePlayback('123', new AbortController().signal);
    expect(call).toHaveBeenCalledWith('luna://com.miseriaflix.tv.service/resolve', JSON.stringify({ videoId: '123', userAgent: navigator.userAgent }));
    callback(JSON.stringify({ returnValue: true, sources: [], embedUrl: 'https://ok.ru/videoembed/123' }));
    await expect(pending).resolves.toMatchObject({ sources: [] });
    expect(cancel).toHaveBeenCalledOnce();
  });
  it('cancels outstanding work when the player is closed', async () => {
    const cancel = vi.fn();
    vi.stubGlobal('navigator', { userAgent: 'Web0S' });
    vi.stubGlobal('window', { setTimeout, clearTimeout, PalmServiceBridge: class {
      onservicecallback = () => {}; call = vi.fn(); cancel = cancel;
    } });
    const abort = new AbortController();
    const pending = nativePlayback('123', abort.signal);
    abort.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(cancel).toHaveBeenCalledOnce();
  });
});
