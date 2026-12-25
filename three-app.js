import * as THREE from "https://esm.sh/three@0.170.0"
import { Sequencer } from "./sequencer.js"
import { AudioInput } from "./audio-input.js"
import { DEFAULT_GRADIENT, GRADIENT_NAMES, resolveGradient, sampleGradient } from "./gradients.js"

const VERTEX_SHADER = /* glsl */ `
    uniform float uPhase;
    uniform float uWavePhaseSpan;
    uniform float uWaveRadius;
    uniform float uWaveAmp;
    uniform float uEnergy;
    uniform float uOffset;
    uniform float uDelay;
    uniform float uFillDepth;

    varying float vDistPx;

    void main() {
        float distFromCenter = abs(position.x);
        float envRaw = uWaveRadius > 0.0
            ? max(0.0, 1.0 - distFromCenter / uWaveRadius)
            : 0.0;
        float envelope = envRaw * envRaw;

        float maxAmp = uWaveAmp + uEnergy * 115.0;
        float ridgeY = uOffset;
        if (envelope > 0.0 && maxAmp > 0.0) {
            float cur = uv.x * uWavePhaseSpan + uDelay + uPhase;
            float wave = sin(cur)
                + sin(cur * 2.4) * 0.5
                + sin(cur * 4.8) * 0.25;
            float emphasizedWave = wave > 0.0 ? wave * 2.1 : wave * 1.3;
            ridgeY += emphasizedWave * maxAmp * envelope;
        }

        float distDown = (1.0 - uv.y) * uFillDepth;
        float y = ridgeY - distDown;
        vDistPx = distDown;

        gl_Position = projectionMatrix * modelViewMatrix * vec4(position.x, y, position.z, 1.0);
    }
`

const FRAGMENT_SHADER = /* glsl */ `
    uniform vec3 uIdleColor;
    uniform vec3 uActiveColor;
    uniform vec3 uBgColor;
    uniform vec3 uBaseLineColor;
    uniform float uEnergy;
    uniform float uAlwaysGradient;
    uniform float uLineWidth;
    uniform float uPixelRatio;

    varying float vDistPx;

    void main() {
        float gradFactor = max(uAlwaysGradient, smoothstep(0.0, 0.04, uEnergy));
        vec3 baseColor = mix(uIdleColor, uActiveColor, smoothstep(0.0, 0.04, uEnergy));

        // Vertical gradient fill (matching 0.85 fade factor from Canvas 2D version)
        float fadeT = clamp(vDistPx / 100.0, 0.0, 1.0);
        vec3 gradFill = mix(baseColor, baseColor * 0.85, fadeT);
        vec3 fillColor = mix(uBgColor, gradFill, gradFactor);

        // Screen-space perpendicular distance in physical pixels for razor-sharp outlines at any DPR
        vec2 gradVec = vec2(dFdx(vDistPx), dFdy(vDistPx));
        float perpDist = vDistPx / max(length(gradVec), 0.0001);

        // Subtle soft shadow just beneath each ridge in gradient mode
        float ridgeShadow = (1.0 - smoothstep(1.2 * uPixelRatio, 12.0 * uPixelRatio, perpDist)) * 0.08 * gradFactor;
        fillColor *= (1.0 - ridgeShadow);

        // Subtle prominent same-hue outline in gradient mode (0.72 brightness), solid line when idle
        float strokeWidth = mix(uLineWidth, uLineWidth + 0.3, gradFactor) * uPixelRatio;
        float edgeMask = 1.0 - smoothstep(strokeWidth - 0.65, strokeWidth + 0.65, perpDist);
        vec3 strokeColor = mix(uBaseLineColor, baseColor * 0.72, gradFactor);

        vec3 finalColor = mix(fillColor, strokeColor, edgeMask);
        gl_FragColor = vec4(finalColor, 1.0);
    }
`

function hexToSrgbVec3(hex, target = new THREE.Vector3()) {
    const match = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex)
    if (!match) return target.set(1, 1, 1)
    return target.set(
        parseInt(match[1], 16) / 255,
        parseInt(match[2], 16) / 255,
        parseInt(match[3], 16) / 255
    )
}

