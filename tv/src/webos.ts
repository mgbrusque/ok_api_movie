import type { Playback } from './types';

interface Bridge {
  onservicecallback: (message: string) => void;
  call(uri: string, payload: string): void;
  cancel(): void;
}
type WebOSWindow = Window & { PalmServiceBridge?: new () => Bridge };

export function nativePlayback(videoId: string, signal: AbortSignal): Promise<Playback> | null {
  const BridgeType = typeof window !== 'undefined' && (window as WebOSWindow).PalmServiceBridge;
  if (!BridgeType || !/Web0S/i.test(navigator.userAgent)) return null;
  console.info('[tv-player] Obtendo formatos na própria TV');
  return new Promise((resolve, reject) => {
    const bridge = new BridgeType();
    let done = false;
    const finish = (error: Error | null, data?: Playback) => {
      if (done) return;
      done = true; window.clearTimeout(timer); signal.removeEventListener('abort', abort);
      try { bridge.cancel(); } catch { /* The one-shot request may already be complete. */ }
      if (error) reject(error); else resolve(data!);
    };
    const abort = () => finish(new DOMException('Reprodução cancelada.', 'AbortError'));
    const timer = window.setTimeout(() => finish(new Error('A TV demorou para obter os formatos. Tente novamente.')), 26000);
    bridge.onservicecallback = raw => {
      try {
        const response = JSON.parse(raw);
        if (response.returnValue !== true) {
          finish(new Error('Não foi possível preparar o vídeo na TV. Confira a conexão e se o aplicativo está atualizado.'));
        } else if (!Array.isArray(response.sources)) finish(new Error('A TV retornou formatos inválidos.'));
        else {
          console.info('[tv-player] Formatos locais disponíveis:', response.sources.length);
          finish(null, response as Playback);
        }
      } catch { finish(new Error('A TV retornou uma resposta inválida.')); }
    };
    if (signal.aborted) { abort(); return; }
    signal.addEventListener('abort', abort, { once: true });
    try { bridge.call('luna://com.miseriaflix.tv.service/resolve', JSON.stringify({ videoId, userAgent: navigator.userAgent })); }
    catch { finish(new Error('Não foi possível conectar ao serviço do player na TV.')); }
  });
}
