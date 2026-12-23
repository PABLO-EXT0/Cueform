import { playheadMs } from '../components/tape/playhead';
import type { Track } from '../types';
import { Air } from './air';
import { blend, light } from './color';
import { routeTimes } from './data/route';
import { scoreOf } from './data/score';
import { onLandNews, paintDisc } from './lands';
import { computeLayout } from './layout';
import { forgetWidths } from './lettering';
import { clamp, mix, smooth } from './math';
import { landAt, paintLands, paintPageRidge } from './ridges';
import type { RidgeScene } from './ridges';
import { Drums } from './scene/drums';
import { Ground } from './scene/ground';
import { makeHands } from './scene/hands';
import { Layers } from './scene/layers';
import { Loop } from './scene/loop';
import { move } from './scene/motion';
import { Route } from './scene/route';
import { Sun, partAt, restingSpot, sunSpot } from './scene/sun';
import { writeOver } from './scene/written';
import { paintClouds, paintPlainSun, paintSky, skyAt, skyHour } from './sky';
import { paintDiamond, paintSong } from './songland';
import type { SongPaint } from './songland';
import { Spring, setCalm } from './spring';
import { Sparks } from './things';
import type { Hands, Inset, Land, LayerName, Layout, Paint, PlaceEntry, SceneEvents, SceneInput, Score } from './types';

declare global {
  interface Window {
    /** The living scene, for test scripts in development. */
    __horizon?: Scene;
  }
}

/** Seconds of the opening: when the sun and the ridges start, when what is written comes in, when all is done. */
const OPENING = { sun: 0.3, ridges: 0.42, written: 0.9, hint: 2.3, done: 1.2 };
const LATEST_OPENING = 1.2;
/** How far the sun rises while its song is still loading. */
const DAWN = 0.35;
/** After letting go of the sun it waits this long for the player to follow. */
const LINGER = 0.6;
const SKY_EVERY = 30;

/** The playing song: its land, its sound, and the length of its skyline cells. */
interface Stage {
  land: Land;
  track: Track;
  index: number;
  cell: number;
}

/** The land of the last song leaving while the new one comes. */
interface Whip {
  from: Land;
  score: Score;
  t: number;
  cell: number;
  dir: number;
  p: Spring;
}

/** The living picture: springs, ridges and every frame. React tells it what is true through `set`. */
export class Scene {
  layout: Layout;
  readonly ground = new Ground();
  readonly route: Route;
  readonly dive = new Spring(0, 62, 14);
  readonly hands: Hands;

  private readonly input: SceneInput = {
    view: 'land',
    place: { id: '', title: '', entries: [], loading: true, empty: '' },
    queue: [],
    status: 'idle',
    searching: false,
    menu: false,
    theme: 'system',
    paper: [255, 255, 255],
    calm: false,
  };
  private stage: Stage | null = null;

  private readonly flat = new Spring(0, 74, 15);
  private readonly page = new Spring(0, 74, 15);
  private readonly heads: Spring;
  private readonly drums = new Drums();
  private readonly sun = new Sun();
  private readonly sparks = new Sparks();
  private readonly air = new Air();
  private readonly layers = new Layers();
  private whip: Whip | null = null;

  /** Song time held by a finger, in seconds, and what is left of waiting after it let go. */
  private scrubbed: number | null = null;
  private linger = 0;
  /** The song's clock at the last frame, and the moment the land shows, which eases after it. */
  private clock = 0;
  private later = 0;
  private playing = false;
  /** The last clear answer to whether music is on: loading in between changes nothing. */
  private on = false;
  /** The new song is still loading. */
  private dawn = false;
  private stageAge = Infinity;
  /** 0 while someone sings, 1 when the sky is free. */
  private quiet = 1;
  private singing = false;

  private open = { t: 0, on: false, waited: 0 };
  private skyAge = 0;
  private second = 0;
  private times = new Map<string, string>();
  private lastFront: PlaceEntry | null = null;
  private darkBars: boolean | null = null;
  private readonly told = new Set<string>();

