import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import { LineGroup } from "../linegroup.js"
import { Line } from "../line.js"
import { Point } from "../point.js"
import { AudioInput } from "../audio-input.js"
import {
    GRADIENTS,
    DEFAULT_GRADIENT,
    GRADIENT_NAMES,
    resolveGradient,
    sampleGradient
} from "../gradients.js"
import {
    parseMidi,
    parseMidiFile,
    midiToName,
    midiFromName,
    notesToLevels,
    MidiPlayer
} from "../midi.js"
import { notes as songReferenceNotes } from "../note-events.js"

function createMockCtx() {
    const calls = { fill: 0, stroke: 0, gradients: 0 }
    return {
        calls,
        fillStyle: "",
        strokeStyle: "",
        lineWidth: 1,
        lineCap: "butt",
        beginPath() {},
        closePath() {},
        moveTo() {},
        lineTo() {},
        quadraticCurveTo() {},
        fill() { calls.fill += 1 },
        stroke() { calls.stroke += 1 },
        fillRect() {},
        createLinearGradient() {
            calls.gradients += 1
            return { addColorStop() {} }
        }
    }
}

function createMockAudioContext(sampleRate = 48000, fftSize = 512) {
    const frequencyBins = new Uint8Array(fftSize / 2).fill(128)
    const timeDomain = new Uint8Array(fftSize).fill(160)
    const analyser = {
        context: null,
        fftSize,
        smoothingTimeConstant: 0.8,
        minDecibels: -90,
        maxDecibels: -10,
        get frequencyBinCount() { return this.fftSize / 2 },
        getByteFrequencyData(arr) { arr.set(frequencyBins) },
        getByteTimeDomainData(arr) { arr.set(timeDomain) },
        disconnect() {}
    }
    const ctx = {
        sampleRate,
        state: "running",
        createAnalyser() {
            analyser.context = ctx
            return analyser
        },
        resume: async () => {},
        close: async () => { ctx.state = "closed" }
    }
    const sourceNode = {
        context: ctx,
        connected: false,
        connect() { this.connected = true },
        disconnect() { this.connected = false }
    }
    return { ctx, analyser, sourceNode }
}

test("package.json exports and files exist on disk", () => {
    const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"))
    assert.equal(pkg.type, "module")
    assert.ok(pkg.exports && Object.keys(pkg.exports).length > 0)

    for (const [subpath, target] of Object.entries(pkg.exports)) {
        const paths = typeof target === "string" ? [target] : Object.values(target)
        for (const p of paths) {
            assert.ok(fs.existsSync(new URL(`../${p}`, import.meta.url)), `Missing export ${subpath} -> ${p}`)
        }
    }

    for (const file of pkg.files) {
        assert.ok(fs.existsSync(new URL(`../${file}`, import.meta.url)), `Missing file entry: ${file}`)
    }
})

test("gradients helpers resolve presets, custom arrays, and sample stops", () => {
    assert.equal(DEFAULT_GRADIENT, "sunset")
    assert.ok(GRADIENT_NAMES.includes("sunset"))
    assert.ok(GRADIENTS.ocean.stops.length >= 2)

    const preset = resolveGradient("aurora")
    assert.equal(preset.name, "aurora")
    assert.deepEqual(preset.stops, GRADIENTS.aurora.stops)

    const fallback = resolveGradient("does-not-exist")
    assert.equal(fallback.name, DEFAULT_GRADIENT)

    const custom = resolveGradient(["#000000", "#ffffff"])
    assert.equal(custom.name, "custom")
    assert.equal(sampleGradient(custom.stops, 0), "#000000")
    assert.equal(sampleGradient(custom.stops, 0.5), "#808080")
    assert.equal(sampleGradient(custom.stops, 1), "#ffffff")
    assert.equal(sampleGradient(custom.stops, 5), "#ffffff")
    assert.equal(sampleGradient(custom.stops, -5), "#000000")
    assert.equal(sampleGradient(["#123456"], 0.7), "#123456")
    assert.equal(sampleGradient([], 0.5), "#ffffff")
})

test("Point oscillates within envelope and stays flat outside radius", () => {
    const inside = new Point(0, 50, 100, 20, 50, 100, 0)
    assert.equal(inside.envelope, 1)
    inside.update()
    assert.notEqual(inside.y, 100)

    const outside = new Point(0, 300, 100, 20, 50, 100, 0)
    assert.equal(outside.envelope, 0)
    outside.update()
    assert.equal(outside.y, 100)
})

test("Line handles energy decay, clamping, and drawing", () => {
    const line = new Line("#ffffff", 1, 100, 0, 10, 0, 32)
    line.resize(400, 200)
    assert.equal(line.points.length, 32)

    line.addEnergy(0.7, "#ff0000", 3)
    assert.equal(line.energy, 0.7)
    line.addEnergy(0.8, "#00ff00", 0)
    assert.equal(line.energy, 1)

    line.setEnergy(0.2, "#0000ff")
    assert.equal(line.energy, 1)

    const before = line.energy
    line.update()
    assert.ok(line.energy < before)
    assert.ok(Number.isFinite(line.getYAt(200)))

    const ctx = createMockCtx()
    line.draw(ctx, 200)
    assert.equal(ctx.calls.fill, 1)
    assert.equal(ctx.calls.stroke, 1)
    assert.equal(ctx.calls.gradients, 1)
})

