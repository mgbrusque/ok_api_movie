import { useEffect, useRef } from 'react';
import type { MediaSource } from './types';

export default function QualityPicker({ sources, value, open, onOpenChange, onChange }: {
  sources: MediaSource[]; value: number; open: boolean;
  onOpenChange: (open: boolean) => void; onChange: (index: number) => void;
}) {
  const root = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open) root.current?.querySelector<HTMLElement>(`[data-quality-index="${value}"]`)?.focus();
  }, [open, value]);
  function close() { trigger.current?.focus({ preventScroll: true }); onOpenChange(false); }
  return <div ref={root} className="quality" onBlur={event => {
    if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) onOpenChange(false);
  }} onKeyDown={event => {
    if (!open) return;
    if (['Escape', 'ArrowLeft', 'ArrowRight'].includes(event.key) || event.keyCode === 461) {
      event.preventDefault(); event.stopPropagation(); close();
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault(); event.stopPropagation();
      const options = Array.from(root.current!.querySelectorAll<HTMLButtonElement>('[data-quality-index]'));
      const active = options.indexOf(document.activeElement as HTMLButtonElement);
      const next = Math.max(0, Math.min(options.length - 1, active + (event.key === 'ArrowDown' ? 1 : -1)));
      options[next]?.focus({ preventScroll: true }); options[next]?.scrollIntoView({ block: 'nearest' });
    }
  }}>
    <button ref={trigger} data-tv-focus className="quality-button" aria-label={`Qualidade: ${sources[value]?.label || 'Automática'}`} aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? 'quality-options' : undefined} onClick={() => onOpenChange(!open)}>Qualidade <strong>{sources[value]?.label || 'Automática'}</strong><span aria-hidden="true">⌄</span></button>
    {open && <div id="quality-options" className="quality-options" role="listbox" aria-label="Qualidade do vídeo">{sources.map((source, index) => <button key={`${source.height}-${source.nativeHls}`} data-tv-focus data-quality-index={index} role="option" aria-selected={index === value} onClick={() => { onChange(index); close(); }}>{source.label}<span aria-hidden="true">{index === value ? '✓' : ''}</span></button>)}</div>}
  </div>;
}