  private readonly loop: Loop;
  private moving = false;
  private readonly timeouts = new Set<ReturnType<typeof setTimeout>>();
  private stopNews: (() => void) | null = null;

  private readonly P: Paint;
  private readonly S: RidgeScene;

  constructor(
    readonly canvas: HTMLCanvasElement,
    readonly events: SceneEvents,
  ) {
    const g = canvas.getContext('2d', { alpha: false });
    if (!g) throw new Error('This window has no canvas to paint on');
    this.loop = new Loop({
      frame: (dt) => this.frame(dt),
      state: () => ({
        view: this.page.x > 0.5 ? 'page' : this.view,
        playing: this.playing,
        moving: this.moving,
        lively: this.drums.lively || (this.sparks.flying && this.P.q > 0.05),
      }),
      lower: () => this.setSize(this.layout.w, this.layout.h, this.layout.inset),
    });
    this.layout = computeLayout(canvas.clientWidth || 360, canvas.clientHeight || 640, { top: 0, bottom: 0 }, this.loop.governor.dpr);
    this.route = new Route(this.layout);
    this.heads = new Spring(this.layout.cloudsLand, 90, 17);
    this.P = {
      g,
      L: this.layout,
      time: 0,
      dt: 0,
      calm: false,
      q: 0,
      f: 0,
      p: 0,
      sky: skyAt(skyHour('system')),
      stage: null,
      playing: false,
      beat: 0,
      hop: 0,
      sun: { x: 0, y: 0, r: 0, rise: 0 },
      dance: this.drums.dance,
      pointerX: 0,
    };
    this.S = { lands: [], travel: 0, rows: this.route.rows, carried: null, stageHidden: false };
    this.hands = makeHands(this);
  }

  // ---------- told by the app ----------

  get view(): SceneInput['view'] {
    return this.input.view;
  }

  set(input: Partial<SceneInput>): void {
    const { input: now } = this;
    const old = { ...now };
    Object.assign(now, input);
    let news = false;
    if (now.calm !== old.calm) {
      setCalm(now.calm);
      this.P.calm = now.calm;
      news = true;
    }
    if (now.theme !== old.theme) {
      this.readSky();
      news = true;
    }
    // The playing song first: a new place is entered at its ridge.
    const front = this.ground.front && this.ground.get(this.ground.front.key);
    const queued = front ? front.rowIndex >= 0 : false;
    if (now.queue !== old.queue && this.route.setQueue(now.queue, this.ground.lands)) {
      const { stage } = this;
      this.readStage();
      // The ridge in front jumps a little when its song is put on the route or taken off.
      if (front && stage === this.stage && now.view === 'land' && queued !== front.rowIndex >= 0) front.up.v += 5;
      this.second = 0;
      news = true;
    }
    if (now.place !== old.place) {
      this.changePlace(old.place);
      news = true;
    }
    if (now.view !== old.view) {
      this.changeView(old.view);
      news = true;
    }
    if (now.status !== old.status) {
      this.changeStatus();
      news = true;
    }
    this.aim();
    if (news || now.searching !== old.searching || now.menu !== old.menu || now.paper !== old.paper) this.wake();
  }

  private changePlace(old: SceneInput['place']): void {
    const { place } = this.input;
    if (!this.open.on && !place.loading) this.begin();
    if (place.id === old.id && place.entries === old.entries) return;
    if (old.id && place.id !== old.id) this.drums.kick(0, 0, 0.8);
    const before = this.ground.lands.length;
    this.ground.setPlace(place, this.stage?.land.key ?? null, Math.max(0, OPENING.ridges - this.open.t));
    for (let i = before; i < this.ground.lands.length; i += 1) this.route.seatNew(this.ground.lands[i]);
  }

  private changeView(old: SceneInput['view']): void {
    const { view } = this.input;
    if (view === 'route') {
      this.route.open();
      this.second = 0;
    }
    if (view === 'song' || (view === 'land' && (old === 'song' || old === 'route'))) this.travelToStage();
    if (view === 'song') this.hint('sun', 'Drag the sun to move through the song', 1500, () => this.dive.to === 1 && this.scrubbed === null);
    if (view === 'route') {
      const how = this.layout.wide ? 'Drag a row to move it' : 'Hold a row to move it';
      this.hint('route', `${how}, swipe left to drop it`, 900, () => this.view === 'route' && this.route.list.length > 1);
    }
  }

