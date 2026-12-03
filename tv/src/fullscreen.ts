type LegacyElement = HTMLElement & { webkitRequestFullscreen?: () => void | Promise<void> };
type LegacyDocument = Document & { webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => void | Promise<void> };

export function activeFullscreen(doc: Document = document): Element | null {
  return doc.fullscreenElement || (doc as LegacyDocument).webkitFullscreenElement || null;
}

export async function enterFullscreen(element: HTMLElement): Promise<boolean> {
  const request = element.requestFullscreen || (element as LegacyElement).webkitRequestFullscreen;
  if (!request) return false;
  try { await request.call(element); return true; }
  catch { return false; } // The player still fills the app viewport if native fullscreen is unavailable.
}

export async function leaveFullscreen(root: HTMLElement, doc: Document = document): Promise<void> {
  const active = activeFullscreen(doc);
  if (!active || (active !== root && !root.contains(active))) return;
  const exit = doc.exitFullscreen || (doc as LegacyDocument).webkitExitFullscreen;
  try { await exit?.call(doc); } catch { /* Browser may already have exited. */ }
}
