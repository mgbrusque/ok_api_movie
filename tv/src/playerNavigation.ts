export function playerBackAction(fullscreen: boolean, controlsVisible: boolean, qualityOpen: boolean): 'hide' | 'quality' | 'close' {
  if (fullscreen) return controlsVisible || qualityOpen ? 'hide' : 'close';
  return qualityOpen ? 'quality' : 'close';
}
