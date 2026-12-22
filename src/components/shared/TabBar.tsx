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

/** Bottom navigation: a flat soft bar, the active tab in the accent. */
export function TabBar<T extends string>({
  label,
  items,
  active,
  onSelect,
  className = 'pb-safe',
}: TabBarProps<T>) {
  return (
    <nav
      aria-label={label}
      className={`shrink-0 bg-soft ${className}`}
    >
      <div
        className="grid"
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
              className={`flex min-h-[56px] flex-col items-center justify-center gap-0.5 px-1 ${on ? 'text-acc' : 'text-ink-2 hover:text-ink'}`}
            >
              <span className="relative flex items-center justify-center">
                <Icon className="h-[20px] w-[20px]" strokeWidth={1.7} />
                {badge !== undefined && badge > 0 && (
                  <span className="absolute -right-2.5 -top-1 min-w-[16px] rounded-md bg-acc px-1 text-center text-xs font-bold leading-4 tabular-nums text-on-acc">
                    {badge > 99 ? '99+' : badge}
                  </span>
                )}
              </span>
              <span className="text-xs font-semibold leading-tight">
                {text}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