function midiFromName(name) {
    const match = name.match(/^([A-G]#?)(-?\d+)$/)
    const names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
    return (Number(match[2]) + 1) * 12 + names.indexOf(match[1])
}

export class ThreeWaveformApp {
    constructor() {
        this.colorMode = "dark"
        this.alwaysShowGradient = true
        this.tiltEnabled = false
        this.gradientName = DEFAULT_GRADIENT
        this.gradientStops = resolveGradient(DEFAULT_GRADIENT).stops
        this.phase = 0
        this.totalLines = 0
        this.segments = 0
        this.lineStates = []
        this.collisionCounts = new Map()
        this.pointerX = 0
        this.pointerY = 0
        this.currentTiltX = 0
        this.currentTiltY = 0
        this.currentDepthScale = 0.5
        this.fpsFrames = 0
        this.fpsLastTime = performance.now()

        this.scene = new THREE.Scene()
        this.scene.background = new THREE.Color("#000000")

        this.fov = 45
        this.camera = new THREE.PerspectiveCamera(this.fov, 1, 1, 5000)

        this.renderer = new THREE.WebGLRenderer({
            alpha: false,
            antialias: true,
            stencil: false,
            powerPreference: "high-performance"
        })
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5))
        this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace
        document.body.appendChild(this.renderer.domElement)

        this.waveGroup = new THREE.Group()
        this.scene.add(this.waveGroup)
        this.sharedGeometry = null

        this.sequencer = new Sequencer((note, gain) => {
            this.triggerNote(midiFromName(note.name), gain)
        })
        this.micInput = new AudioInput({
            onStatusChange: this.updateMicButton.bind(this)
        })
        this.audioInput = null

        this.playNoteButton = document.querySelector("#playNote")
        this.micButton = document.querySelector("#micToggle")
        this.gradientSelect = document.querySelector("#gradientSelect")
        this.alwaysGradientButton = document.querySelector("#alwaysGradientToggle")
        this.modeButton = document.querySelector("#modeToggle")
        this.tiltButton = document.querySelector("#tiltToggle")
        this.fpsBadge = document.querySelector("#fpsBadge")

        this.bindEvents()
        this.updateControls()
        this.resize()

        this.boundAnimate = this.animate.bind(this)
        requestAnimationFrame(this.boundAnimate)
    }

    bindEvents() {
        this.playNoteButton?.addEventListener("click", () => this.playSong())
        this.micButton?.addEventListener("click", () => this.toggleMic())
        this.gradientSelect?.addEventListener("change", (event) => {
            this.setGradient(event.target.value)
        })
        this.alwaysGradientButton?.addEventListener("click", () => {
            this.alwaysShowGradient = !this.alwaysShowGradient
            this.applyAppearance()
            this.updateControls()
        })
        this.modeButton?.addEventListener("click", () => {
            this.colorMode = this.colorMode === "light" ? "dark" : "light"
            document.body.classList.toggle("light", this.colorMode === "light")
            this.applyAppearance()
            this.updateControls()
        })
        this.tiltButton?.addEventListener("click", () => {
            this.tiltEnabled = !this.tiltEnabled
            this.updateControls()
        })
        window.addEventListener("resize", () => this.resize())
        window.addEventListener("pointermove", (event) => {
            this.pointerX = (event.clientX / Math.max(1, window.innerWidth)) * 2 - 1
            this.pointerY = (event.clientY / Math.max(1, window.innerHeight)) * 2 - 1
        })
    }

    getResponsiveConfig(width) {
        if (width <= 768) {
            return { totalLines: 18, segments: 100 }
        }
        if (width <= 1440) {
            return { totalLines: 26, segments: 160 }
        }
        return { totalLines: 34, segments: 220 }
    }

    buildLines(totalLines, segments) {
        // Clean up previous meshes and shared geometry
        for (const state of this.lineStates) {
            this.waveGroup.remove(state.mesh)
            state.material.dispose()
        }
        this.lineStates = []
        this.collisionCounts.clear()

        if (this.sharedGeometry) {
            this.sharedGeometry.dispose()
        }

        this.totalLines = totalLines
        this.segments = segments

        // Unit-height strip normalized to width=1, height=1; vertices scaled cleanly per resize
        const geom = new THREE.PlaneGeometry(1, 1, segments, 1)
        this.sharedGeometry = geom

        const centerLine = Math.floor(totalLines / 2)
        const movingRadius = Math.max(3, Math.round(totalLines * (8 / 30)))
        const edgeLines = Math.max(2, Math.round(totalLines * (4 / 30)))
        const delayStep = 1.2 * (30 / totalLines)

        for (let i = 0; i < totalLines; i++) {
            const distanceFromCenter = Math.abs(i - centerLine)
            const isMovingLine = distanceFromCenter <= movingRadius
            const isNeighborLine = distanceFromCenter === movingRadius + 1
            const distanceFromEdge = Math.min(i, totalLines - 1 - i)
            const edgeFactor = Math.min(1, distanceFromEdge / edgeLines)
            const baseAmplitude = isMovingLine
                ? Math.max(0, 105 * (1 - distanceFromCenter / (movingRadius + 1)))
                : isNeighborLine
                    ? 8
                    : 2
            const waveAmp = baseAmplitude * edgeFactor
            const waveDelay = (i - (centerLine - movingRadius)) * delayStep

            const material = new THREE.ShaderMaterial({
                vertexShader: VERTEX_SHADER,
                fragmentShader: FRAGMENT_SHADER,
                uniforms: {
                    uPhase: { value: this.phase },
                    uWavePhaseSpan: { value: 20.28 },
                    uWaveRadius: { value: 400 },
                    uWaveAmp: { value: waveAmp },
                    uEnergy: { value: 0 },
                    uOffset: { value: 0 },
                    uDelay: { value: waveDelay },
                    uFillDepth: { value: 400 },
                    uIdleColor: { value: new THREE.Vector3(1, 1, 1) },
                    uActiveColor: { value: new THREE.Vector3(1, 1, 1) },
                    uBgColor: { value: new THREE.Vector3(0, 0, 0) },
                    uBaseLineColor: { value: new THREE.Vector3(1, 1, 1) },
                    uAlwaysGradient: { value: this.alwaysShowGradient ? 1 : 0 },
                    uLineWidth: { value: 1.0 },
                    uPixelRatio: { value: this.renderer.getPixelRatio() }
                },
                depthTest: true,
                depthWrite: true
            })

            const mesh = new THREE.Mesh(geom, material)
            // Front-to-back render order enables hardware early-Z rejection (avoids ~10x overdraw)
            mesh.renderOrder = (totalLines - 1) - i
            mesh.frustumCulled = false
            this.waveGroup.add(mesh)

            this.lineStates.push({
                mesh,
                material,
                energy: 0,
                offset: 0,
                waveAmp,
                waveDelay
            })
        }

        this.applyAppearance()
    }

    resize() {
        const width = window.innerWidth
        const height = window.innerHeight
        this.stageWidth = width
        this.stageHeight = height

        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5))
        this.renderer.setSize(width, height)
        const pixelRatio = this.renderer.getPixelRatio()
        this.camera.aspect = width / Math.max(1, height)
        this.camera.position.z = (height / 2) / Math.tan(THREE.MathUtils.degToRad(this.fov / 2))
        this.camera.updateProjectionMatrix()

        const { totalLines, segments } = this.getResponsiveConfig(width)
        if (totalLines !== this.totalLines || segments !== this.segments) {
            this.buildLines(totalLines, segments)
        }

        // Rebuild shared geometry in screen pixel width so dFdx/dFdy stays exact
        if (this.sharedGeometry) {
            this.sharedGeometry.dispose()
        }
        const geom = new THREE.PlaneGeometry(width * 1.15, 1, this.segments, 1)
        this.sharedGeometry = geom

        const lastIndex = Math.max(1, this.totalLines - 1)
        const lineSpacing = height / lastIndex
        const waveRadius = width * 0.4

        for (let i = 0; i < this.totalLines; i++) {
            const state = this.lineStates[i]
            state.mesh.geometry = geom
            state.mesh.position.y = (height / 2) - i * lineSpacing
            state.material.uniforms.uWaveRadius.value = waveRadius
            state.material.uniforms.uFillDepth.value = i === lastIndex
                ? Math.max(height * 0.5, 220)
                : Math.max(height * 0.35, lineSpacing * 4, 180)
            state.material.uniforms.uPixelRatio.value = pixelRatio
        }
    }

    setGradient(gradient) {
        const resolved = resolveGradient(gradient)
        this.gradientName = resolved.name
        this.gradientStops = resolved.stops
        this.applyAppearance()
        this.updateControls()
    }

    applyAppearance() {
        const isLight = this.colorMode === "light"
        const bgHex = isLight ? "#ffffff" : "#000000"
        const baseLineHex = isLight ? "#111111" : "#ffffff"

        this.scene.background.set(bgHex)
        const bgVec = hexToSrgbVec3(bgHex)
        const lineVec = hexToSrgbVec3(baseLineHex)

        const lastIndex = Math.max(1, this.totalLines - 1)
        for (let i = 0; i < this.totalLines; i++) {
            const u = this.lineStates[i].material.uniforms
            const hex = sampleGradient(this.gradientStops, i / lastIndex)
            hexToSrgbVec3(hex, u.uIdleColor.value)
            if (this.lineStates[i].energy > 0.01) {
                hexToSrgbVec3(hex, u.uActiveColor.value)
            }
            u.uBgColor.value.copy(bgVec)
            u.uBaseLineColor.value.copy(lineVec)
            u.uAlwaysGradient.value = this.alwaysShowGradient ? 1 : 0
        }
    }

    triggerNote(midi, velocity) {
        if (this.totalLines === 0) return

        const centerLine = (this.totalLines - 1) / 2
        const centerSpread = Math.max(2, Math.round(this.totalLines * (5 / 30)))
        const pitchProgress = Math.max(0, Math.min(1, (midi - 36) / 48))
        const row = Math.round(centerLine + (0.5 - pitchProgress) * centerSpread * 2)
        const lineIndex = Math.max(0, Math.min(this.totalLines - 1, row))
        const collisionCount = this.collisionCounts.get(lineIndex) || 0
        const offset = collisionCount % 2 === 0 ? -3 : 3
        this.collisionCounts.set(lineIndex, collisionCount + 1)

        for (let bleed = -1; bleed <= 1; bleed++) {
            const target = lineIndex + bleed
            if (target < 0 || target >= this.totalLines) continue
            const bleedStrength = bleed === 0 ? 1 : 0.32
            const state = this.lineStates[target]
            const gradPos = Math.max(0, Math.min(1, (1 - pitchProgress) + bleed * 0.04))
            const hex = sampleGradient(this.gradientStops, gradPos)

            state.energy = Math.min(1, state.energy + velocity * bleedStrength)
            if (bleed === 0) state.offset += offset
            hexToSrgbVec3(hex, state.material.uniforms.uActiveColor.value)
        }
    }

    applyLevels(levels, options = {}) {
        if (!levels || levels.length === 0 || this.totalLines === 0) return
        const { threshold = 0.02, gain = 1.2, mirror = true } = options
        const lastIndex = Math.max(1, this.totalLines - 1)
        const sourceMax = levels.length - 1

        for (let i = 0; i < this.totalLines; i++) {
            const progress = 1 - (i / lastIndex)
            const bandPos = mirror ? Math.abs(progress - 0.5) * 2 : progress
            const sourceIndex = Math.max(0, Math.min(sourceMax, Math.round(bandPos * sourceMax)))
            const level = Math.max(0, Math.min(1, levels[sourceIndex] * gain))
            if (level <= threshold) continue

            const state = this.lineStates[i]
            if (level > state.energy) {
                state.energy = level
                const hex = sampleGradient(this.gradientStops, i / lastIndex)
                hexToSrgbVec3(hex, state.material.uniforms.uActiveColor.value)
            }
        }
    }

    async playSong() {
        if (this.sequencer.playing) {
            this.sequencer.stop()
            this.playNoteButton.textContent = "Play song"
            return
        }
        if (this.micInput.status === "active") {
            this.micInput.stop()
            this.audioInput = null
        }

        this.playNoteButton.disabled = true
        this.playNoteButton.textContent = "Loading piano..."
        try {
            await this.sequencer.start()
            this.playNoteButton.textContent = "Stop song"
        } catch (error) {
            console.error(error)
            this.playNoteButton.textContent = "Audio failed"
        } finally {
            this.playNoteButton.disabled = false
        }
    }

    async toggleMic() {
        if (this.micInput.status === "active") {
            this.micInput.stop()
            this.audioInput = null
            return
        }
        if (this.micInput.status === "requesting") return

        if (this.sequencer.playing) {
            this.sequencer.stop()
            this.playNoteButton.textContent = "Play song"
        }

        try {
            await this.micInput.startMic()
            this.audioInput = this.micInput
        } catch (error) {
            console.error(error)
        }
    }

    updateMicButton(status) {
        if (!this.micButton) return
        this.micButton.classList.toggle("active", status === "active")
        this.micButton.disabled = status === "requesting"

        if (status === "requesting") this.micButton.textContent = "Requesting mic..."
        else if (status === "active") this.micButton.textContent = "Stop mic"
        else if (status === "denied") this.micButton.textContent = "Mic denied"
        else if (status === "error") this.micButton.textContent = "Mic error"
        else this.micButton.textContent = "Use mic"
    }

    updateControls() {
        if (this.gradientSelect && GRADIENT_NAMES.includes(this.gradientName)) {
            this.gradientSelect.value = this.gradientName
        }
        if (this.alwaysGradientButton) {
            this.alwaysGradientButton.classList.toggle("active", this.alwaysShowGradient)
            this.alwaysGradientButton.textContent = `Idle gradient: ${this.alwaysShowGradient ? "On" : "Off"}`
        }
        if (this.modeButton) {
            this.modeButton.textContent = this.colorMode === "light" ? "Dark mode" : "Light mode"
        }
        if (this.tiltButton) {
            this.tiltButton.classList.toggle("active", this.tiltEnabled)
            this.tiltButton.textContent = `3D tilt: ${this.tiltEnabled ? "On" : "Off"}`
        }
    }

    animate(now) {
        this.sequencer.update()
        if (!this.sequencer.playing && this.playNoteButton?.textContent === "Stop song") {
            this.playNoteButton.textContent = "Play song"
        }

        if (this.audioInput && this.audioInput.status === "active") {
            const levels = this.audioInput.getLevels(this.totalLines)
            this.applyLevels(levels)
        }

        this.phase += 0.004

        // Smoothly interpolate flat 2D view vs tilted 3D perspective with mouse parallax
        const targetTiltX = this.tiltEnabled ? -0.42 + this.pointerY * 0.08 : 0
        const targetTiltY = this.tiltEnabled ? this.pointerX * 0.14 : 0
        const targetDepth = this.tiltEnabled ? 12 : 0.5

        this.currentTiltX += (targetTiltX - this.currentTiltX) * 0.08
        this.currentTiltY += (targetTiltY - this.currentTiltY) * 0.08
        this.currentDepthScale += (targetDepth - this.currentDepthScale) * 0.08

        this.waveGroup.rotation.x = this.currentTiltX
        this.waveGroup.rotation.y = this.currentTiltY

        const lastIndex = Math.max(1, this.totalLines - 1)
        for (let i = 0; i < this.totalLines; i++) {
            const state = this.lineStates[i]
            const u = state.material.uniforms
            u.uPhase.value = this.phase
            u.uEnergy.value = state.energy
            u.uOffset.value = state.offset

            state.mesh.position.z = (i - lastIndex) * this.currentDepthScale

            state.energy *= 0.92
            if (state.energy < 0.001) state.energy = 0
            state.offset *= 0.82
            if (Math.abs(state.offset) < 0.01) state.offset = 0
        }

        this.renderer.render(this.scene, this.camera)

        this.fpsFrames++
        if (now - this.fpsLastTime >= 500) {
            const fps = Math.round((this.fpsFrames * 1000) / (now - this.fpsLastTime))
            if (this.fpsBadge) this.fpsBadge.textContent = `${fps} fps`
            this.fpsFrames = 0
            this.fpsLastTime = now
        }

        requestAnimationFrame(this.boundAnimate)
    }
}

window.onload = () => {
    new ThreeWaveformApp()
}
