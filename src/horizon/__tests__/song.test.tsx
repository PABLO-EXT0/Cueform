import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { type RepeatMode } from '../../types';
import { repeatLabel, SongDeck, type SongDeckProps } from '../ui/SongPanel';
import { SleepPage, SpeedPage, sleepValue, speedValue } from '../ui/SongSheet';

// The horizon store builds itself when imported; the markup tests need none of it.
vi.mock('../store', () => ({
  useHorizon: () => undefined,
  useView: () => ({ view: 'land', page: null }),
}));

const noop = () => {};

const deck = (over: Partial<SongDeckProps> = {}): SongDeckProps => ({
  wide: false,
  withVolume: false,
  slider: false,
  liked: false,
  shuffle: false,
  repeat: 'off',
  playing: false,
  loading: false,
  volume: 0.5,
  onLike: noop,
  onShuffle: noop,
  onPrev: noop,
  onToggle: noop,
  onNext: noop,
  onRepeat: noop,
  onRoute: noop,
  onMute: noop,
  onVolume: noop,
  ...over,
});

describe('song deck', () => {
  it('has like, previous, play, next and route on a phone', () => {
    const html = renderToStaticMarkup(<SongDeck {...deck()} />);
    expect(html).toContain('aria-label="Like"');
    expect(html).toContain('aria-label="Previous song"');
    expect(html).toContain('aria-label="Play"');
    expect(html).toContain('aria-label="Next song"');
    expect(html).toContain('aria-label="Show the route"');
    expect(html).not.toContain('aria-label="Shuffle"');
    expect(html).not.toContain('aria-label="Volume"');
  });

  it('keeps a volume button on a computer at any width', () => {
    for (const wide of [false, true]) {
      const html = renderToStaticMarkup(<SongDeck {...deck({ wide, withVolume: true })} />);
      expect(html).toContain('aria-label="Volume control"');
    }
  });

  it('adds shuffle, repeat and the volume slider on a wide window', () => {
    const html = renderToStaticMarkup(<SongDeck {...deck({ wide: true, withVolume: true, slider: true })} />);
    expect(html).toContain('aria-label="Shuffle"');
    expect(html).toContain('aria-label="Repeat off"');
    expect(html).toContain('aria-label="Mute"');
    expect(html).toContain('aria-label="Volume"');
  });

  it('shows the play button as pause while playing and a spinner while loading', () => {
    expect(renderToStaticMarkup(<SongDeck {...deck({ playing: true })} />)).toContain('aria-label="Pause"');
    expect(renderToStaticMarkup(<SongDeck {...deck({ loading: true })} />)).toContain('animate-spin');
  });

  it('marks like, shuffle and repeat as pressed', () => {
    const html = renderToStaticMarkup(<SongDeck {...deck({ wide: true, liked: true, shuffle: true, repeat: 'all' })} />);
    expect(html).toMatch(/aria-label="Unlike"[^>]*aria-pressed="true"/);
    expect(html).toMatch(/aria-label="Shuffle"[^>]*aria-pressed="true"/);
    expect(html).toMatch(/aria-label="Repeat all"[^>]*aria-pressed="true"/);
  });

  it('shows a small 1 only when repeating one', () => {
    const one = renderToStaticMarkup(<SongDeck {...deck({ wide: true, repeat: 'one' })} />);
    expect(one).toContain('>1</span>');
    expect(one).toContain('aria-label="Repeat one"');
    expect(renderToStaticMarkup(<SongDeck {...deck({ wide: true, repeat: 'all' })} />)).not.toContain('>1</span>');
  });
});

describe('repeat label', () => {
  it('names each of the three modes', () => {
    const names: Record<RepeatMode, string> = { off: 'Repeat off', all: 'Repeat all', one: 'Repeat one' };
    for (const mode of Object.keys(names) as RepeatMode[]) {
      expect(repeatLabel(mode)).toBe(names[mode]);
    }
  });
});

describe('sleep and speed values', () => {
  it('shows the time left while the timer runs', () => {
    expect(sleepValue({ mode: { minutes: 30 }, remainingSeconds: 1800 })).toBe('30 min left');
    expect(sleepValue({ mode: { minutes: 30 }, remainingSeconds: 1801 })).toBe('31 min left');
  });

  it('names the timer when it has no countdown yet, and the other modes', () => {
    expect(sleepValue({ mode: { minutes: 45 } })).toBe('45 min');
    expect(sleepValue({ mode: 'endOfTrack' })).toBe('End of this song');
    expect(sleepValue({ mode: 'off' })).toBe('Off');
  });

  it('shows the speed with its sign', () => {
    expect(speedValue(1.25)).toBe('1.25×');
    expect(speedValue(1)).toBe('1×');
  });

  it('puts the time left in the sleep page and marks the running option', () => {
    const html = renderToStaticMarkup(
      <SleepPage timer={{ mode: { minutes: 30 }, remainingSeconds: 1800 }} onPick={noop} onBack={noop} />,
    );
    expect(html).toContain('30 min left');
    expect(html).toContain('End of this song');
    expect(html).toContain('>Back<');
  });

  it('lists the speeds on the speed page', () => {
    const html = renderToStaticMarkup(<SpeedPage speed={1.25} onPick={noop} onBack={noop} />);
    for (const label of ['0.75×', '1×', '1.25×', '1.5×', '2×']) {
      expect(html).toContain(label);
    }
  });
});
