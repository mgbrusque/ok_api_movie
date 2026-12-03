import { describe, expect, it, vi } from 'vitest';
import { enterFullscreen, leaveFullscreen } from './fullscreen';

describe('fullscreen compatibility', () => {
  it('handles rejected or missing native fullscreen so the app can keep its immersive layout', async () => {
    expect(await enterFullscreen({} as HTMLElement)).toBe(false);
    expect(await enterFullscreen({ requestFullscreen: () => Promise.reject(new Error('Unavailable')) } as HTMLElement)).toBe(false);
  });
  it('supports the older WebKit method with the element as receiver', async () => {
    const request = vi.fn(function (this: unknown) { expect(this).toBe(element); });
    const element = { webkitRequestFullscreen: request } as unknown as HTMLElement;
    expect(await enterFullscreen(element)).toBe(true);
    expect(request).toHaveBeenCalledOnce();
  });
  it('does not exit an unrelated fullscreen element', async () => {
    const exit = vi.fn();
    const root = { contains: () => false } as unknown as HTMLElement;
    await leaveFullscreen(root, { fullscreenElement: {}, exitFullscreen: exit } as unknown as Document);
    expect(exit).not.toHaveBeenCalled();
    await leaveFullscreen(root, { fullscreenElement: root, exitFullscreen: exit } as unknown as Document);
    expect(exit).toHaveBeenCalledOnce();
  });
});
