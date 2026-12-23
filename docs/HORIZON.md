# Horizon

Horizon is the interface of the app on phone and desktop. Every song is a piece of land cut from paper, its skyline drawn
from how loud the song is, in its cover's colours. Browsing travels over the ridges: near is heard lately, far is long ago,
signposts say when. The playing song's cover is the sun. Tap it to go down into the song. Pull up, or press "Music until",
and the ridges lie flat as the queue, called the route. Other screens (library, sound, plugins, settings, remote) are pages of
paper that rise over the nearest ridge.

## Where things live (`src/horizon/`)

- `Horizon.tsx` owns the canvas, creates one `Scene`, attaches `input.ts`, and lays the DOM parts over the canvas.
- `scene.ts` and `scene/` run every frame (ground, drums, hands, route, sun, written words, pace, plan). The scene never reads React.
- `store.ts` is the state of the shell: the view (`land`, `song`, `route`, `page`), places, notes, sheets and the way back.
  `useNavigationStore.activeTab` stays the truth for the view.
- `input.ts` turns touch, mouse, wheel and keys into moves for the scene.
- `ridges.ts`, `lands.ts`, `songland.ts`, `air.ts`, `sky.ts`, `things.ts`, `terrain.ts`: shapes, lands, birds, kite, clouds, stars.
- `color.ts`, `palette.ts`, `layout.ts`, `cut.ts`, `lettering.ts`, `spring.ts`, `math.ts`: colours, sizes, springs, lettering.
- `ui/`: what is written over the canvas. `TopBar`, `PlaceNames`, `SearchBar`, `CloudMenu` (top); `Stand`, `PlaceSheet` (land);
  `SongPanel`, `Words`, `SongSheet` (song); `RoutePanel` (route); `PagePanel`, `Notices`, `Note` (pages and messages).
  `SceneContext.tsx` hands elements to the scene through `useLayer`.
- `data/`: `places.ts` and `usePlace.ts` (which songs stand where), `heard.ts` (songs by when they were last heard),
  `score.ts` (loudness, beats, words timing), `route.ts` (the queue as rows and clock times), `actions.ts` (play, add, remove),
  `fillTape.ts` (adds songs until a time is covered).
- `types.ts` is the contract between these files.

## How a frame is made

React never draws. `Horizon.tsx` sends the truth with `scene.set({...})`: the view, `P.q` (land to song), `P.f` (land to route)
and `P.p` (land to page). Each animation frame `Scene.frame` moves the springs, draws the sky, the ridges and the sun on the
canvas, and writes the style (opacity, transform, colour) of the DOM layers that move every frame. The clock comes from
`playheadMs()` in `components/tape/playhead.ts`; the sound of a song from `scoreOf(track)` in `data/score.ts`.

## Song data

- Songs come from the plugins through `services/tauri.ts` and the Zustand stores, the same on desktop and Android.
- The shape of each song (its loudness curve) and its words come from `components/tape/tapeData.ts` (`waveOf`, `wordsOf`).
- The cover colours come from `components/tape/coverColors.ts`. Covers are cut round in `lands.ts`.
- Nothing may be playing. Then the sun is plain light at the horizon and the song view is not reachable.
- Drums are only sometimes known (`Score.kicks`, `snares`). Without them nothing pretends to keep the beat.

## The splash

`src/splash/splash.ts` (`playSplash`) runs the splash when the app starts, and `opening.ts` draws the opening of the land
behind it. On Android `services/systemBars.ts` sets the bar icons; `MainActivity.kt` starts them light over the dark launch screen.

## Dev options of the mock

Open the app with `?localMock=1` in development. It fakes the Tauri bridge (`src/dev/localMock.ts`):

- `hour=16.5`: the hour of the day that the sky is drawn for (`sky.ts`).
- `at=40`: where the first song starts, in seconds.
- `playing=0`: the queue is there, but nothing is playing.
- `library=empty` or `library=big`: an empty library, or 3000 songs.
- `covers=<url>`: a folder of covers instead of the generated ones.
- `splash=0`: no splash.

Example: `http://localhost:1420/?localMock=1&hour=16.5&at=40&splash=0&covers=http://localhost:8125`

## Testing

- Unit tests: `src/horizon/__tests__/` (vitest, node environment). Pure functions and `renderToStaticMarkup` for markup.
- Run `npx vitest run src/horizon` and `npx tsc --noEmit`.
- Visual checks: Playwright against the dev server with the mock options above, at 360x640, 412x915 and 1280x800,
  light and dark (`localStorage` key `cueform_theme_v1`, or the Day/Night words in the menu).
- Touch targets are at least 44 px. Every button has a name for screen readers.
