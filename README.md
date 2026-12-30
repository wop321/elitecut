# EliteCut

A fast video editor that runs in the browser. Media never leaves your machine: decoding, compositing and encoding all happen locally, using WebCodecs and WebGL2.

## Pages
- **Media:** view clips, set in and out points, see file details
- **Photo:** adjust stills and save them as JPEG or PNG
- **Cut** and **Edit:** two layouts for a multi-track timeline with trimming, blade, snapping, markers, titles, transitions and keyframes
- **Fusion:** chain blur, glow, chroma key and other effects as nodes
- **Color:** wheels, curves, looks and scopes
- **Fairlight:** track mixer with equalizer, pan, solo and meters
- **Deliver:** render queue for H.264, H.265, AV1 and VP9

Exports copy unedited H.264 footage as it is and re-encode only what changed. Projects save themselves in the browser. See Help for keyboard shortcuts.

## Run it
```
npm install
npm run dev
```
Use a current version of Chrome or Edge. `npm test` runs the unit tests and `npm run build` makes a production build.

## How it works
- `src/model`: timeline data and pure edit operations
- `src/engine/renderGraph.ts`: decides what is visible at a given time, for both preview and export
- `src/engine`: decoding (Mediabunny), the WebGL2 compositor, playback, audio and the export worker
- `src/engine/export`: the export worker, including smart copying of H.264
- `src/pages`, `src/ui`: the interface
