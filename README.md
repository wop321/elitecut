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

## Titles
The Titles panel has over 60 animated presets, which play while you point at them. Click one to add it, or restyle titles you have selected. In the Inspector:
- **Text:** font, size and spacing. The plus beside the font adds your own font files (TTF, OTF, WOFF), which are saved for all projects. Select some words to give only those their own look
- **Animate:** 23 ways for letters, words or lines to come in and go out, such as slide, typewriter, draw on, box reveal and shatter, and 13 live motions, such as drip, scribble and 3D tilt. All of them can be combined
- **Style:** gradient, outline, shadow, light sweep, bevel and glow, with looks such as Gold and Chrome
- **Tools:** your own presets, counters, and word times to follow a voice. Captions made from speech already have their word times
- **Settings:** zoom, position, rotation, flip and composite modes, which other clips have too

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

## Desktop app
The [`desktop`](https://github.com/wop321/elitecut/tree/desktop) branch has a Windows app with a native Rust engine for faster exports. It shares the code in `src` with this version, which leaves the engine's parts of it unused.

## How it works
- `src/model`: timeline data and pure edit operations
- `src/engine/renderGraph.ts`: decides what is visible at a given time, for both preview and export
- `src/engine/text`: lays out titles and draws their letters. `src/model/text.ts` lists every effect with its settings, and `src/model/textPresets.ts` the presets
- `src/engine`: decoding (Mediabunny), the WebGL2 compositor, playback, audio and the export worker
- `src/engine/gpu.ts`: the WebGL2 side of the compositor. `src/engine/shaders.ts` has its shaders, which the desktop branch repeats for Direct3D
- `src/engine/export`: the export worker, including smart copying of H.264. `recorder.ts` and `native.ts` send the same drawing steps to the desktop app's exporter
- `src/ai`: speech, mask and voice models, which run in workers. `public/tinyasr` holds TinyASR's own WebAssembly build (Apache-2.0). `pronounce.ts` is ported from [misaki](https://github.com/hexgrad/misaki) and `spokenText.ts` from [KittenTTS](https://github.com/KittenML/KittenTTS) (both Apache-2.0)
- `src/pages`, `src/ui`: the interface
