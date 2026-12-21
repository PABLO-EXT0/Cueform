import { QueuePanel } from './QueuePanel';

/** Queue screen reachable from the sidebar, the player bar and the phone navigation. */
export function QueueView() {
  return (
    <div className="md:px-7 md:pb-10 md:pt-4">
      <QueuePanel />
    </div>
  );
}
