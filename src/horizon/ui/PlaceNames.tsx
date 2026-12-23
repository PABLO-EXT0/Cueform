import './top.css';
import { useEffect, useState } from 'react';
import { ChevronDown, ChevronLeft, MoreHorizontal } from 'lucide-react';
import { usePlaceHeading, usePlaceNames } from '../data/usePlace';
import { hasHeading, placeId, useHorizon, useView, type PlaceRef } from '../store';
import { pulse } from '../../utils/pulse';
import { useLayer } from './SceneContext';
import { PlaceSheet } from './PlaceSheet';

export type HeadingKind = 'album' | 'artist' | 'playlist';

/** The names along the top. The open one is pressed and gets a chevron; pressing it again opens its sheet. */
export function NamesRow({
  names,
  open,
  onPick,
}: {
  names: { ref: PlaceRef; title: string }[];
  open: string;
  onPick: (ref: PlaceRef) => void;
}) {
  return (
    <>
      {names.map(({ ref, title }) => {
        const id = placeId(ref);
        const isOpen = id === open;
        return (
          <button
            key={id}
            type="button"
            aria-pressed={isOpen}
            onClick={(e) => {
              if (!isOpen) {
                e.currentTarget.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
                pulse('tap');
              }
              onPick(ref);
            }}
          >
            <span className="hz-place-name">{title}</span>
            {isOpen && <ChevronDown size={14} strokeWidth={2.4} aria-hidden="true" />}
          </button>
        );
      })}
    </>
  );
}

/** The heading of an album, artist or playlist, with a way back and its sheet. */
export function Heading({
  title,
  sub,
  kind,
  onBack,
  onMore,
}: {
  title: string;
  sub: string;
  kind: HeadingKind;
  onBack: () => void;
  onMore: () => void;
}) {
  return (
    <div className="hz-head">
      <button type="button" className="hz-head-back" aria-label="Back" onClick={onBack}>
        <ChevronLeft size={24} strokeWidth={2.4} aria-hidden="true" />
      </button>
      <div className="hz-head-text">
        <span className="hz-head-title" dir="auto">
          {title}
        </span>
        <span className="hz-head-sub" dir="auto">
          {sub}
        </span>
      </div>
      <button type="button" className="hz-head-more" aria-label={`What to do with this ${kind}`} onClick={onMore}>
        <MoreHorizontal size={24} strokeWidth={2.4} aria-hidden="true" />
      </button>
    </div>
  );
}

/** Second line in the clouds: the names of the places, or the heading of an album, artist or playlist. */
export function PlaceNames() {
  const ref = useLayer('places');
  const { view } = useView();
  const searching = useHorizon((s) => s.searching);
  const place = useHorizon((s) => s.place);
  const back = useHorizon((s) => s.back);
  const openPlace = useHorizon((s) => s.openPlace);
  const names = usePlaceNames();
  const heading = usePlaceHeading();
  const [sheet, setSheet] = useState(false);

  const shown = view === 'land' && !searching;
  useEffect(() => {
    if (!shown) setSheet(false);
  }, [shown]);

  if (!shown) return null;

  const openId = placeId(place);
  const kind: HeadingKind = place.kind === 'album' ? 'album' : place.kind === 'artist' ? 'artist' : 'playlist';

  return (
    <>
      <nav ref={ref} className="hz-places" aria-label="Places">
        {hasHeading(place) ? (
          <Heading
            title={heading.title}
            sub={heading.sub}
            kind={kind}
            onBack={() => back()}
            onMore={() => {
              pulse('sheet');
              setSheet(true);
            }}
          />
        ) : (
          <NamesRow
            names={names}
            open={openId}
            onPick={(picked) => {
              if (placeId(picked) === openId) {
                pulse('sheet');
                setSheet(true);
              } else {
                openPlace(picked);
              }
            }}
          />
        )}
      </nav>
      {sheet && <PlaceSheet onClose={() => setSheet(false)} />}
    </>
  );
}