test("LineGroup handles responsive sizing, appearance, notes, levels, and draw", () => {
    const group = new LineGroup("sunset")

    group.resize(600, 300)
    assert.equal(group.totalLines, 16)

    group.resize(1200, 400)
    assert.equal(group.totalLines, 22)

    group.resize(1600, 500)
    assert.equal(group.totalLines, 30)

    group.setColorMode("light")
    assert.equal(group.colorMode, "light")
    assert.equal(group.lines[0].backgroundColor, "#ffffff")

    group.setAlwaysShowGradient(true)
    assert.equal(group.alwaysShowGradient, true)

    group.setGradient(["#112233", "#ddeeff"])
    assert.equal(group.gradientName, "custom")

    group.triggerNote(60, 0.9)
    assert.ok(group.lines.some((l) => l.energy > 0.5))

    const levels = new Float32Array(group.totalLines).fill(0.4)
    group.applyLevels(levels, { gain: 1.5, threshold: 0.02, mirror: true })
    assert.ok(group.lines.every((l) => l.energy >= 0.59))

    group.update()
    const idx = group.getLineIndexAt(800, 250)
    assert.ok(idx >= 0 && idx < group.totalLines)

    const ctx = createMockCtx()
    group.draw(ctx)
    assert.equal(ctx.calls.fill, group.totalLines)
    assert.equal(ctx.calls.stroke, group.totalLines)
})

test("AudioInput connects AudioNode and produces levels, waveform, and energy", () => {
    const statuses = []
    const audio = new AudioInput({
        fftSize: 512,
        onStatusChange: (s) => statuses.push(s)
    })
    assert.equal(audio.status, "idle")

    const { ctx, sourceNode } = createMockAudioContext(48000, 512)
    audio.connectNode(sourceNode, ctx)
    assert.equal(audio.status, "active")
    assert.equal(sourceNode.connected, true)

    const levels = audio.getLevels(16)
    assert.equal(levels.length, 16)
    assert.ok(levels.every((v) => v > 0 && v <= 1))

    const wave = audio.getWaveform(32)
    assert.equal(wave.length, 32)
    assert.ok(wave.every((v) => v > 0 && v < 1))

    const energy = audio.getEnergy()
    assert.ok(energy > 0 && energy <= 1)

    audio.stop()
    assert.equal(audio.status, "idle")
    assert.equal(sourceNode.connected, false)
    assert.deepEqual(statuses, ["idle", "active", "idle"])

    audio.destroy()
    // Should not close external context it does not own
    assert.equal(ctx.state, "running")
})

test("midiToName and midiFromName round-trip including sharps and flats", () => {
    assert.equal(midiToName(60), "C4")
    assert.equal(midiToName(69), "A4")
    assert.equal(midiFromName("C4"), 60)
    assert.equal(midiFromName("A4"), 69)
    assert.equal(midiFromName("C#4"), 61)
    assert.equal(midiFromName("Db4"), 61)
    assert.equal(midiFromName("Bb3"), 58)
    assert.equal(midiFromName("not-a-note"), null)
})

test("parseMidi parses real song.mid accurately and covers all reference notes", () => {
    const bytes = fs.readFileSync(new URL("../song.mid", import.meta.url))
    const parsed = parseMidi(bytes)

    assert.ok(parsed.notes.length >= songReferenceNotes.length)
    assert.ok(parsed.ticksPerBeat > 0)
    assert.ok(parsed.duration > 0)
    assert.ok(parsed.tempoEvents.length >= 1)

    for (let i = 0; i < parsed.notes.length; i++) {
        const note = parsed.notes[i]
        assert.equal(typeof note.midi, "number")
        assert.ok(note.midi >= 0 && note.midi <= 127)
        assert.equal(note.name, midiToName(note.midi))
        assert.ok(note.velocity > 0 && note.velocity <= 1)
        assert.ok(note.duration >= 0)
    }

    // note-events.js was trimmed to start at beat 0 (4 beats earlier than song.mid)
    const beatOffset = parsed.notes[0].beat - songReferenceNotes[0].beat
    const parsedKeys = new Set(parsed.notes.map((n) => `${n.name}@${n.beat.toFixed(4)}`))
    for (const refNote of songReferenceNotes) {
        const key = `${refNote.name}@${(refNote.beat + beatOffset).toFixed(4)}`
        assert.ok(parsedKeys.has(key), `Missing reference note ${key}`)
    }
})

