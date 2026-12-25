import { Line } from "./line.js";
import { DEFAULT_GRADIENT, resolveGradient, sampleGradient } from "./gradients.js";

export class LineGroup {
    constructor(gradient = DEFAULT_GRADIENT){
        this.totalLines = 0
        this.pointCount = 0
        this.lines = []
        this.collisionCounts = new Map()
        this.colorMode = "dark"
        this.alwaysShowGradient = false
        this.setGradient(gradient)
    }

    setGradient(gradient){
        const resolved = resolveGradient(gradient)
        this.gradientName = resolved.name
        this.gradientLabel = resolved.label
        this.gradientStops = resolved.stops

        this.applyAppearance()
        for(let i = 0 ; i < this.lines.length ; i++){
            if(this.lines[i].energy > 0.01){
                this.lines[i].energyColor = this.getColorForLine(i)
            }
        }
    }

    setColorMode(mode){
        this.colorMode = mode === "light" ? "light" : "dark"
        this.applyAppearance()
    }

    setAlwaysShowGradient(enabled){
        this.alwaysShowGradient = Boolean(enabled)
        this.applyAppearance()
    }

    applyAppearance(){
        const baseColor = this.colorMode === "light" ? "#111111" : "#ffffff"
        const backgroundColor = this.colorMode === "light" ? "#ffffff" : "#000000"

        for(let i = 0 ; i < this.lines.length ; i++){
            const line = this.lines[i]
            line.colorMode = this.colorMode
            line.baseColor = baseColor
            line.backgroundColor = backgroundColor
            line.alwaysShowGradient = this.alwaysShowGradient
            line.idleGradientColor = this.getColorForLine(i)
        }
    }

    getColorForLine(lineIndex){
        const t = this.totalLines > 1 ? lineIndex / (this.totalLines - 1) : 0.5
        return sampleGradient(this.gradientStops, t)
    }

    getResponsiveConfig(stageWidth){
        if(stageWidth <= 768){
            return { totalLines: 16, pointCount: 110 }
        }
        if(stageWidth <= 1440){
            return { totalLines: 22, pointCount: 180 }
        }
        return { totalLines: 30, pointCount: 320 }
    }

    buildLines(totalLines, pointCount){
        this.totalLines = totalLines
        this.pointCount = pointCount
        this.lines = []
        this.collisionCounts.clear()

        const centerLine = Math.floor(this.totalLines / 2)
        const movingRadius = Math.max(3, Math.round(this.totalLines * (8 / 30)))
        const edgeLines = Math.max(2, Math.round(this.totalLines * (4 / 30)))
        const delayStep = 1.2 * (30 / this.totalLines)

        for(let i = 0 ; i < this.totalLines ; i++){
            const distanceFromCenter = Math.abs(i - centerLine)
            const isMovingLine = distanceFromCenter <= movingRadius
            const isNeighborLine = distanceFromCenter === movingRadius + 1
            const distanceFromEdge = Math.min(i, this.totalLines - 1 - i)
            const edgeFactor = Math.min(1, distanceFromEdge / edgeLines)
            const color = "#ffffff"
            const baseAmplitude = isMovingLine
                ? Math.max(0, 72 * (1 - distanceFromCenter / (movingRadius + 1)))
                : isNeighborLine
                    ? 4
                    : 1
            const waveAmplitude = baseAmplitude * edgeFactor
            const waveDelay = (i - (centerLine - movingRadius)) * delayStep
            const line = new Line(
                color,
                1,
                0,
                i,
                waveAmplitude,
                waveDelay,
                this.pointCount
            )

            this.lines[i] = line
        }

        this.applyAppearance()
    }

    resize(stageWidth , stageHeight){
        const { totalLines, pointCount } = this.getResponsiveConfig(stageWidth)
        if(totalLines !== this.totalLines || pointCount !== this.pointCount){
            this.buildLines(totalLines, pointCount)
        }

        for(let i = 0 ; i < this.totalLines ;i++){
            const line = this.lines[i]
            line.yPos = (stageHeight / (this.totalLines - 1)) * i
            line.resize(stageWidth , stageHeight)
        }
    }

    draw(ctx){
        const lastIndex = this.totalLines - 1
        let runningMaxY = 0

        for(let i = 0 ; i < this.totalLines ; i++){
            const line = this.lines[i]
            if(line.maxY > runningMaxY) runningMaxY = line.maxY
            const fillBottom = i === lastIndex
                ? line.stageHeight
                : Math.min(line.stageHeight, Math.max(runningMaxY, this.lines[i + 1].maxY) + 2)
            line.draw(ctx, fillBottom)
        }
    }

    triggerNote(midi, velocity){
        const centerLine = (this.totalLines - 1) / 2
        const centerSpread = Math.max(2, Math.round(this.totalLines * (5 / 30)))
        const pitchProgress = Math.max(0, Math.min(1, (midi - 36) / 48))
        const row = Math.round(centerLine + (0.5 - pitchProgress) * centerSpread * 2)
        const lineIndex = Math.max(0, Math.min(this.totalLines - 1, row))
        const collisionCount = this.collisionCounts.get(lineIndex) || 0
        const offset = collisionCount % 2 === 0 ? -3 : 3
        this.collisionCounts.set(lineIndex, collisionCount + 1)

        for(let bleed = -1 ; bleed <= 1 ; bleed++){
            const target = lineIndex + bleed
            if(target < 0 || target >= this.totalLines) continue
            const bleedStrength = bleed === 0 ? 1 : 0.32
            const gradientPos = Math.max(0, Math.min(1, (1 - pitchProgress) + bleed * 0.04))
            const color = sampleGradient(this.gradientStops, gradientPos)
            this.lines[target].addEnergy(velocity * bleedStrength, color, bleed === 0 ? offset : 0)
        }
    }

    applyLevels(levels, options = {}){
        if(!levels || levels.length === 0 || this.totalLines === 0) return

        const {
            threshold = 0.02,
            gain = 1,
            mirror = false,
            colorForLine = (progress, lineIndex) => this.getColorForLine(lineIndex)
        } = options

        const lastIndex = this.totalLines - 1
        const sourceMax = levels.length - 1

        for(let i = 0 ; i < this.totalLines ; i++){
            const progress = lastIndex === 0 ? 0.5 : 1 - (i / lastIndex)
            const bandPosition = mirror
                ? Math.abs(progress - 0.5) * 2
                : progress
            const sourceIndex = Math.max(0, Math.min(sourceMax, Math.round(bandPosition * sourceMax)))
            const level = levels[sourceIndex] * gain

            if(level <= threshold) continue

            this.lines[i].setEnergy(level, colorForLine(progress, i))
        }
    }

    getLineIndexAt(x, y){
        let closestLine = 0
        let closestDistance = Infinity

        for(let i = 0 ; i < this.lines.length ; i++){
            const distance = Math.abs(this.lines[i].getYAt(x) - y)
            if(distance < closestDistance){
                closestDistance = distance
                closestLine = i
            }
        }

        return closestLine
    }

    update(){
        for(let i = 0 ; i < this.totalLines ; i++){
            this.lines[i].update()
        }
    }

    
}