import type { ComponentType } from 'react';
import './signal.css';

export interface SignalNavItem<T extends string> {
  id: T;
  label: string;
  Icon: ComponentType<{ className?: string; strokeWidth?: number }>;
  badge?: number;
}

/** Compact flat bottom navigation shared by the phone app and the remote. */
export function SignalNav<T extends string>({
  label,
  items,
  active,
  onSelect,
  className = '',
}: {
  label: string;
  items: ReadonlyArray<SignalNavItem<T>>;
  active: T;
  onSelect: (id: T) => void;
  className?: string;
}) {
  return (
    <nav
      aria-label={label}
      className={`sig-nav ${className}`}
      style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}
    >
      {items.map(({ id, label: text, Icon, badge }) => (
        <button
          key={id}
          type="button"
          aria-current={active === id ? 'page' : undefined}
          onClick={() => onSelect(id)}
          className="press"
        >
          <span className="relative flex items-center justify-center">
            <Icon className="h-[22px] w-[22px]" strokeWidth={1.8} />
            {badge !== undefined && badge > 0 && (
              <span className="sig-badge tabular-nums">{badge > 99 ? '99+' : badge}</span>
            )}
          </span>
          <span className="leading-tight">{text}</span>
        </button>
      ))}
    </nav>
  );
}