test("parseMidi handles tempo changes, 1-byte events, SysEx, and overlapping notes", () => {
    // Format 0, 1 track, 480 ticks per beat
    const header = [
        0x4d, 0x54, 0x68, 0x64, // MThd
        0x00, 0x00, 0x00, 0x06, // length 6
        0x00, 0x00,             // format 0
        0x00, 0x01,             // 1 track
        0x01, 0xe0              // 480 ticks/beat
    ]
    const trackData = [
        // tick 0: Tempo 120 BPM (500000 = 0x07A120)
        0x00, 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20,
        // tick 0: Program Change (1 data byte)
        0x00, 0xc0, 0x05,
        // tick 0: Channel Pressure (1 data byte)
        0x00, 0xd0, 0x40,
        // tick 0: SysEx (length 2)
        0x00, 0xf0, 0x02, 0x7e, 0x7f,
        // tick 0: Note On C4 (60) vel 100
        0x00, 0x90, 0x3c, 0x64,
        // tick 240 (0x81 0x70): Note On C4 (60) vel 80 (overlapping same pitch!)
        0x81, 0x70, 0x90, 0x3c, 0x50,
        // tick 480 (+240): Tempo 60 BPM (1000000 = 0x0F4240)
        0x81, 0x70, 0xff, 0x51, 0x03, 0x0f, 0x42, 0x40,
        // tick 480 (+0): Note Off first C4
        0x00, 0x80, 0x3c, 0x00,
        // tick 960 (+480): Note Off second C4 (1 beat at 60 BPM = +1.0s)
        0x83, 0x60, 0x90, 0x3c, 0x00,
        // End of track
        0x00, 0xff, 0x2f, 0x00
    ]
    const len = trackData.length
    const track = [
        0x4d, 0x54, 0x72, 0x6b,
        (len >> 24) & 0xff, (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff,
        ...trackData
    ]

    const parsed = parseMidi(new Uint8Array([...header, ...track]))
    assert.equal(parsed.notes.length, 2)
    assert.equal(parsed.tempoEvents.length, 2)

    const [first, second] = parsed.notes
    assert.equal(first.midi, 60)
    assert.equal(first.time, 0)
    assert.ok(Math.abs(first.duration - 0.5) < 1e-6) // 480 ticks at 120 BPM = 0.5s
    assert.equal(second.midi, 60)
    assert.ok(Math.abs(second.time - 0.25) < 1e-6)   // 240 ticks at 120 BPM = 0.25s
    assert.ok(Math.abs(second.duration - 1.25) < 1e-6) // 0.25s + 1.0s = 1.25s
    assert.ok(Math.abs(parsed.duration - 1.5) < 1e-6)
})

test("parseMidiFile accepts Blob-like input and parseMidi rejects invalid header", async () => {
    const bytes = fs.readFileSync(new URL("../song.mid", import.meta.url))
    const fileLike = {
        arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
    }
    const parsed = await parseMidiFile(fileLike)
    assert.ok(parsed.notes.length >= songReferenceNotes.length)
    assert.equal(parsed.notes.length, parseMidi(bytes).notes.length)

    assert.throws(() => parseMidi(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])), /Invalid MIDI header/)
})

test("notesToLevels converts parsed MIDI notes to 0..1 wave bands", () => {
    const notes = [
        { midi: 36, name: "C2", time: 0, duration: 1, velocity: 0.8 },
        { midi: 84, name: "C6", time: 0.5, duration: 0.5, velocity: 1.0 }
    ]

    const early = notesToLevels(notes, 0.2, 16)
    assert.ok(early[0] > 0.5)
    assert.equal(early[15], 0)

    const both = notesToLevels(notes, 0.6, 16)
    assert.ok(both[0] > 0.3)
    assert.ok(both[15] > 0.5)

    const silent = notesToLevels(notes, 5, 16)
    assert.ok(silent.every((v) => v === 0))
})

test("MidiPlayer dispatches notes in time order, supports loop, and fires onEnd", () => {
    const fired = []
    let ended = 0
    const player = new MidiPlayer((note, velocity) => {
        fired.push({ midi: note.midi, velocity })
    })
    const notes = [
        { midi: 60, name: "C4", time: 0.0, duration: 0.2, velocity: 0.9 },
        { midi: 64, name: "E4", time: 0.5, duration: 0.2, velocity: 0.7 }
    ]

    player.start(notes, { nowMs: 1000, onEnd: () => { ended += 1 } })
    player.update(1000)
    assert.deepEqual(fired, [{ midi: 60, velocity: 0.9 }])

    player.update(1500)
    assert.equal(fired.length, 2)
    assert.equal(fired[1].midi, 64)
    assert.equal(ended, 0)

    player.update(1800)
    assert.equal(ended, 1)
    assert.equal(player.playing, false)

    // Loop mode restarts instead of ending
    const looped = []
    const loopPlayer = new MidiPlayer((note) => looped.push(note.midi))
    loopPlayer.start(notes, { nowMs: 0, loop: true, speed: 2 })
    loopPlayer.update(0)
    loopPlayer.update(300) // 0.6s at 2x speed
    loopPlayer.update(400) // 0.8s at 2x speed >= 0.7s duration -> loop reset
    assert.equal(loopPlayer.playing, true)
    assert.deepEqual(looped, [60, 64])
    loopPlayer.stop()
    assert.equal(loopPlayer.playing, false)
})
