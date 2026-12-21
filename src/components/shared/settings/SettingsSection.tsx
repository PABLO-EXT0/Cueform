import { ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';

export type SettingsSectionId = 'playback' | 'appearance' | 'sync' | 'plugins' | 'storage' | 'system';

export const sectionHeaderId = (id: SettingsSectionId) => `settings-accordion-header-${id}`;

/** Collapsible on phones; always open on desktop, where the section list jumps to it. */
export function SettingsSection({
  id,
  title,
  summary,
  collapsible,
  isOpen,
  onToggle,
  children,
}: {
  id: SettingsSectionId;
  title: string;
  summary: string;
  collapsible: boolean;
  isOpen: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const open = !collapsible || isOpen;
  return (
    <section className={collapsible && !isOpen ? 'set-section mb-0!' : 'set-section'}>
      {collapsible ? (
        <h2 className="pb-0!">
          <button
            id={sectionHeaderId(id)}
            type="button"
            aria-expanded={isOpen}
            aria-controls={`settings-accordion-panel-${id}`}
            onClick={onToggle}
            className="set-toggle"
          >
            <span className="min-w-0 flex-1">
              <span className="block">{title}</span>
              {!isOpen && (
                <span className="set-hint truncate font-normal tracking-normal [font-stretch:100%]">{summary}</span>
              )}
            </span>
            <ChevronDown aria-hidden="true" className={`h-5 w-5 shrink-0 text-ink-2 ${isOpen ? 'rotate-180' : ''}`} />
          </button>
        </h2>
      ) : (
        <h2 id={sectionHeaderId(id)} tabIndex={-1}>
          {title}
        </h2>
      )}
      {open && (
        <div id={`settings-accordion-panel-${id}`} role="region" aria-labelledby={sectionHeaderId(id)}>
          {children}
        </div>
      )}
    </section>
  );
}
