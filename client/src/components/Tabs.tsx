import { useRef, type KeyboardEvent, type ReactNode } from 'react';

interface Props {
  label: string;
  tabs: { id: string; label: string; content: ReactNode }[];
  selected: string;
  onSelect: (id: string) => void;
  className?: string;
}

/** Tabs that work with the arrow keys, as screen reader users expect. */
export default function Tabs({ label, tabs, selected, onSelect, className }: Props) {
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const current = tabs.find((t) => t.id === selected) ?? tabs[0]!;

  function onKeyDown(event: KeyboardEvent) {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = tabs[(tabs.indexOf(current) + step + tabs.length) % tabs.length]!;
    onSelect(next.id);
    buttons.current.get(next.id)?.focus();
  }

  return (
    <section className={className} aria-label={label}>
      <div role="tablist" aria-label={label} onKeyDown={onKeyDown} className="flex border-b border-white/10 px-2">
        {tabs.map((tab) => {
          const active = tab === current;
          return (
            <button
              key={tab.id}
              ref={(el) => {
                if (el) buttons.current.set(tab.id, el);
              }}
              type="button"
              role="tab"
              id={`tab-${tab.id}`}
              aria-selected={active}
              aria-controls={`panel-${tab.id}`}
              tabIndex={active ? 0 : -1}
              onClick={() => onSelect(tab.id)}
              className={`min-h-13 min-w-0 flex-1 border-b-2 px-1 text-sm font-medium sm:px-2 sm:text-base ${active ? 'border-white' : 'border-transparent text-neutral-300 hover:text-white'}`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>
      <div role="tabpanel" id={`panel-${current.id}`} aria-labelledby={`tab-${current.id}`}>
        {current.content}
      </div>
    </section>
  );
}
