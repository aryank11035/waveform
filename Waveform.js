"use client";

import {
    createElement,
    forwardRef,
    useEffect,
    useImperativeHandle,
    useRef
} from "react"
import { LineGroup } from "./linegroup.js"
import { AudioInput } from "./audio-input.js"
import { DEFAULT_GRADIENT, GRADIENT_NAMES } from "./gradients.js"
import { MidiPlayer, parseMidiFile } from "./midi.js"

// Web Audio allows only one MediaElementAudioSourceNode per HTMLMediaElement.
// Cache it so React Strict Mode remounts or re-renders can reconnect safely.
const mediaElementCache = new WeakMap()

function resolveMediaElement(mediaElement) {
    if (!mediaElement) return null
    if (typeof mediaElement === "object" && "current" in mediaElement) {
        return mediaElement.current || null
    }
    return mediaElement
}

function getOrCreateMediaElementSource(element) {
    const cached = mediaElementCache.get(element)
    if (cached && cached.audioContext.state !== "closed") {
        return cached
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext
    if (!AudioCtx) {
        throw new Error("Web Audio API is not supported in this browser")
    }

    const audioContext = new AudioCtx()
    const sourceNode = audioContext.createMediaElementSource(element)
    // Keep audio audible regardless of whether a visualizer is mounted
    sourceNode.connect(audioContext.destination)

    const entry = { audioContext, sourceNode }
    mediaElementCache.set(element, entry)
    return entry
}

function applyBackgroundToLines(lineGroup, bgColor) {
    if (!lineGroup) return
    for (let i = 0; i < lineGroup.lines.length; i++) {
        lineGroup.lines[i].backgroundColor = bgColor
    }
}

function drawPlus(ctx, width, height, colorMode) {
    const centerX = width / 2
    const centerY = height / 2
    const plusSize = Math.min(width, height) * 0.3

    ctx.strokeStyle = colorMode === "light"
        ? "rgba(0, 0, 0, 0.08)"
        : "rgba(255, 255, 255, 0.1)"
    ctx.lineWidth = 40
    ctx.lineCap = "round"

    ctx.beginPath()
    ctx.moveTo(centerX, centerY - plusSize)
    ctx.lineTo(centerX, centerY + plusSize)
    ctx.stroke()

    ctx.beginPath()
    ctx.moveTo(centerX - plusSize, centerY)
    ctx.lineTo(centerX + plusSize, centerY)
    ctx.stroke()
}

export const Waveform = forwardRef(function Waveform(props, ref) {
    const {
        gradient = DEFAULT_GRADIENT,
        colorMode = "dark",
        alwaysShowGradient = false,
        showPlusBackground = false,
        backgroundColor,
        mic = false,
        micConstraints,
        stream = null,
        monitorStream = false,
        mediaElement = null,
        audioNode = null,
        gain = 1.2,
        threshold = 0.02,
        mirror = true,
        levels = null,
        midi = null,
        loopMidi = false,
        audioOptions,
        onAudioStatusChange,
        onGradientChange,
        onMidiNote,
        onMidiEnd,
        className,
        style,
        ariaLabel = "Audio waveform visualizer"
    } = props

    const canvasRef = useRef(null)
    const lineGroupRef = useRef(null)
    const audioInputRef = useRef(null)
    const midiPlayerRef = useRef(null)
    const prevMicPropRef = useRef(false)
    const prevMidiPropRef = useRef(null)

    // Keep latest scalar/callback props in refs so the render loop and audio
    // connections never restart on inline callbacks or object literals.
    const gainRef = useRef(gain)
    const thresholdRef = useRef(threshold)
    const mirrorRef = useRef(mirror)
    const levelsRef = useRef(levels)
    const loopMidiRef = useRef(loopMidi)
    const showPlusRef = useRef(showPlusBackground)
    const backgroundColorRef = useRef(backgroundColor)
    const micConstraintsRef = useRef(micConstraints)
    const audioOptionsRef = useRef(audioOptions)
    const onAudioStatusChangeRef = useRef(onAudioStatusChange)
    const onGradientChangeRef = useRef(onGradientChange)
    const onMidiNoteRef = useRef(onMidiNote)
    const onMidiEndRef = useRef(onMidiEnd)

    gainRef.current = gain
    thresholdRef.current = threshold
    mirrorRef.current = mirror
    levelsRef.current = levels
    loopMidiRef.current = loopMidi
    showPlusRef.current = showPlusBackground
    backgroundColorRef.current = backgroundColor
    micConstraintsRef.current = micConstraints
    audioOptionsRef.current = audioOptions
    onAudioStatusChangeRef.current = onAudioStatusChange
    onGradientChangeRef.current = onGradientChange
    onMidiNoteRef.current = onMidiNote
    onMidiEndRef.current = onMidiEnd

    const getResolvedBackground = (lineGroup) => {
        if (backgroundColorRef.current) return backgroundColorRef.current
        return lineGroup && lineGroup.colorMode === "light" ? "#ffffff" : "#000000"
    }

    const ensureAudioInput = () => {
        if (!audioInputRef.current) {
            audioInputRef.current = new AudioInput({
                ...audioOptionsRef.current,
                onStatusChange: (status, error) => {
                    if (onAudioStatusChangeRef.current) {
                        onAudioStatusChangeRef.current(status, error)
                    }
                }
            })
        }
        return audioInputRef.current
    }

    const ensureMidiPlayer = () => {
        if (!midiPlayerRef.current) {
            midiPlayerRef.current = new MidiPlayer((note, velocity) => {
                const lineGroup = lineGroupRef.current
                if (lineGroup) {
                    lineGroup.triggerNote(note.midi, velocity)
                }
                if (onMidiNoteRef.current) {
                    onMidiNoteRef.current(note, velocity)
                }
            })
        }
        return midiPlayerRef.current
    }

    const startMidiInput = async (input, options = {}, isCancelled = () => false) => {
        let parsedOrNotes = input
        if (input && typeof input === "object" && Array.isArray(input.notes)) {
            parsedOrNotes = input
        } else if (Array.isArray(input)) {
            parsedOrNotes = input
        } else {
            parsedOrNotes = await parseMidiFile(input)
        }

        if (isCancelled() || !lineGroupRef.current) return null

        const player = ensureMidiPlayer()
        player.start(parsedOrNotes, {
            loop: options.loop ?? loopMidiRef.current,
            speed: options.speed,
            onNote: options.onNote,
            onEnd: () => {
                if (options.onEnd) options.onEnd()
                if (onMidiEndRef.current) onMidiEndRef.current()
            }
        })
        return parsedOrNotes
    }

    // Core canvas + animation loop setup
    useEffect(() => {
        const canvas = canvasRef.current
        if (!canvas) return

        const ctx = canvas.getContext("2d", { alpha: false })
        if (!ctx) return

        const lineGroup = new LineGroup(gradient)
        lineGroup.setColorMode(colorMode)
        lineGroup.setAlwaysShowGradient(alwaysShowGradient)
        lineGroupRef.current = lineGroup

        let width = 1
        let height = 1
        let rafId = 0

        const resize = () => {
            const rect = canvas.getBoundingClientRect()
            const dpr = Math.min(window.devicePixelRatio || 1, 2)
            width = Math.max(1, Math.round(rect.width))
            height = Math.max(1, Math.round(rect.height))

            const pixelWidth = Math.round(width * dpr)
            const pixelHeight = Math.round(height * dpr)
            if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
                canvas.width = pixelWidth
                canvas.height = pixelHeight
            }

            ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
            lineGroup.resize(width, height)
            if (backgroundColorRef.current) {
                applyBackgroundToLines(lineGroup, backgroundColorRef.current)
            }
        }

        resize()

        let resizeObserver = null
        if (typeof ResizeObserver !== "undefined") {
            resizeObserver = new ResizeObserver(resize)
            resizeObserver.observe(canvas)
        } else {
            window.addEventListener("resize", resize)
        }

        const animate = (nowMs) => {
            const bg = getResolvedBackground(lineGroup)
            ctx.fillStyle = bg
            ctx.fillRect(0, 0, width, height)

            if (showPlusRef.current) {
                drawPlus(ctx, width, height, lineGroup.colorMode)
            }

            if (midiPlayerRef.current && midiPlayerRef.current.playing) {
                midiPlayerRef.current.update(nowMs)
            }

            const audio = audioInputRef.current
            if (audio && audio.status === "active") {
                const audioLevels = audio.getLevels(lineGroup.totalLines)
                lineGroup.applyLevels(audioLevels, {
                    gain: gainRef.current,
                    threshold: thresholdRef.current,
                    mirror: mirrorRef.current
                })
            }

            if (levelsRef.current && levelsRef.current.length > 0) {
                lineGroup.applyLevels(levelsRef.current, {
                    gain: gainRef.current,
                    threshold: thresholdRef.current,
                    mirror: mirrorRef.current
                })
            }

            lineGroup.update()
            lineGroup.draw(ctx)
            rafId = requestAnimationFrame(animate)
        }

        rafId = requestAnimationFrame(animate)

        return () => {
            cancelAnimationFrame(rafId)
            if (resizeObserver) {
                resizeObserver.disconnect()
            } else {
                window.removeEventListener("resize", resize)
            }
            if (audioInputRef.current) {
                audioInputRef.current.destroy()
                audioInputRef.current = null
            }
            if (midiPlayerRef.current) {
                midiPlayerRef.current.stop()
                midiPlayerRef.current = null
            }
            lineGroupRef.current = null
        }
        // Only mount/unmount once; appearance and audio props sync in effects below.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])

    // Sync appearance props
    useEffect(() => {
        const lineGroup = lineGroupRef.current
        if (!lineGroup) return
        lineGroup.setGradient(gradient)
        if (backgroundColorRef.current) {
            applyBackgroundToLines(lineGroup, backgroundColorRef.current)
        }
    }, [gradient])

    useEffect(() => {
        const lineGroup = lineGroupRef.current
        if (!lineGroup) return
        lineGroup.setColorMode(colorMode)
        if (backgroundColorRef.current) {
            applyBackgroundToLines(lineGroup, backgroundColorRef.current)
        }
    }, [colorMode])

    useEffect(() => {
        const lineGroup = lineGroupRef.current
        if (!lineGroup) return
        lineGroup.setAlwaysShowGradient(alwaysShowGradient)
        if (backgroundColorRef.current) {
            applyBackgroundToLines(lineGroup, backgroundColorRef.current)
        }
    }, [alwaysShowGradient])

    useEffect(() => {
        const lineGroup = lineGroupRef.current
        if (!lineGroup) return
        const bg = backgroundColor || (lineGroup.colorMode === "light" ? "#ffffff" : "#000000")
        applyBackgroundToLines(lineGroup, bg)
    }, [backgroundColor])

    // Sync controlled mic prop (only stop when transitioning true -> false so
    // imperative ref.current.startMic() keeps working when mic prop stays false).
    useEffect(() => {
        if (mic) {
            const audio = ensureAudioInput()
            audio.startMic(micConstraintsRef.current).catch(() => {
                // Status & error already reported via onAudioStatusChange
            })
        } else if (prevMicPropRef.current && audioInputRef.current) {
            audioInputRef.current.stop()
        }
        prevMicPropRef.current = Boolean(mic)
    }, [mic])

    // Sync MediaStream prop
    useEffect(() => {
        if (!stream) return
        const audio = ensureAudioInput()
        audio.connectStream(stream, { monitor: monitorStream }).catch(() => {
            // Status & error already reported via onAudioStatusChange
        })
        return () => {
            if (audioInputRef.current === audio && audio.stream === stream) {
                audio.stop()
            }
        }
    }, [stream, monitorStream])

    // Sync HTMLMediaElement prop (element or React ref)
    useEffect(() => {
        const element = resolveMediaElement(mediaElement)
        if (!element) return

        const audio = ensureAudioInput()
        let connectedNode = null

        try {
            const entry = getOrCreateMediaElementSource(element)
            entry.audioContext.resume().catch(() => {})
            connectedNode = entry.sourceNode
            audio.connectNode(entry.sourceNode, entry.audioContext)
        } catch (error) {
            audio.setStatus("error", error)
        }

        return () => {
            if (connectedNode && audioInputRef.current === audio && audio.sourceNode === connectedNode) {
                audio.stop()
            }
        }
    }, [mediaElement])

    // Sync raw Web Audio AudioNode prop
    useEffect(() => {
        if (!audioNode) return
        const audio = ensureAudioInput()
        try {
            audio.connectNode(audioNode)
        } catch (error) {
            audio.setStatus("error", error)
        }
        return () => {
            if (audioInputRef.current === audio && audio.sourceNode === audioNode) {
                audio.stop()
            }
        }
    }, [audioNode])

    // Sync optional midi prop (File, Blob, ArrayBuffer, Uint8Array, URL, ParsedMidi, or notes array)
    useEffect(() => {
        if (!midi) {
            if (prevMidiPropRef.current && midiPlayerRef.current) {
                midiPlayerRef.current.stop()
            }
            prevMidiPropRef.current = null
            return
        }

        let cancelled = false
        prevMidiPropRef.current = midi

        startMidiInput(midi, {}, () => cancelled).catch((error) => {
            if (!cancelled && onAudioStatusChangeRef.current) {
                onAudioStatusChangeRef.current("error", error)
            }
        })

        return () => {
            cancelled = true
            if (midiPlayerRef.current) {
                midiPlayerRef.current.stop()
            }
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [midi])

    // Imperative handle
    useImperativeHandle(ref, () => ({
        triggerNote(midi, velocity = 0.8) {
            const lineGroup = lineGroupRef.current
            if (lineGroup) {
                lineGroup.triggerNote(midi, velocity)
            }
        },
        async playMidi(input, options) {
            return startMidiInput(input, options)
        },
        stopMidi() {
            if (midiPlayerRef.current) {
                midiPlayerRef.current.stop()
            }
        },
        async startMic(constraints) {
            const audio = ensureAudioInput()
            await audio.startMic(constraints || micConstraintsRef.current)
        },
        stopMic() {
            if (audioInputRef.current) {
                audioInputRef.current.stop()
            }
        },
        setGradient(nextGradient) {
            const lineGroup = lineGroupRef.current
            if (!lineGroup) return
            lineGroup.setGradient(nextGradient)
            if (backgroundColorRef.current) {
                applyBackgroundToLines(lineGroup, backgroundColorRef.current)
            }
            if (onGradientChangeRef.current) {
                onGradientChangeRef.current(lineGroup.gradientName)
            }
        },
        nextGradient() {
            const lineGroup = lineGroupRef.current
            if (!lineGroup) return DEFAULT_GRADIENT
            const currentIndex = GRADIENT_NAMES.indexOf(lineGroup.gradientName)
            const nextIndex = (currentIndex + 1) % GRADIENT_NAMES.length
            const next = GRADIENT_NAMES[nextIndex]
            lineGroup.setGradient(next)
            if (backgroundColorRef.current) {
                applyBackgroundToLines(lineGroup, backgroundColorRef.current)
            }
            if (onGradientChangeRef.current) {
                onGradientChangeRef.current(next)
            }
            return next
        },
        getAudioInput() {
            return audioInputRef.current
        },
        getLineGroup() {
            return lineGroupRef.current
        },
        getCanvas() {
            return canvasRef.current
        }
    }))

    const mergedStyle = {
        display: "block",
        width: "100%",
        height: "100%",
        ...style
    }

    return createElement("canvas", {
        ref: canvasRef,
        className,
        style: mergedStyle,
        role: "img",
        "aria-label": ariaLabel
    })
})

export default Waveform
