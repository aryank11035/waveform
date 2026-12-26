import type { CSSProperties, ForwardRefExoticComponent, RefAttributes } from "react"

export type GradientName = "sunset" | "ocean" | "aurora" | "dusk" | "ember"
export type GradientInput = GradientName | string[]
export type ColorMode = "dark" | "light"
export type AudioStatus = "idle" | "requesting" | "active" | "denied" | "error"

export interface GradientDefinition {
    label: string
    stops: string[]
}

export interface ResolvedGradient extends GradientDefinition {
    name: string
}

export interface AudioInputOptions {
    fftSize?: number
    smoothing?: number
    minDecibels?: number
    maxDecibels?: number
    minHz?: number
    maxHz?: number
    noiseFloor?: number
    onStatusChange?: (status: AudioStatus, error: unknown) => void
}

export interface ApplyLevelsOptions {
    threshold?: number
    gain?: number
    mirror?: boolean
    colorForLine?: (progress: number, lineIndex: number) => string
}

export declare const GRADIENTS: Record<GradientName, GradientDefinition>
export declare const DEFAULT_GRADIENT: GradientName
export declare const GRADIENT_NAMES: GradientName[]
export declare function resolveGradient(gradient?: GradientInput): ResolvedGradient
export declare function sampleGradient(stops: string[], t: number): string

export declare class Point {
    constructor(
        index: number,
        x: number,
        y: number,
        max?: number,
        waveCenter?: number,
        waveRadius?: number,
        delay?: number
    )
    cur: number
    x: number
    y: number
    fixedY: number
    speed: number
    max: number
    waveCenter: number
    waveRadius: number
    envelope: number
    update(): void
}

export declare class Line {
    constructor(
        color: string,
        lineWidth: number,
        yPos: number,
        lineNumber: number,
        waveAmplitude?: number,
        waveDelay?: number,
        pointCount?: number
    )
    lineNumber: number
    color: string
    lineWidth: number
    yPos: number
    waveAmplitude: number
    waveDelay: number
    baseColor: string
    activeColor: string
    backgroundColor: string
    idleGradientColor: string
    alwaysShowGradient: boolean
    colorMode: ColorMode
    energy: number
    collisionOffset: number
    points: Point[]
    pointCount: number
    maxY: number
    isFlat: boolean
    resize(stageWidth: number, stageHeight: number): void
    update(): void
    addEnergy(amount: number, color?: string, collisionOffset?: number): void
    setEnergy(level: number, color?: string): void
    getYAt(x: number): number
    draw(ctx: CanvasRenderingContext2D, fillBottom?: number): void
}

export declare class LineGroup {
    constructor(gradient?: GradientInput)
    totalLines: number
    pointCount: number
    lines: Line[]
    colorMode: ColorMode
    alwaysShowGradient: boolean
    gradientName: string
    gradientLabel: string
    gradientStops: string[]
    setGradient(gradient: GradientInput): void
    setColorMode(mode: ColorMode): void
    setAlwaysShowGradient(enabled: boolean): void
    applyAppearance(): void
    getColorForLine(lineIndex: number): string
    getResponsiveConfig(stageWidth: number): { totalLines: number; pointCount: number }
    buildLines(totalLines: number, pointCount: number): void
    resize(stageWidth: number, stageHeight: number): void
    draw(ctx: CanvasRenderingContext2D): void
    triggerNote(midi: number, velocity?: number): void
    applyLevels(levels: ArrayLike<number>, options?: ApplyLevelsOptions): void
    getLineIndexAt(x: number, y: number): number
    update(): void
}

export declare class AudioInput {
    constructor(options?: AudioInputOptions)
    fftSize: number
    smoothing: number
    minDecibels: number
    maxDecibels: number
    minHz: number
    maxHz: number
    noiseFloor: number
    audioContext: AudioContext | null
    analyser: AnalyserNode | null
    sourceNode: AudioNode | null
    stream: MediaStream | null
    status: AudioStatus
    error: unknown
    ensureContext(externalContext?: AudioContext | null): AudioContext
    startMic(constraints?: MediaTrackConstraints): Promise<this>
    connectStream(stream: MediaStream, options?: { monitor?: boolean }): Promise<this>
    connectMediaElement(element: HTMLMediaElement): Promise<this>
    connectNode(node: AudioNode, audioContext?: AudioContext): this
    getLevels(bandCount: number, target?: Float32Array | null): Float32Array
    getWaveform(pointCount: number, target?: Float32Array | null): Float32Array
    getEnergy(): number
    stop(updateStatus?: boolean): void
    destroy(): void
}

