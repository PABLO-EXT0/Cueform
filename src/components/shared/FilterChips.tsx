interface FilterChipsProps<T extends string> {
  label: string;
  options: ReadonlyArray<{ id: T; label: string }>;
  value: T;
  onChange: (id: T) => void;
  /** Single scrolling row instead of wrapping (default: wrap, so no page scrolls sideways). */
  scroll?: boolean;
  className?: string;
}

/** Filter row (tablist); shared by Library, Search and the remote. */
export function FilterChips<T extends string>({ label, options, value, onChange, scroll = false, className = '' }: FilterChipsProps<T>) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className={`flex gap-1 ${scroll ? '-mx-3 overflow-x-auto px-3 pb-1 pt-[3px] -mt-[3px] no-scrollbar md:mx-0 md:flex-wrap md:overflow-visible md:px-0' : 'flex-wrap'} ${className}`}
    >
      {options.map((o) => {
        const on = value === o.id;
        return (
          <button
            key={o.id}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onChange(o.id)}
            className={`h-11 shrink-0 rounded-[6px] px-3.5 text-sm font-semibold whitespace-nowrap md:h-9 ${
              on ? 'bg-ink text-canvas' : 'text-ink-2 hover:bg-soft hover:text-ink'
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
