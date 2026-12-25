import { Point } from "./point.js"

export class Line {
    constructor( color , lineWidth ,  yPos , lineNumber, waveAmplitude = 0, waveDelay = 0, pointCount = 320){
        this.lineNumber = lineNumber
        this.color = color
        this.lineWidth = lineWidth

        this.yPos = yPos
        this.waveAmplitude = waveAmplitude
        this.waveDelay = waveDelay
        this.baseColor = color
        this.activeColor = color
        this.backgroundColor = "#000000"
        this.idleGradientColor = color
        this.alwaysShowGradient = false
        this.colorMode = "dark"
        this.energy = 0
        this.collisionOffset = 0
        this.points = []
        this.pointCount = pointCount
        this.wavePhaseSpan = 20.28
        this.maxY = yPos
        this.isFlat = true
        this.flatY = yPos
        this.firstMoving = -1
        this.lastMoving = -1
        this.cachedGradient = null
        this.cachedGradientKey = ""
        this.cachedDarkColor = ""
        this.cachedDarkColorKey = ""
        this.cachedOutlineColor = ""
        this.cachedOutlineColorKey = ""
    }

    resize(stageWidth , stageHeight){
        this.stageWidth = stageWidth
        this.stageHeight = stageHeight
        this.maxY = this.yPos
        this.flatY = this.yPos
        this.isFlat = true
        this.firstMoving = -1
        this.lastMoving = -1
        this.cachedGradient = null
        this.cachedGradientKey = ""

        const pointSpacing = this.stageWidth / (this.pointCount - 1)
        const waveCenter = this.stageWidth / 2
        const waveRadius = this.stageWidth * 0.4
        this.points = []

        for(let i = 0 ; i < this.pointCount ; i++){
            const phase = (i / (this.pointCount - 1)) * this.wavePhaseSpan
            this.points.push(
                new Point(
                    phase,
                    i * pointSpacing,
                    this.yPos,
                    this.waveAmplitude,
                    waveCenter,
                    waveRadius,
                    this.waveDelay
                )
            )
        }

    }

    update(){
        const energyAmplitude = this.energy * 72
        const maxAmplitude = this.waveAmplitude + energyAmplitude
        const offset = Math.abs(this.collisionOffset) > 0.01 ? this.collisionOffset : 0
        const flatTarget = this.yPos + offset

        let maxY = flatTarget
        let firstMoving = -1
        let lastMoving = -1

        if(maxAmplitude === 0){
            for(let i = 0 ; i < this.points.length ; i++){
                this.points[i].y = flatTarget
            }
        } else {
            for(let i = 0 ; i < this.points.length ; i++){
                const point = this.points[i]
                point.max = maxAmplitude
                point.update()
                if(offset !== 0) point.y += offset
                if(point.y > maxY) maxY = point.y
                if(point.y !== flatTarget){
                    if(firstMoving === -1) firstMoving = i
                    lastMoving = i
                }
            }
        }

        this.maxY = maxY
        this.flatY = flatTarget
        this.firstMoving = firstMoving
        this.lastMoving = lastMoving
        this.isFlat = firstMoving === -1

        this.energy *= 0.92
        if(this.energy < 0.001) this.energy = 0

        this.collisionOffset *= 0.82
        if(Math.abs(this.collisionOffset) < 0.01) this.collisionOffset = 0

        this.activeColor = this.energy > 0.01
            ? this.energyColor
            : this.baseColor
    }

    addEnergy(amount, color, collisionOffset = 0){
        this.energy = Math.min(1, this.energy + amount)
        this.energyColor = color
        this.collisionOffset += collisionOffset

    }

    setEnergy(level, color){
        const clamped = Math.max(0, Math.min(1, level))
        if(clamped > this.energy){
            this.energy = clamped
            if(color) this.energyColor = color
        }
    }

    getYAt(x){
        const index = Math.max(0, Math.min(this.points.length - 1, Math.round(x / this.stageWidth * (this.points.length - 1))))
        return this.points[index].y
    }