  private travelToStage(): void {
    const at = this.stage && this.ground.placeOf(this.stage.land.key);
    if (typeof at === 'number') this.ground.travelTo(at);
  }

  private changeStatus(): void {
    const { status } = this.input;
    this.dawn = status === 'loading' && (this.dawn || this.stageAge < 1);
    this.playing = status === 'playing';
    if (status === 'loading' || this.on === this.playing) return;
    this.on = this.playing;
    if (this.stage) this.drums.kick(6, 8, this.on ? 1.3 : 0.5);
  }

  /** Where the springs between land, song, route and page go. */
  private aim(): void {
    const { view, searching, menu } = this.input;
    const { layout: L } = this;
    this.dive.to = view === 'song' && this.stage ? 1 : 0;
    this.flat.to = view === 'route' ? 1 : 0;
    this.page.to = view === 'page' ? 1 : 0;
    this.heads.to = menu ? L.cloudsMenu : view === 'land' || searching ? L.cloudsLand : L.cloudsSong;
  }

  /** The first song of the queue is on; another one than before changes the sun and the land. */
  private readStage(): void {
    const first = this.route.list[0];
    const old = this.stage;
    if (!first) {
      this.stage = null;
      this.whip = null;
      this.scrubbed = null;
      if (old) this.sun.change(old.land, null, 0);
      return;
    }
    if (old && old.land.key === first.key) {
      old.index = first.index;
      old.track = first.track;
      return;
    }
    const known = this.ground.get(first.key);
    const from = known?.shown && known.discR > 3 && this.dive.x < 0.5 ? { x: known.discX, y: known.discY, r: known.discR } : null;
    const land = this.ensureLand(first.entry);
    const score = scoreOf(first.track);
    this.stage = { land, track: first.track, index: first.index, cell: score.kicks.length ? score.beat : 0.5 };
    this.scrubbed = null;
    const now = playheadMs() / 1000;
    this.sun.change(old?.land ?? null, from, clamp(now / this.duration(score)));
    if (old && this.dive.x > 0.5) {
      this.whip = {
        from: old.land,
        score: scoreOf(old.track),
        t: this.later,
        cell: old.cell,
        dir: first.index < old.index ? -1 : 1,
        p: new Spring(0, 34, 11.5),
      };
      this.whip.p.to = 1;
    }
    this.clock = now;
    this.later = now;
    this.stageAge = 0;
    this.dawn = this.input.status === 'loading';
    // A song that starts gives this one kick, so what `changeStatus` hears next is no news.
    this.on = old ? this.input.status !== 'paused' && this.input.status !== 'idle' : this.input.status === 'playing';
    this.drums.kick(5, 0, 1.3);
    if (this.view === 'song') this.travelToStage();
  }

  private ensureLand(entry: Land['entry']): Land {
    const known = this.ground.get(entry.key);
    if (known) return known;
    const land = this.ground.ensure(entry);
    this.route.seatNew(land);
    return land;
  }

  /** Hands an element to the scene, which moves, fades and colours it. Null takes it back. */
  layer(name: LayerName, el: HTMLElement | null): void {
    this.layers.put(name, el);
    if (el) this.loop.draw();
  }

  /** Told by the big words: while someone sings, the birds and the kite stay away. */
  sing(on: boolean): void {
    this.singing = on;
  }

  /** Says something once, `wait` ms from now, if it is still fitting then. */
  private hint(key: string, text: string, wait: number, still: () => boolean): void {
    if (this.told.has(key)) return;
    this.after(wait, () => {
      if (this.told.has(key) || !still()) return;
      this.told.add(key);
      this.events.hint(key, text);
    });
  }

  after(ms: number, fn: () => void): ReturnType<typeof setTimeout> {
    const id = setTimeout(() => {
      this.timeouts.delete(id);
      fn();
    }, ms);
    this.timeouts.add(id);
    return id;
  }

