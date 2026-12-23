import type { Place } from '../types';
import type { PlaceRef } from '../store';

/** The place that is open, or what the search found. */
export function usePlace(): Place {
  throw new Error('todo');
}

/** Names along the top: All, New, Liked, playlists, Albums, Downloads. Empty ones are left out. */
export function usePlaceNames(): { ref: PlaceRef; title: string }[] {
  throw new Error('todo');
}

/** Heading of an album, artist or catalog playlist: "Glass Meridian" and "Halden Row, 2024, 10 songs". */
export function usePlaceHeading(): { title: string; sub: string } {
  throw new Error('todo');
}
