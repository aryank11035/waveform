export class AudioInput {
    constructor(options = {}) {
        this.fftSize = options.fftSize || 512
        this.smoothing = options.smoothing ?? 0.8
        this.minDecibels = options.minDecibels ?? -90
        this.maxDecibels = options.maxDecibels ?? -10
        this.minHz = options.minHz ?? 60
        this.maxHz = options.maxHz ?? 12000
        this.noiseFloor = options.noiseFloor ?? 0.04
        this.onStatusChange = options.onStatusChange || null

        this.audioContext = null
        this.ownsContext = false
        this.analyser = null
        this.sourceNode = null
        this.stream = null
        this.ownsStream = false
        this.frequencyData = null
        this.timeDomainData = null
        this.levelBuffer = null
        this.waveformBuffer = null
        this.status = "idle"
        this.error = null
    }

    setStatus(status, error = null) {
        this.status = status
        this.error = error
        if (this.onStatusChange) {
            this.onStatusChange(status, error)
        }
    }

    ensureContext(externalContext = null) {
        if (externalContext) {
            if (this.audioContext && this.audioContext !== externalContext && this.ownsContext) {
                this.audioContext.close().catch(() => {})
            }
            this.audioContext = externalContext
            this.ownsContext = false
        } else if (!this.audioContext) {
            const AudioCtx = window.AudioContext || window.webkitAudioContext
            if (!AudioCtx) {
                throw new Error("Web Audio API is not supported in this browser")
            }
            this.audioContext = new AudioCtx()
            this.ownsContext = true
        }

        if (!this.analyser || this.analyser.context !== this.audioContext) {
            this.analyser = this.audioContext.createAnalyser()
            this.analyser.fftSize = this.fftSize
            this.analyser.smoothingTimeConstant = this.smoothing
            this.analyser.minDecibels = this.minDecibels
            this.analyser.maxDecibels = this.maxDecibels
            this.frequencyData = new Uint8Array(this.analyser.frequencyBinCount)
            this.timeDomainData = new Uint8Array(this.analyser.fftSize)
        }

        return this.audioContext
    }

    async startMic(constraints = {}) {
        this.stop()
        this.setStatus("requesting")

        try {
            if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
                throw new Error("Microphone access requires HTTPS or localhost")
            }

            const stream = await navigator.mediaDevices.getUserMedia({
                audio: {
                    echoCancellation: false,
                    noiseSuppression: false,
                    autoGainControl: false,
                    ...constraints
                },
                video: false
            })

            const context = this.ensureContext()
            await context.resume()

            this.stream = stream
            this.ownsStream = true
            this.sourceNode = context.createMediaStreamSource(stream)
            // Connect mic only to analyser (never to destination) to avoid feedback
            this.sourceNode.connect(this.analyser)
            this.setStatus("active")
            return this
        } catch (error) {
            const denied = error && (error.name === "NotAllowedError" || error.name === "PermissionDeniedError")
            this.stop(false)
            this.setStatus(denied ? "denied" : "error", error)
            throw error
        }
    }

    async connectStream(stream, options = {}) {
        this.stop()
        this.setStatus("requesting")

        try {
            const context = this.ensureContext()
            await context.resume()

            this.stream = stream
            this.ownsStream = false
            this.sourceNode = context.createMediaStreamSource(stream)
            this.sourceNode.connect(this.analyser)
            if (options.monitor) {
                this.analyser.connect(context.destination)
            }
            this.setStatus("active")
            return this
        } catch (error) {
            this.stop(false)
            this.setStatus("error", error)
            throw error
        }
    }

    async connectMediaElement(element) {
        this.stop()
        this.setStatus("requesting")

        try {
            const context = this.ensureContext()
            await context.resume()

            this.sourceNode = context.createMediaElementSource(element)
            this.sourceNode.connect(this.analyser)
            this.analyser.connect(context.destination)
            this.setStatus("active")
            return this
        } catch (error) {
            this.stop(false)
            this.setStatus("error", error)
            throw error
        }
    }

    connectNode(node, audioContext = node.context) {
        this.stop()
        this.ensureContext(audioContext)
        this.sourceNode = node
        this.sourceNode.connect(this.analyser)
        this.setStatus("active")
        return this
    }

    getLevels(bandCount, target = null) {
        const output = target || (
            this.levelBuffer && this.levelBuffer.length === bandCount
                ? this.levelBuffer
                : (this.levelBuffer = new Float32Array(bandCount))
        )

        if (this.status !== "active" || !this.analyser || !this.frequencyData) {
            output.fill(0)
            return output
        }

        this.analyser.getByteFrequencyData(this.frequencyData)

        const binCount = this.frequencyData.length
        const nyquist = this.audioContext.sampleRate / 2
        const minHz = Math.max(20, Math.min(this.minHz, nyquist - 1))
        const maxHz = Math.max(minHz + 1, Math.min(this.maxHz, nyquist))
        const ratio = maxHz / minHz

        for (let band = 0; band < bandCount; band++) {
            const startFreq = minHz * Math.pow(ratio, band / bandCount)
            const endFreq = minHz * Math.pow(ratio, (band + 1) / bandCount)
            const startBin = Math.max(0, Math.floor((startFreq / nyquist) * binCount))
            const endBin = Math.max(startBin + 1, Math.min(binCount, Math.ceil((endFreq / nyquist) * binCount)))

            let sum = 0
            let peak = 0
            const count = endBin - startBin

            for (let i = startBin; i < endBin; i++) {
                const value = this.frequencyData[i]
                sum += value
                if (value > peak) peak = value
            }

            const avg = sum / count
            const normalized = (avg * 0.65 + peak * 0.35) / 255
            const shaped = this.noiseFloor >= 1
                ? 0
                : Math.max(0, (normalized - this.noiseFloor) / (1 - this.noiseFloor))
            output[band] = Math.min(1, shaped)
        }

        return output
    }

    getWaveform(pointCount, target = null) {
        const output = target || (
            this.waveformBuffer && this.waveformBuffer.length === pointCount
                ? this.waveformBuffer
                : (this.waveformBuffer = new Float32Array(pointCount))
        )

        if (this.status !== "active" || !this.analyser || !this.timeDomainData) {
            output.fill(0)
            return output
        }

        this.analyser.getByteTimeDomainData(this.timeDomainData)

        const sampleCount = this.timeDomainData.length
        const maxIndex = sampleCount - 1
        const denom = Math.max(1, pointCount - 1)

        for (let i = 0; i < pointCount; i++) {
            const index = Math.round((i / denom) * maxIndex)
            output[i] = (this.timeDomainData[index] - 128) / 128
        }

        return output
    }

    getEnergy() {
        if (this.status !== "active" || !this.analyser || !this.timeDomainData) {
            return 0
        }

        this.analyser.getByteTimeDomainData(this.timeDomainData)

        let sumSquares = 0
        for (let i = 0; i < this.timeDomainData.length; i++) {
            const centered = (this.timeDomainData[i] - 128) / 128
            sumSquares += centered * centered
        }

        return Math.min(1, Math.sqrt(sumSquares / this.timeDomainData.length) * 2.5)
    }

    stop(updateStatus = true) {
        if (this.sourceNode) {
            try {
                this.sourceNode.disconnect(this.analyser)
            } catch {
                // Ignore if already disconnected
            }
            this.sourceNode = null
        }

        if (this.analyser) {
            try {
                this.analyser.disconnect()
            } catch {
                // Ignore if already disconnected
            }
        }

        if (this.stream && this.ownsStream) {
            for (const track of this.stream.getTracks()) {
                track.stop()
            }
        }
        this.stream = null
        this.ownsStream = false

        if (updateStatus) {
            this.setStatus("idle")
        }
    }

    destroy() {
        this.stop()
        if (this.audioContext && this.ownsContext) {
            this.audioContext.close().catch(() => {})
        }
        this.audioContext = null
        this.ownsContext = false
        this.analyser = null
        this.frequencyData = null
        this.timeDomainData = null
        this.levelBuffer = null
        this.waveformBuffer = null
    }
}