  // ---------- for hands ----------

  isStage(land: Land): boolean {
    return land === this.stage?.land;
  }

  at(x: number, y: number): Land | null {
    this.S.lands = this.ground.lands;
    return landAt(this.P, this.S, x, y);
  }

  onSun(x: number, y: number): boolean {
    return this.stage !== null && Math.hypot(x - this.sun.x, y - this.sun.y) < Math.max(30, this.sun.r + 12);
  }

  timeAt(x: number): number {
    if (!this.stage) return 0;
    return partAt(this.layout, x, this.page.x > 0.5) * this.duration(scoreOf(this.stage.track)) * 1000;
  }

  scrub(ms: number | null): void {
    if (!this.stage) return;
    if (ms === null) {
      if (this.scrubbed !== null) this.drums.kick(0, 0, 1);
      this.linger = LINGER;
    } else {
      this.scrubbed = ms / 1000;
      this.linger = Infinity;
    }
  }

  set pointerX(x: number) {
    this.P.pointerX = x;
  }

  // ---------- running ----------

  resize(w: number, h: number, inset: Inset): void {
    this.setSize(w, h, inset);
    this.aim();
    this.heads.set(this.heads.to);
    forgetWidths();
    this.wake();
    // A new size empties the canvas, and the next frame would come after the window has shown that.
    if (this.stopNews) this.frame(0);
  }

  private setSize(w: number, h: number, inset: Inset): void {
    const L = computeLayout(w, h, inset, this.loop.governor.dpr);
    this.layout = L;
    this.P.L = L;
    this.canvas.width = Math.round(w * L.dpr);
    this.canvas.height = Math.round(h * L.dpr);
    this.route.setLayout(L);
  }

  start(): void {
    if (this.stopNews) return;
    if (import.meta.env.DEV) window.__horizon = this;
    this.stopNews = onLandNews(() => this.loop.draw());
    void document.fonts?.ready.then(() => {
      forgetWidths();
      this.loop.draw();
    });
    this.loop.start();
  }

  stop(): void {
    this.loop.stop();
    this.stopNews?.();
    this.stopNews = null;
    this.timeouts.forEach(clearTimeout);
    this.timeouts.clear();
    if (window.__horizon === this) delete window.__horizon;
  }

  wake(): void {
    this.loop.wake();
  }

  // ---------- every frame ----------

  private frame(dt: number): void {
    const { P, S, sun, ground, route } = this;
    P.dt = dt;
    if (!P.calm) P.time += dt;
    this.stageAge += dt;
    this.skyAge += dt;
    if (this.skyAge > SKY_EVERY) this.readSky();
    this.opening(dt);

    const score = this.stage && scoreOf(this.stage.track);
    const kicked = this.listen(score, dt);
    this.moving = this.step(dt);
    P.q = clamp(this.dive.x);
    P.f = clamp(this.flat.x);
    P.p = clamp(this.page.x);
    this.tendLands();
    this.placeSun(score, dt);
    P.stage = this.stage?.land ?? null;
    P.playing = this.playing;
    P.beat = this.drums.beat.x;
    P.hop = this.drums.hop.x;
    S.lands = ground.lands;
    S.travel = ground.travel.x;
    S.rows = route.rows;
    S.carried = route.carried;
    S.stageHidden = P.q > 0.995 || this.whip !== null;
    this.quiet += ((this.singing ? 0 : 1) - this.quiet) * Math.min(1, dt * 4);

    this.paint(score, kicked);
    sun.sink(dt, this.layout.h);
    this.write(score);
    this.tellFront();
  }

  private readSky(): void {
    this.skyAge = 0;
    this.P.sky = skyAt(skyHour(this.input.theme));
  }

  private begin(): void {
    this.open.on = true;
    if (this.input.calm) this.open.t = OPENING.hint;
  }

