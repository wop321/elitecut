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

## Local AI
- **Transcribe** (Timeline menu, or the Titles panel): turns speech into captions on the timeline, in about 70 languages, using [TinyASR](https://huggingface.co/TelegramMessenger/TinyASR)
- **Smart Mask** (Effects panel, Inspector, Fusion and Color): click a person or object and the mask follows it, using [EdgeTAM](https://huggingface.co/onnx-community/EdgeTAM-ONNX). Cut the subject out, or keep effects and color to one area
- **Text to Speech** (Timeline menu, or the Titles panel): reads English text aloud in ten voices and puts it on the timeline, using [Kitten TTS 2 Nano](https://huggingface.co/KittenML/kitten-tts-2-nano)

All three run on your processor. Each model (30 to 40 MB) downloads the first time you use it, from Hugging Face and, for the pronunciation dictionary, GitHub, then works offline. Your footage, sound and text are never sent anywhere.

Exports copy unedited H.264 footage as it is and re-encode only what changed. Projects save themselves in the browser. See Help for keyboard shortcuts.

## Run it
```
npm install
npm run dev
```
Use a current version of Chrome or Edge. `npm test` runs the unit tests and `npm run build` makes a production build. Serve it with the headers `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`, which let the AI models use several processor cores.

## How it works
- `src/model`: timeline data and pure edit operations
- `src/engine/renderGraph.ts`: decides what is visible at a given time, for both preview and export
- `src/engine`: decoding (Mediabunny), the WebGL2 compositor, playback, audio and the export worker
- `src/engine/export`: the export worker, including smart copying of H.264
- `src/ai`: speech, mask and voice models, which run in workers. `public/tinyasr` holds TinyASR's own WebAssembly build (Apache-2.0). `pronounce.ts` is ported from [misaki](https://github.com/hexgrad/misaki) and `spokenText.ts` from [KittenTTS](https://github.com/KittenML/KittenTTS) (both Apache-2.0)
- `src/pages`, `src/ui`: the interface
