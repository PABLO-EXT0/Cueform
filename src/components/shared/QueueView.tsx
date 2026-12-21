import { QueuePanel } from './QueuePanel';

/** Queue screen reachable from the sidebar, the player bar and the phone navigation. */
export function QueueView() {
  return (
    <div className="mx-auto max-w-3xl p-0 md:p-6 md:pt-8">
      <QueuePanel />
    </div>
  );
}