  /** First a line, then the sun, the ridges from the far ones to the near, and the clouds. */
  private opening(dt: number): void {
    const { open, ground } = this;
    if (!open.on) {
      open.waited += dt;
      if (open.waited > LATEST_OPENING) this.begin();
      return;
    }
    if (this.told.has('land')) return;
    open.t += dt;
    if (open.t < OPENING.hint || this.input.place.loading) return;
    const { view, searching, menu, calm } = this.input;
    if (view !== 'land' || searching || menu || ground.count < 2) return;
    this.told.add('land');
    this.events.hint('land', this.layout.wide ? 'Scroll, or pull the land towards you' : 'Pull the land towards you');
    // A little push shows that the land can move.
    if (!calm && ground.travel.to === 0 && ground.travel.still && this.loop.idle > 1) ground.travel.v = 2.1;
  }

  /** Moves the clock and hears the drums. True when the low drum was struck since the last frame. */
  private listen(score: Score | null, dt: number): boolean {
    const before = this.clock;
    const real = playheadMs() / 1000;
    this.linger -= dt;
    // A seek takes a moment; until then the sun stays where the finger left it.
    if (this.scrubbed !== null && (this.linger <= 0 || (this.linger < LINGER && Math.abs(real - this.scrubbed) < 1))) this.scrubbed = null;
    this.clock = this.scrubbed ?? real;

    const { drums, P, playing } = this;
    const kicked = score !== null && playing && this.scrubbed === null && drums.hear(score, before, this.clock);
    drums.step(dt, P.time, score && playing ? score.level(this.clock) : 0, P.calm);

    const far = Math.abs(this.clock - this.later);
    this.later += (this.clock - this.later) * Math.min(1, dt * (far > 1.2 ? 7 : this.playing ? 60 : 5));
    if (Math.abs(this.clock - this.later) < 0.0005) this.later = this.clock;
    return kicked;
  }

  /** Steps every spring. True while the picture is on its way somewhere. */
  private step(dt: number): boolean {
    const { sun, open, ground, route } = this;
    const risen = open.t > OPENING.sun;
    sun.rise.to = !risen ? 0 : this.dawn ? DAWN : 1;
    let moving = open.t < OPENING.done;
    for (const spring of [this.dive, this.flat, this.page, this.heads, sun.rise]) if (move(spring, dt)) moving = true;
    if (ground.step(dt, open.on, this.input.calm)) moving = true;
    if (route.step(dt, ground.lands)) moving = true;
    if (this.whip) {
      this.whip.p.step(dt);
      if (this.whip.p.x > 0.995) this.whip = null;
      moving = true;
    }
    return moving || sun.setting !== null || this.scrubbed !== null || Math.abs(this.clock - this.later) > 0.05;
  }

  /** Makes the ridges and rows that come into sight and forgets those that left it. */
  private tendLands(): void {
    const { ground, route, stage } = this;
    const laid = this.flat.to === 1 || this.flat.x > 0.002;
    const before = ground.lands.length;
    ground.fill();
    // Those that came by travelling may be in the queue as well.
    for (let i = before; i < ground.lands.length; i += 1) route.seatNew(ground.lands[i]);
    if (laid) {
      const { lo, hi } = route.seen;
      for (let i = lo; i <= hi; i += 1) this.ensureLand(route.list[i].entry);
    }
    ground.raiseStranger(stage && this.dive.to === 1 ? stage.land : null);
    ground.prune((land) => land === stage?.land || (laid && route.needs(land)));
    this.second -= this.P.dt;
    if (!laid) return;
    if (this.second <= 0) {
      this.second = 1;
      const times = routeTimes();
      this.times = new Map(this.input.queue.map((e, i) => [e.key, times[i]]));
    }
    for (const land of ground.lands) land.when = this.times.get(land.key) ?? '';
  }

  private duration(score: Score): number {
    return score.dur > 0 ? score.dur : 1;
  }

