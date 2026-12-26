const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
const FLAT_TO_SHARP = {
    Db: "C#",
    Eb: "D#",
    Gb: "F#",
    Ab: "G#",
    Bb: "A#"
}

const DEFAULT_TEMPO_US = 500000 // 120 BPM

export function midiToName(midi) {
    if (!Number.isFinite(midi)) return ""
    const note = Math.round(midi)
    const index = ((note % 12) + 12) % 12
    const octave = Math.floor(note / 12) - 1
    return `${NOTE_NAMES[index]}${octave}`
}

export function midiFromName(name) {
    if (typeof name !== "string") return null
    const match = /^([A-Ga-g])([#b]?)(-?\d+)$/.exec(name.trim())
    if (!match) return null

    const letter = match[1].toUpperCase()
    const accidental = match[2]
    const octave = Number(match[3])
    const key = accidental === "b" ? FLAT_TO_SHARP[`${letter}b`] : `${letter}${accidental}`
    const semitone = NOTE_NAMES.indexOf(key)
    if (semitone === -1) return null

    return (octave + 1) * 12 + semitone
}

function toUint8Array(input) {
    if (input instanceof Uint8Array) return input
    if (input instanceof ArrayBuffer) return new Uint8Array(input)
    if (ArrayBuffer.isView(input)) {
        return new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
    }
    throw new TypeError("Expected an ArrayBuffer, Uint8Array, or ArrayBufferView")
}

function buildTempoTimeline(rawTempoEvents, ticksPerBeat, ticksPerSecond) {
    const sorted = rawTempoEvents
        .slice()
        .sort((a, b) => a.tick - b.tick)

    const merged = []
    for (const event of sorted) {
        if (merged.length > 0 && merged[merged.length - 1].tick === event.tick) {
            merged[merged.length - 1] = event
        } else {
            merged.push(event)
        }
    }

    if (merged.length === 0 || merged[0].tick > 0) {
        merged.unshift({ tick: 0, microsecondsPerBeat: DEFAULT_TEMPO_US })
    }

    const timeline = []
    let elapsedSeconds = 0
    let prevTick = 0
    let prevTempo = merged[0].microsecondsPerBeat

    for (const event of merged) {
        const deltaTicks = event.tick - prevTick
        if (deltaTicks > 0) {
            elapsedSeconds += ticksPerSecond !== null
                ? deltaTicks / ticksPerSecond
                : (deltaTicks * prevTempo) / ticksPerBeat / 1000000
        }
        timeline.push({
            tick: event.tick,
            microsecondsPerBeat: event.microsecondsPerBeat,
            bpm: 60000000 / event.microsecondsPerBeat,
            time: elapsedSeconds
        })
        prevTick = event.tick
        prevTempo = event.microsecondsPerBeat
    }

    return timeline
}

function ticksToSeconds(tick, timeline, ticksPerBeat, ticksPerSecond) {
    if (ticksPerSecond !== null) {
        return tick / ticksPerSecond
    }

    // Binary search for the latest tempo event at or before `tick`
    let low = 0
    let high = timeline.length - 1
    while (low < high) {
        const mid = (low + high + 1) >> 1
        if (timeline[mid].tick <= tick) {
            low = mid
        } else {
            high = mid - 1
        }
    }

    const current = timeline[low]
    const deltaTicks = tick - current.tick
    return current.time + (deltaTicks * current.microsecondsPerBeat) / ticksPerBeat / 1000000
}

/**
 * Parse a Standard MIDI File (.mid) synchronously from an ArrayBuffer, Uint8Array,
 * or ArrayBufferView (including Node Buffer).
 */
export function parseMidi(input) {
    const bytes = toUint8Array(input)
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    let offset = 0

    const ensureAvailable = (count) => {
        if (offset + count > bytes.length) {
            throw new Error("Unexpected end of MIDI data")
        }
    }

    const readString = (length) => {
        ensureAvailable(length)
        let str = ""
        for (let i = 0; i < length; i++) {
            str += String.fromCharCode(bytes[offset + i])
        }
        offset += length
        return str
    }

    const readUInt16 = () => {
        ensureAvailable(2)
        const value = view.getUint16(offset, false)
        offset += 2
        return value
    }

    const readUInt32 = () => {
        ensureAvailable(4)
        const value = view.getUint32(offset, false)
        offset += 4
        return value
    }

    const readVariableLength = (limit) => {
        let value = 0
        for (let i = 0; i < 4; i++) {
            if (offset >= limit) {
                throw new Error("Unexpected end of MIDI variable-length value")
            }
            const byte = bytes[offset++]
            value = (value << 7) | (byte & 0x7f)
            if ((byte & 0x80) === 0) return value
        }
        throw new Error("Invalid MIDI variable-length quantity")
    }

    if (readString(4) !== "MThd") {
        throw new Error("Invalid MIDI header")
    }

    const headerLength = readUInt32()
    if (headerLength < 6) {
        throw new Error("Invalid MIDI header length")
    }

    const format = readUInt16()
    const trackCount = readUInt16()
    const division = readUInt16()
    if (headerLength > 6) {
        ensureAvailable(headerLength - 6)
        offset += headerLength - 6
    }

    let ticksPerBeat = 480
    let ticksPerSecond = null
    if ((division & 0x8000) !== 0) {
        const smpteByte = (division >> 8) & 0xff
        const fps = smpteByte >= 128 ? 256 - smpteByte : smpteByte
        const ticksPerFrame = division & 0xff
        ticksPerSecond = Math.max(1, fps * ticksPerFrame)
        ticksPerBeat = ticksPerSecond / 2
    } else {
        ticksPerBeat = division || 480
    }

    const rawTempoEvents = []
    const rawNotes = []

    for (let trackIndex = 0; trackIndex < trackCount; trackIndex++) {
        if (offset + 8 > bytes.length) break
        const chunkId = readString(4)
        const chunkLength = readUInt32()
        const trackEnd = Math.min(bytes.length, offset + chunkLength)

        if (chunkId !== "MTrk") {
            offset = trackEnd
            continue
        }

        let tick = 0
        let runningStatus = 0
        const activeNotes = new Map()

        const finishNote = (key, noteNumber, channel, endTick) => {
            const stack = activeNotes.get(key)
            if (!stack || stack.length === 0) return
            const start = stack.shift()
            if (stack.length === 0) activeNotes.delete(key)
            rawNotes.push({
                midi: noteNumber,
                channel,
                track: trackIndex,
                startTick: start.tick,
                endTick: Math.max(start.tick, endTick),
                velocity: start.velocity
            })
        }

        while (offset < trackEnd) {
            tick += readVariableLength(trackEnd)
            if (offset >= trackEnd) break

            let status = bytes[offset++]
            if (status < 0x80) {
                if (runningStatus === 0) {
                    throw new Error(`Invalid running status at offset ${offset - 1}`)
                }
                offset -= 1
                status = runningStatus
            } else if (status < 0xf0) {
                runningStatus = status
            } else if (status < 0xf8) {
                // SysEx/common messages cancel running status per MIDI spec
                runningStatus = 0
            }

            if (status === 0xff) {
                if (offset >= trackEnd) break
                const metaType = bytes[offset++]
                const length = readVariableLength(trackEnd)
                if (metaType === 0x51 && length === 3 && offset + 3 <= trackEnd) {
                    const tempo = (bytes[offset] << 16) | (bytes[offset + 1] << 8) | bytes[offset + 2]
                    if (tempo > 0) {
                        rawTempoEvents.push({ tick, microsecondsPerBeat: tempo })
                    }
                }
                offset = Math.min(trackEnd, offset + length)
                continue
            }

            if (status === 0xf0 || status === 0xf7) {
                const length = readVariableLength(trackEnd)
                offset = Math.min(trackEnd, offset + length)
                continue
            }

            if (status >= 0xf1) {
                // System common / realtime messages
                if (status === 0xf2) offset = Math.min(trackEnd, offset + 2)
                else if (status === 0xf1 || status === 0xf3) offset = Math.min(trackEnd, offset + 1)
                continue
            }

            const command = status & 0xf0
            const channel = status & 0x0f

            // Program Change (0xC0) and Channel Pressure (0xD0) have 1 data byte
            if (command === 0xc0 || command === 0xd0) {
                offset = Math.min(trackEnd, offset + 1)
                continue
            }

            if (offset + 2 > trackEnd) {
                offset = trackEnd
                break
            }

            const data1 = bytes[offset++]
            const data2 = bytes[offset++]
            const key = (channel << 8) | data1

            if (command === 0x90 && data2 > 0) {
                let stack = activeNotes.get(key)
                if (!stack) {
                    stack = []
                    activeNotes.set(key, stack)
                }
                stack.push({ tick, velocity: data2 / 127 })
            } else if (command === 0x80 || (command === 0x90 && data2 === 0)) {
                finishNote(key, data1, channel, tick)
            }
        }

        // Close any notes still open at end of track
        for (const [key, stack] of activeNotes.entries()) {
            const channel = key >> 8
            const noteNumber = key & 0xff
            while (stack.length > 0) {
                const start = stack.shift()
                if (tick > start.tick) {
                    rawNotes.push({
                        midi: noteNumber,
                        channel,
                        track: trackIndex,
                        startTick: start.tick,
                        endTick: tick,
                        velocity: start.velocity
                    })
                }
            }
        }

        offset = trackEnd
    }

    const tempoEvents = buildTempoTimeline(rawTempoEvents, ticksPerBeat, ticksPerSecond)
    let duration = 0

    const notes = rawNotes.map((raw) => {
        const time = ticksToSeconds(raw.startTick, tempoEvents, ticksPerBeat, ticksPerSecond)
        const endTime = ticksToSeconds(raw.endTick, tempoEvents, ticksPerBeat, ticksPerSecond)
        if (endTime > duration) duration = endTime
        return {
            midi: raw.midi,
            name: midiToName(raw.midi),
            channel: raw.channel,
            track: raw.track,
            beat: raw.startTick / ticksPerBeat,
            time,
            duration: Math.max(0, endTime - time),
            velocity: raw.velocity
        }
    })

    notes.sort((a, b) => a.time - b.time || a.midi - b.midi)

    return {
        format,
        trackCount,
        ticksPerBeat,
        tempoEvents,
        notes,
        duration
    }
}

/**
 * Load and parse a MIDI file from a File, Blob, ArrayBuffer, Uint8Array, or URL string.
 */
export async function parseMidiFile(input) {
    if (typeof input === "string") {
        const response = await fetch(input)
        if (!response.ok) {
            throw new Error(`Failed to fetch MIDI file (${response.status}): ${input}`)
        }
        return parseMidi(await response.arrayBuffer())
    }
    if (input && typeof input.arrayBuffer === "function") {
        return parseMidi(await input.arrayBuffer())
    }
    return parseMidi(input)
}

/**
 * Sample parsed MIDI notes at `timeSeconds` into a Float32Array(bandCount) of 0..1 levels
 * suitable for `LineGroup.applyLevels()` or `<Waveform levels={...} />`.
 */
export function notesToLevels(notes, timeSeconds, bandCount, options = {}) {
    const {
        minMidi = 36,
        maxMidi = 84,
        releaseSeconds = 0.25,
        target = null
    } = options

    const output = target || new Float32Array(bandCount)
    output.fill(0)
    if (!notes || notes.length === 0 || bandCount <= 0) return output

    const midiSpan = Math.max(1, maxMidi - minMidi)
    const lastBand = bandCount - 1

    for (let i = 0; i < notes.length; i++) {
        const note = notes[i]
        if (note.time > timeSeconds) break

        const end = note.time + (note.duration || 0)
        if (timeSeconds > end + releaseSeconds) continue

        let envelope = 0
        if (timeSeconds <= end) {
            const elapsed = timeSeconds - note.time
            const decay = note.duration > 0 ? 1 - (elapsed / note.duration) * 0.35 : 1
            envelope = Math.max(0.25, decay)
        } else if (releaseSeconds > 0) {
            envelope = Math.max(0, 1 - (timeSeconds - end) / releaseSeconds) * 0.65
        }

        const level = Math.max(0, Math.min(1, note.velocity * envelope))
        if (level <= 0) continue

        const progress = Math.max(0, Math.min(1, (note.midi - minMidi) / midiSpan))
        const band = Math.round(progress * lastBand)
        if (level > output[band]) output[band] = level
    }

    return output
}

/**
 * Lightweight zero-dependency timeline player that fires `onNote(note, velocity)`
 * synced to a render loop (call `update(nowMs)` each frame).
 */
export class MidiPlayer {
    constructor(onNote) {
        this.onNote = onNote
        this.notes = []
        this.duration = 0
        this.nextIndex = 0
        this.playing = false
        this.loop = false
        this.speed = 1
        this.startedAtMs = 0
        this.elapsedSeconds = 0
        this.customOnNote = null
        this.onEnd = null
    }

    start(parsedOrNotes, options = {}) {
        const isArray = Array.isArray(parsedOrNotes)
        const notes = isArray ? parsedOrNotes : parsedOrNotes.notes
        const duration = isArray
            ? notes.reduce((max, n) => Math.max(max, n.time + (n.duration || 0)), 0)
            : parsedOrNotes.duration

        this.notes = notes.slice().sort((a, b) => a.time - b.time || a.midi - b.midi)
        this.duration = duration || 0
        this.loop = Boolean(options.loop)
        this.speed = options.speed > 0 ? options.speed : 1
        this.onEnd = options.onEnd || null
        this.customOnNote = options.onNote || null
        this.nextIndex = 0
        this.elapsedSeconds = 0
        this.startedAtMs = options.nowMs ?? (typeof performance !== "undefined" ? performance.now() : Date.now())
        this.playing = true
    }

    stop() {
        this.playing = false
        this.nextIndex = 0
        this.elapsedSeconds = 0
        this.customOnNote = null
        this.onEnd = null
    }

    update(nowMs) {
        if (!this.playing) return

        const now = nowMs ?? (typeof performance !== "undefined" ? performance.now() : Date.now())
        const elapsed = Math.max(0, ((now - this.startedAtMs) / 1000) * this.speed)
        this.elapsedSeconds = elapsed

        while (this.nextIndex < this.notes.length && this.notes[this.nextIndex].time <= elapsed) {
            const note = this.notes[this.nextIndex]
            this.nextIndex += 1
            // Skip stale notes after returning from a background tab
            if (elapsed - note.time > 0.25) continue
            if (this.onNote) this.onNote(note, note.velocity)
            if (this.customOnNote) this.customOnNote(note, note.velocity)
        }

        if (this.nextIndex >= this.notes.length && elapsed >= this.duration) {
            if (this.loop) {
                this.nextIndex = 0
                this.startedAtMs = now
                this.elapsedSeconds = 0
            } else {
                const onEnd = this.onEnd
                this.stop()
                if (onEnd) onEnd()
            }
        }
    }
}
