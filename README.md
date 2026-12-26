# waveform-visualizer

A zero-build, ES-module canvas waveform visualizer with a reusable React / Next.js `<Waveform />` component, full TypeScript declarations, preset & custom gradients, dark/light modes, and Web Audio input support.

## Install

Install directly from GitHub or a local path:

```bash
# From GitHub
npm install github:aryank11035/waveform

# Or from a local checkout
npm install ../waveform
```

## Quick Start (React / Next.js)

`Waveform` ships with `"use client"` and uses plain `React.createElement` (no JSX build step required), so it works out of the box in Next.js App Router, Vite, and React 18+.

Make sure the parent container has an explicit height (the canvas fills `100% × 100%`).

```tsx
import { useRef, useState } from "react"
import { Waveform, type WaveformHandle } from "waveform-visualizer"

export default function Demo() {
  const waveRef = useRef<WaveformHandle>(null)
  const [mic, setMic] = useState(false)
  const [gradient, setGradient] = useState("sunset")

  return (
    <div style={{ width: "100%", height: 400, position: "relative" }}>
      <Waveform
        ref={waveRef}
        gradient={gradient}
        colorMode="dark"
        mic={mic}
        alwaysShowGradient={false}
        onAudioStatusChange={(status) => console.log("audio:", status)}
        onGradientChange={setGradient}
      />

      <div style={{ position: "absolute", top: 16, left: 16, display: "flex", gap: 8 }}>
        <button onClick={() => setMic((v) => !v)}>
          {mic ? "Stop mic" : "Use mic"}
        </button>
        <button onClick={() => waveRef.current?.triggerNote(60, 0.9)}>
          Trigger C4
        </button>
        <button onClick={() => waveRef.current?.nextGradient()}>
          Next gradient
        </button>
      </div>
    </div>
  )
}
```

### Visualizing an `<audio>` element

```tsx
import { useState } from "react"
import { Waveform } from "waveform-visualizer"

export function AudioPlayer({ src }: { src: string }) {
  const [audioEl, setAudioEl] = useState<HTMLAudioElement | null>(null)

  return (
    <div style={{ height: 300 }}>
      <audio ref={setAudioEl} src={src} controls />
      <Waveform mediaElement={audioEl} gradient="ocean" />
    </div>
  )
}
```

## Props

| Prop | Type | Default | Description |
| --- | --- | --- | --- |
| `gradient` | `"sunset" \| "ocean" \| "aurora" \| "dusk" \| "ember" \| string[]` | `"sunset"` | Preset gradient name or array of hex stops |
| `colorMode` | `"dark" \| "light"` | `"dark"` | Background/stroke theme (`#000000` or `#ffffff`) |
| `alwaysShowGradient` | `boolean` | `false` | Show gradient fills even when idle |
| `showPlusBackground` | `boolean` | `false` | Draw the subtle centered plus motif behind lines |
| `backgroundColor` | `string` | auto | Override the canvas clear/mask background color |
| `mic` | `boolean` | `false` | Start/stop microphone capture declaratively |
| `micConstraints` | `MediaTrackConstraints` | `undefined` | Extra constraints passed to `getUserMedia` |
| `stream` | `MediaStream \| null` | `null` | Connect an external `MediaStream` |
| `monitorStream` | `boolean` | `false` | Route `stream` audio to speakers |
| `mediaElement` | `HTMLMediaElement \| RefObject \| null` | `null` | Connect an `<audio>` or `<video>` element |
| `audioNode` | `AudioNode \| null` | `null` | Connect an existing Web Audio node |
| `gain` | `number` | `1.2` | Multiplier for incoming audio levels |
| `threshold` | `number` | `0.02` | Minimum level before lines animate |
| `mirror` | `boolean` | `true` | Mirror frequency bands from the center |
| `levels` | `ArrayLike<number> \| null` | `null` | Drive lines directly with external `0..1` levels |
| `midi` | `MidiInput \| null` | `null` | Parse and play a `.mid` `File`, `Blob`, `ArrayBuffer`, `Uint8Array`, URL, or `ParsedMidi` |
| `loopMidi` | `boolean` | `false` | Loop MIDI playback when `midi` finishes |
| `audioOptions` | `AudioInputOptions` | `undefined` | Analyser options (`fftSize`, `smoothing`, `minHz`, `maxHz`, etc.) |
| `onAudioStatusChange` | `(status, error) => void` | `undefined` | Called on `idle \| requesting \| active \| denied \| error` |
| `onGradientChange` | `(gradient) => void` | `undefined` | Called when gradient changes via ref methods |
| `onMidiNote` | `(note, velocity) => void` | `undefined` | Called whenever a MIDI note triggers the wave (use to drive audio/UI) |
| `onMidiEnd` | `() => void` | `undefined` | Called when non-looping MIDI playback finishes |
| `className` | `string` | `undefined` | CSS class on `<canvas>` |
| `style` | `CSSProperties` | `100% × 100%` | Inline styles on `<canvas>` |
| `ariaLabel` | `string` | `"Audio waveform visualizer"` | Accessible label for the `<canvas>` |

## Ref Handle (`WaveformHandle`)

- `triggerNote(midi, velocity?)` — pulse lines for a MIDI note (velocity `0..1`, default `0.8`)
- `playMidi(input, options?)` — parse and play a `.mid` `File`, `Blob`, `ArrayBuffer`, `Uint8Array`, URL, `ParsedMidi`, or notes array
- `stopMidi()` — stop active MIDI playback
- `startMic(constraints?)` — imperatively start microphone input
- `stopMic()` — imperatively stop active audio input
- `setGradient(gradient)` — switch to a preset name or hex stop array
- `nextGradient()` — cycle to the next preset gradient and return its name
- `getAudioInput()` / `getLineGroup()` / `getCanvas()` — access underlying instances

## MIDI File Parsing (Browser & Node)

```ts
import {
  parseMidi,
  parseMidiFile,
  notesToLevels,
  midiToName,
  midiFromName,
  MidiPlayer
} from "waveform-visualizer"

// From a <input type="file" accept=".mid" /> upload or URL:
const parsed = await parseMidiFile(file)
// parsed.notes -> [{ midi: 60, name: "C4", channel: 0, track: 0, beat: 0, time: 0, duration: 0.5, velocity: 0.78 }, ...]

// Or synchronously from ArrayBuffer / Uint8Array / Buffer:
const parsedSync = parseMidi(uint8Array)

// Or convert a timestamp into numeric 0..1 wave levels:
const levels = notesToLevels(parsed.notes, currentTimeSeconds, 22)
```

## Vanilla JS Usage

You can still import the core modules directly without React:

```js
import { LineGroup } from "waveform-visualizer/linegroup"
import { AudioInput } from "waveform-visualizer/audio-input"
import { GRADIENT_NAMES } from "waveform-visualizer/gradients"
import { parseMidi, parseMidiFile, notesToLevels } from "waveform-visualizer/midi"
```

## Notes

- Microphone capture (`mic` / `startMic()`) requires HTTPS or `localhost`.
- For `<audio>` elements, the package caches each `MediaElementAudioSourceNode` in a `WeakMap` so React Strict Mode remounts reconnect without throwing `InvalidStateError`.
- Existing standalone demo remains available via `index.html` and `app.js`.
