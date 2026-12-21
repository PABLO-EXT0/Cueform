interface FilterChipsProps<T extends string> {
  label: string;
  options: ReadonlyArray<{ id: T; label: string }>;
  value: T;
  onChange: (id: T) => void;
  /** Single scrolling row instead of wrapping (default: wrap, so no page scrolls sideways). */
  scroll?: boolean;
  className?: string;
}

/** Pill filter row (tablist). Gold when selected; shared by Library, Search and the remote. */
export function FilterChips<T extends string>({ label, options, value, onChange, scroll = false, className = '' }: FilterChipsProps<T>) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className={`flex gap-2 ${scroll ? '-mx-3 overflow-x-auto px-3 pb-1 pt-[3px] -mt-[3px] no-scrollbar md:mx-0 md:flex-wrap md:overflow-visible md:px-0' : 'flex-wrap'} ${className}`}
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
            className={`press relative h-[38px] shrink-0 before:absolute before:inset-x-0 before:-inset-y-[3px] before:content-[''] md:before:hidden rounded-[8px] border px-4 text-sm transition-colors md:h-9 md:text-[13px] ${
              on
                ? 'border-[rgba(255,120,60,0.45)] bg-[rgba(255,120,60,0.14)] font-semibold text-[#ff783c]'
                : 'border-[rgba(255,255,255,0.08)] bg-[#292a2c] text-[#A4A5A8] hover:border-[rgba(255,255,255,0.16)] hover:bg-[#323336] hover:text-[#F2F2F0]'
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
