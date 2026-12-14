import { Check, ChevronDown } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
}

interface SelectMenuProps<T extends string = string> {
  id?: string;
  ariaLabel: string;
  value: T;
  options: ReadonlyArray<SelectOption<T>>;
  onChange: (value: T) => void;
  prefix?: string;
  placeholder?: string;
  disabled?: boolean;
  align?: 'left' | 'right';
  className?: string;
  buttonClassName?: string;
}

/** Custom frosted-glass dropdown replacing native OS `<select>` menus. */
export function SelectMenu<T extends string = string>({
  id,
  ariaLabel,
  value,
  options,
  onChange,
  prefix,
  placeholder = 'Select...',
  disabled = false,
  align = 'left',
  className = '',
  buttonClassName = '',
}: SelectMenuProps<T>) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const listboxId = useId();

  const selected = options.find((opt) => opt.value === value) ?? null;
  const displayLabel = selected
    ? `${prefix ?? ''}${selected.label}`
    : placeholder;

  useEffect(() => {
    if (!open) {
      return;
    }
    const idx = options.findIndex((opt) => opt.value === value);
    setActiveIndex(idx >= 0 ? idx : 0);

    const onPointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null;
      if (rootRef.current && target && !rootRef.current.contains(target)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };

    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, options, value]);

  function handleButtonKeyDown(event: React.KeyboardEvent<HTMLButtonElement>) {
    if (disabled || options.length === 0) {
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      setActiveIndex((prev) => {
        const delta = event.key === 'ArrowDown' ? 1 : -1;
        return (prev + delta + options.length) % options.length;
      });
    } else if (event.key === 'Enter' || event.key === ' ') {
      if (open && activeIndex >= 0 && activeIndex < options.length) {
        event.preventDefault();
        onChange(options[activeIndex].value);
        setOpen(false);
      }
    }
  }

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <button
        id={id}
        type="button"
        role="combobox"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        disabled={disabled}
        onClick={() => setOpen((prev) => !prev)}
        onKeyDown={handleButtonKeyDown}
        className={`inline-flex min-h-[38px] w-full items-center justify-between gap-2 rounded-full border border-white/[0.11] bg-white/[0.05] px-3.5 py-1.5 text-left text-xs font-medium text-[#F4F1EA] backdrop-blur-xl transition-colors hover:border-[rgba(var(--accent-rgb,228,190,120),0.42)] hover:bg-white/[0.09] focus:border-[rgba(var(--accent-rgb,228,190,120),0.55)] focus:outline-none disabled:cursor-not-allowed disabled:opacity-45 ${
          open ? 'border-[rgba(var(--accent-rgb,228,190,120),0.5)] bg-white/[0.1]' : ''
        } ${buttonClassName}`}
      >
        <span className="min-w-0 truncate">{displayLabel}</span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-[#A09A8E] transition-transform duration-150 ${
            open ? 'rotate-180 text-[var(--accent-gold,#E0BD7C)]' : ''
          }`}
          strokeWidth={1.75}
        />
      </button>

      {open && (
        <ul
          id={listboxId}
          role="listbox"
          aria-label={ariaLabel}
          className={`absolute top-full z-40 mt-1.5 max-h-64 min-w-[200px] overflow-y-auto rounded-[12px] border border-white/[0.14] bg-[#101219]/90 p-1.5 shadow-[0_12px_32px_rgba(0,0,0,0.65)] backdrop-blur-2xl ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          {options.map((opt, index) => {
            const isSelected = opt.value === value;
            const isHighlighted = index === activeIndex;
            return (
              <li
                key={opt.value}
                role="option"
                aria-selected={isSelected}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
                className={`flex cursor-pointer items-center justify-between gap-2.5 rounded-[8px] px-3 py-2 text-xs transition-colors ${
                  isSelected
                    ? 'bg-[rgba(var(--accent-rgb,228,190,120),0.16)] font-semibold text-[var(--accent-gold,#E0BD7C)]'
                    : isHighlighted
                      ? 'bg-white/[0.09] text-[#F4F1EA]'
                      : 'text-[#EAE5DA] hover:bg-white/[0.07]'
                }`}
              >
                <span className="min-w-0 truncate">
                  {prefix ?? ''}
                  {opt.label}
                </span>
                {isSelected && (
                  <Check
                    className="h-3.5 w-3.5 shrink-0 text-[var(--accent-gold,#E0BD7C)]"
                    strokeWidth={2}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