  private placeSun(score: Score | null, dt: number): void {
    const { sun, layout: L, P } = this;
    const { rows } = this.route;
    if (score) {
      const part = clamp(this.clock / this.duration(score));
      if (this.scrubbed !== null) {
        sun.p.set(part);
      } else {
        // While the song just plays this small step is no reason for more frames.
        if (Math.abs(part - sun.p.x) > 0.005) this.moving = true;
        sun.p.to = part;
        sun.p.step(dt);
      }
    }
    const q = this.dive.x;
    const spot = score ? sunSpot(L, rows, sun.p.x, q, P.f, P.p) : restingSpot(L, rows, P.p);
    const held = this.scrubbed !== null && this.linger > LINGER ? 0.12 : 0;
    sun.place(spot, mix(L.horizon, L.songLine, P.q), 1 + this.drums.beat.x * 0.055 + held);
    P.sun.x = sun.x;
    P.sun.y = sun.y;
    P.sun.r = sun.r;
    P.sun.rise = sun.rise.x;
  }

  // ---------- painting ----------

  private paint(score: Score | null, kicked: boolean): void {
    const { P, layout: L } = this;
    const { g, q, f, p, stage } = P;
    g.setTransform(L.dpr, 0, 0, L.dpr, 0, 0);
    g.globalAlpha = 1;
    const c = paintSky(P, this.drums.rings);
    const { setting } = this.sun;
    if (setting) paintDisc(g, setting.land, setting.x, setting.y, setting.r, L.wide);

    if (p < 0.5 && f < 0.5) this.paintSun();
    if (stage && score && q > 0.01) this.air.paint(P, stage, score, this.later, this.quiet * (1 - f) * (1 - p));
    if (p < 0.98) paintLands(P, this.S);
    if (p < 0.5 && f >= 0.5) this.paintSun();
    if (score && this.stage && q > 0.01) this.paintSongs(this.stage, score, kicked);
    if (p > 0.001) {
      if (p >= 0.5) this.paintSun();
      paintPageRidge(P, this.input.paper);
    }

    const cloud = stage ? blend(c[6], stage.colors.cloud, smooth(q)) : c[6];
    paintClouds(P, cloud, this.heads.x * smooth((this.open.t - 0.45) / 0.6));
    if (this.open.t < 0.75) this.paintFirstLine();
  }

  private paintSun(): void {
    const { g, stage, sun, L } = this.P;
    if (stage) paintDisc(g, stage, sun.x, sun.y, sun.r, L.wide);
    else paintPlainSun(this.P);
  }

  private paintSongs(stage: Stage, score: Score, kicked: boolean): void {
    const { P, whip } = this;
    const { L, q } = P;
    const now: SongPaint = { land: stage.land, score, t: this.later, cell: stage.cell, shift: 0, far: q > 0.995, doneX: this.sun.x };
    if (whip) {
      const doneAt = (s: Score, t: number) => L.w * (L.side + (1 - L.side * 2) * clamp(t / this.duration(s)));
      const wide = L.w * 1.5;
      const p = whip.p.x;
      const { from, score: old, t, cell, dir } = whip;
      paintSong(P, { land: from, score: old, t, cell, shift: -dir * p * wide, far: true, doneX: doneAt(old, t) });
      now.shift = dir * (1 - p) * wide;
      now.far = true;
      now.doneX = doneAt(score, this.later);
    }
    paintSong(P, now);
    if (q > 0.05) paintDiamond(P, now, this.sparks, kicked);
  }

  /** Before anything else there is only a line. */
  private paintFirstLine(): void {
    const { g, L } = this.P;
    const { t } = this.open;
    const w = L.w * smooth(t / 0.34);
    g.fillStyle = `rgba(255,255,255,${0.9 * (1 - smooth((t - 0.5) / 0.25))})`;
    g.fillRect((L.w - w) / 2, L.horizon + 1, w, 2.5);
  }

  // ---------- told to the app ----------

  private write(score: Score | null): void {
    const ink = writeOver(this.layers, this.P, this.input, this.ground, {
      open: smooth((this.open.t - OPENING.written) / 0.3),
      clock: this.clock,
      dur: score?.dur ?? 0,
    });
    const dark = light(ink) > 140;
    if (dark === this.darkBars) return;
    this.darkBars = dark;
    this.events.bars(dark);
  }

  private tellFront(): void {
    const { front } = this.ground;
    if (front === this.lastFront) return;
    this.lastFront = front;
    this.events.front(front);
  }
}
