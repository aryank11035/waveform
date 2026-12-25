export class Point {
    constructor(index, x, y, max = 0, waveCenter = 0, waveRadius = 0, delay = 0) {
        this.cur = index + delay
        this.x = x
        this.y = y
        this.fixedY = y
        this.speed = 0.004
        this.max = max
        this.waveCenter = waveCenter
        this.waveRadius = waveRadius

        if (waveRadius > 0) {
            const normalized = Math.max(0, 1 - Math.abs(x - waveCenter) / waveRadius)
            this.envelope = normalized * normalized
        } else {
            this.envelope = 0
        }
    }

    update() {
        if (this.envelope === 0 || this.max === 0) {
            this.y = this.fixedY
            return
        }

        this.cur += this.speed
        const wave = Math.sin(this.cur)
            + Math.sin(this.cur * 2.4) * 0.5
            + Math.sin(this.cur * 4.8) * 0.25
        const emphasizedWave = wave < 0 ? wave * 2 : wave

        this.y = this.fixedY + emphasizedWave * this.max * this.envelope
    }
}