export interface MidiTempoEvent {
    tick: number
    microsecondsPerBeat: number
    bpm: number
    time: number
}

export interface MidiNote {
    midi: number
    name: string
    channel: number
    track: number
    beat: number
    time: number
    duration: number
    velocity: number
}

export interface ParsedMidi {
    format: number
    trackCount: number
    ticksPerBeat: number
    tempoEvents: MidiTempoEvent[]
    notes: MidiNote[]
    duration: number
}

export type MidiInput =
    | File
    | Blob
    | ArrayBuffer
    | Uint8Array
    | ArrayBufferView
    | ParsedMidi
    | MidiNote[]
    | string

export interface NotesToLevelsOptions {
    minMidi?: number
    maxMidi?: number
    releaseSeconds?: number
    target?: Float32Array | null
}

export interface MidiPlayOptions {
    loop?: boolean
    speed?: number
    nowMs?: number
    onNote?: (note: MidiNote, velocity: number) => void
    onEnd?: () => void
}

export declare function midiToName(midi: number): string
export declare function midiFromName(name: string): number | null
export declare function parseMidi(input: ArrayBuffer | Uint8Array | ArrayBufferView): ParsedMidi
export declare function parseMidiFile(input: File | Blob | ArrayBuffer | Uint8Array | ArrayBufferView | string): Promise<ParsedMidi>
export declare function notesToLevels(
    notes: MidiNote[],
    timeSeconds: number,
    bandCount: number,
    options?: NotesToLevelsOptions
): Float32Array

export declare class MidiPlayer {
    constructor(onNote?: (note: MidiNote, velocity: number) => void)
    notes: MidiNote[]
    duration: number
    nextIndex: number
    playing: boolean
    loop: boolean
    speed: number
    elapsedSeconds: number
    start(parsedOrNotes: ParsedMidi | MidiNote[], options?: MidiPlayOptions): void
    stop(): void
    update(nowMs?: number): void
}

export interface WaveformHandle {
    triggerNote: (midi: number, velocity?: number) => void
    playMidi: (input: MidiInput, options?: MidiPlayOptions) => Promise<ParsedMidi | MidiNote[]>
    stopMidi: () => void
    startMic: (constraints?: MediaTrackConstraints) => Promise<void>
    stopMic: () => void
    setGradient: (gradient: GradientInput) => void
    nextGradient: () => GradientName
    getAudioInput: () => AudioInput | null
    getLineGroup: () => LineGroup | null
    getCanvas: () => HTMLCanvasElement | null
}

export interface WaveformProps {
    gradient?: GradientInput
    colorMode?: ColorMode
    alwaysShowGradient?: boolean
    showPlusBackground?: boolean
    backgroundColor?: string
    mic?: boolean
    micConstraints?: MediaTrackConstraints
    stream?: MediaStream | null
    monitorStream?: boolean
    mediaElement?: HTMLMediaElement | { current: HTMLMediaElement | null } | null
    audioNode?: AudioNode | null
    gain?: number
    threshold?: number
    mirror?: boolean
    levels?: ArrayLike<number> | null
    midi?: MidiInput | null
    loopMidi?: boolean
    audioOptions?: Omit<AudioInputOptions, "onStatusChange">
    onAudioStatusChange?: (status: AudioStatus, error: unknown) => void
    onGradientChange?: (gradient: string) => void
    onMidiNote?: (note: MidiNote, velocity: number) => void
    onMidiEnd?: () => void
    className?: string
    style?: CSSProperties
    ariaLabel?: string
}

export declare const Waveform: ForwardRefExoticComponent<
    WaveformProps & RefAttributes<WaveformHandle>
>

export default Waveform
