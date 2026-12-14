import type { ComponentType } from 'react';

export interface TabBarItem<T extends string> {
  id: T;
  label: string;
  Icon: ComponentType<{ className?: string; strokeWidth?: number }>;
  badge?: number;
}

interface TabBarProps<T extends string> {
  label: string;
  items: ReadonlyArray<TabBarItem<T>>;
  active: T;
  onSelect: (id: T) => void;
}

/** Bottom navigation: single-layer frosted glass shell with chameleon pill behind the active icon. */
export function TabBar<T extends string>({
  label,
  items,
  active,
  onSelect,
}: TabBarProps<T>) {
  return (
    <nav
      aria-label={label}
      className="v-glass-shell pb-safe shrink-0 rounded-none border-x-0 border-b-0"
    >
      <div
        className="grid px-1 pb-1 pt-1.5"
        style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}
      >
        {items.map(({ id, label: text, Icon, badge }) => {
          const on = active === id;
          return (
            <button
              key={id}
              type="button"
              aria-current={on ? 'page' : undefined}
              onClick={() => onSelect(id)}
              className="press flex min-h-[52px] flex-col items-center justify-center gap-0.5"
            >
              <span
                className={`relative flex h-7 w-14 items-center justify-center rounded-full border transition-colors ${
                  on
                    ? 'border-[rgba(var(--accent-rgb,228,190,120),0.34)] bg-[rgba(var(--accent-rgb,228,190,120),0.16)] text-[var(--accent-gold,#E4BE78)]'
                    : 'border-transparent text-[#6D685E]'
                }`}
                style={{ transitionDuration: 'var(--dur-base)' }}
              >
                <Icon className="h-[22px] w-[22px]" strokeWidth={1.6} />
                {badge !== undefined && badge > 0 && (
                  <span className="absolute -right-0.5 -top-1 min-w-[16px] rounded-full bg-[var(--accent-gold,#E4BE78)] px-1 text-center text-[10px] font-bold leading-4 tabular-nums text-[#0B0D12]">
                    {badge > 99 ? '99+' : badge}
                  </span>
                )}
              </span>
              <span
                className={`text-[11px] font-medium ${
                  on ? 'text-[var(--accent-gold,#E4BE78)]' : 'text-[#6D685E]'
                }`}
              >
                {text}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
