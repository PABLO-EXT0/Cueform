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
  className?: string;
}

/** Bottom navigation: detached frosted glass dock with chameleon pill behind the active tab. */
export function TabBar<T extends string>({
  label,
  items,
  active,
  onSelect,
  className = 'mx-3 mb-2 pb-safe',
}: TabBarProps<T>) {
  return (
    <nav
      aria-label={label}
      className={`v-glass-shell shrink-0 rounded-md p-1 ${className}`}
    >
      <div
        className="grid gap-1"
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
              className={`press flex min-h-[50px] flex-col items-center justify-center gap-0.5 rounded-md border px-1 py-1 transition-colors ${
                on
                  ? 'border-acc/[0.34] bg-acc/[0.16] text-acc'
                  : 'border-transparent text-ink-3 hover:text-ink'
              }`}
              style={{ transitionDuration: 'var(--dur-base)' }}
            >
              <span className="relative flex items-center justify-center">
                <Icon className="h-[20px] w-[20px]" strokeWidth={1.7} />
                {badge !== undefined && badge > 0 && (
                  <span className="absolute -right-2.5 -top-1 min-w-[16px] rounded-md bg-acc px-1 text-center text-[12px] font-bold leading-4 tabular-nums text-on-acc">
                    {badge > 99 ? '99+' : badge}
                  </span>
                )}
              </span>
              <span className="text-[12px] font-medium leading-tight">
                {text}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