    hexToRgb(hex){
        const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex)
        return result ? {
            r: parseInt(result[1], 16),
            g: parseInt(result[2], 16),
            b: parseInt(result[3], 16)
        } : { r: 255, g: 255, b: 255 }
    }

    darkenColor(hex, factor) {
        const key = `${hex}|${factor}`
        if(this.cachedDarkColorKey === key){
            return this.cachedDarkColor
        }
        const rgb = this.hexToRgb(hex)
        const r = Math.max(0, Math.floor(rgb.r * factor))
        const g = Math.max(0, Math.floor(rgb.g * factor))
        const b = Math.max(0, Math.floor(rgb.b * factor))
        const result = `rgb(${r}, ${g}, ${b})`
        this.cachedDarkColorKey = key
        this.cachedDarkColor = result
        return result
    }

    getFillGradient(ctx, gradientColor, fadeFactor){
        const key = `${this.yPos}|${gradientColor}|${fadeFactor}`
        if(this.cachedGradient && this.cachedGradientKey === key){
            return this.cachedGradient
        }
        const gradient = ctx.createLinearGradient(0, this.yPos - 50, 0, this.yPos + 50)
        gradient.addColorStop(0, gradientColor)
        gradient.addColorStop(1, this.darkenColor(gradientColor, fadeFactor))
        this.cachedGradient = gradient
        this.cachedGradientKey = key
        return gradient
    }

    traceCurve(ctx){
        const points = this.points
        const len = points.length
        if(len < 2) return

        if(this.isFlat){
            ctx.moveTo(0, this.flatY)
            ctx.lineTo(this.stageWidth, this.flatY)
            return
        }

        ctx.moveTo(points[0].x, points[0].y)

        const start = Math.max(1, this.firstMoving)
        const end = Math.min(len - 2, this.lastMoving)

        if(start > 1){
            ctx.lineTo(points[start - 1].x, points[start - 1].y)
        }

        for(let i = start ; i <= end ; i++){
            const current = points[i]
            const next = points[i + 1]
            const midX = (current.x + next.x) / 2
            const midY = (current.y + next.y) / 2
            ctx.quadraticCurveTo(current.x, current.y, midX, midY)
        }

        const last = points[len - 1]
        ctx.lineTo(last.x, last.y)
    }

    getOutlineColor(hex, factor) {
        const key = `${hex}|${factor}`
        if(this.cachedOutlineColorKey === key){
            return this.cachedOutlineColor
        }
        const rgb = this.hexToRgb(hex)
        const r = Math.max(0, Math.floor(rgb.r * factor))
        const g = Math.max(0, Math.floor(rgb.g * factor))
        const b = Math.max(0, Math.floor(rgb.b * factor))
        const result = `rgb(${r}, ${g}, ${b})`
        this.cachedOutlineColorKey = key
        this.cachedOutlineColor = result
        return result
    }

    draw(ctx, fillBottom = this.stageHeight){
        ctx.beginPath()
        this.traceCurve(ctx)

        ctx.lineTo(this.stageWidth, fillBottom)
        ctx.lineTo(0, fillBottom)
        ctx.closePath()
        
        const isActive = this.energy > 0.01
        const showGradientFill = isActive || this.alwaysShowGradient
        const gradientColor = isActive ? this.energyColor : this.idleGradientColor

        if (showGradientFill) {
            ctx.fillStyle = this.getFillGradient(ctx, gradientColor, 0.85)
        } else {
            ctx.fillStyle = this.backgroundColor
        }
        ctx.fill()

        ctx.beginPath()
        if (showGradientFill) {
            ctx.strokeStyle = this.getOutlineColor(gradientColor, 0.72)
            ctx.lineWidth = this.lineWidth + 0.25
        } else {
            ctx.strokeStyle = this.baseColor
            ctx.lineWidth = this.lineWidth
        }
        this.traceCurve(ctx)
        ctx.stroke()
    }

}