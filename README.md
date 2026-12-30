# EliteCut

A fast video editor that runs in the browser. Media never leaves your machine: decoding, compositing and encoding all happen locally, using WebCodecs and WebGL2.

## Features
- Import video, audio and images; projects save themselves in the browser
- Multi-track timeline with an overview strip: insert, append, place on top, move, trim, split, ripple delete, snapping
- Real-time preview with titles, crossfade, dip to black and wipe
- Track mixer and level meters
- MP4 export (H.264 with AAC) at 720p, 1080p or 4K, rendered in a Web Worker
- Undo and redo, and keyboard shortcuts for most actions (see Help)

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
- `src/ui`: the interface
