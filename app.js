import { LineGroup } from "./linegroup.js"
import { Sequencer } from "./sequencer.js"
import { AudioInput } from "./audio-input.js"
import { DEFAULT_GRADIENT, GRADIENT_NAMES } from "./gradients.js"

export class App{
    constructor(){
        this.canvas = document.createElement("canvas")
        this.ctx = this.canvas.getContext("2d", { alpha: false })

        document.body.appendChild(this.canvas)

        this.playNoteButton = document.querySelector("#playNote")
        this.playNoteButton.addEventListener("click", this.playSong.bind(this))
        this.micButton = document.querySelector("#micToggle")
        this.micButton.addEventListener("click", this.toggleMic.bind(this))
        this.gradientSelect = document.querySelector("#gradientSelect")
        if(this.gradientSelect){
            this.gradientSelect.addEventListener("change", (event) => {
                this.setGradient(event.target.value)
            })
        }
        this.alwaysGradientButton = document.querySelector("#alwaysGradientToggle")
        if(this.alwaysGradientButton){
            this.alwaysGradientButton.addEventListener("click", this.toggleAlwaysShowGradient.bind(this))
        }
        this.modeButton = document.querySelector("#modeToggle")
        if(this.modeButton){
            this.modeButton.addEventListener("click", this.toggleColorMode.bind(this))
        }
        this.sequencer = new Sequencer((note, gain) => {
            this.lineGroup.triggerNote(this.midiFromName(note.name), gain)
        })
        this.micInput = new AudioInput({
            onStatusChange: this.updateMicButton.bind(this)
        })
        this.audioInput = null
        this.audioInputOptions = {}

        this.lineGroup = new LineGroup(DEFAULT_GRADIENT);
        this.updateAppearanceControls()
        this.boundAnimate = this.animate.bind(this)
        // this.addImage("./waveform.png")
        window.addEventListener("resize" , this.resize.bind(this) , false)
        this.resize()
        requestAnimationFrame(this.boundAnimate)
    }

    setGradient(gradient){
        this.lineGroup.setGradient(gradient)
        this.updateAppearanceControls()
    }

    nextGradient(){
        const currentIndex = GRADIENT_NAMES.indexOf(this.lineGroup.gradientName)
        const nextIndex = (currentIndex + 1) % GRADIENT_NAMES.length
        this.setGradient(GRADIENT_NAMES[nextIndex])
    }

    setAlwaysShowGradient(enabled){
        this.lineGroup.setAlwaysShowGradient(enabled)
        this.updateAppearanceControls()
    }

    toggleAlwaysShowGradient(){
        this.setAlwaysShowGradient(!this.lineGroup.alwaysShowGradient)
    }

    setColorMode(mode){
        this.lineGroup.setColorMode(mode)
        document.body.classList.toggle("light", this.lineGroup.colorMode === "light")
        this.updateAppearanceControls()
    }

    toggleColorMode(){
        this.setColorMode(this.lineGroup.colorMode === "light" ? "dark" : "light")
    }

    updateAppearanceControls(){
        if(this.gradientSelect && GRADIENT_NAMES.includes(this.lineGroup.gradientName)){
            this.gradientSelect.value = this.lineGroup.gradientName
        }
        if(this.alwaysGradientButton){
            const enabled = this.lineGroup.alwaysShowGradient
            this.alwaysGradientButton.classList.toggle("active", enabled)
            this.alwaysGradientButton.textContent = `Idle gradient: ${enabled ? "On" : "Off"}`
        }
        if(this.modeButton){
            this.modeButton.textContent = this.lineGroup.colorMode === "light" ? "Dark mode" : "Light mode"
        }
    }

    async toggleMic(){
        if(this.micInput.status === "active"){
            this.micInput.stop()
            this.clearAudioInput()
            return
        }
        if(this.micInput.status === "requesting") return

        if(this.sequencer.playing){
            this.sequencer.stop()
            this.playNoteButton.textContent = "Play song"
        }

        try{
            await this.micInput.startMic()
            this.setAudioInput(this.micInput, { gain: 1.2, mirror: true })
        }catch(error){
            console.error(error)
        }
    }

    updateMicButton(status){
        this.micButton.classList.toggle("active", status === "active")
        this.micButton.disabled = status === "requesting"

        if(status === "requesting"){
            this.micButton.textContent = "Requesting mic..."
        }else if(status === "active"){
            this.micButton.textContent = "Stop mic"
        }else if(status === "denied"){
            this.micButton.textContent = "Mic denied"
        }else if(status === "error"){
            this.micButton.textContent = "Mic error"
        }else{
            this.micButton.textContent = "Use mic"
        }
    }

    setAudioInput(audioInput, options = {}){
        this.audioInput = audioInput
        this.audioInputOptions = options
    }

    clearAudioInput(){
        this.audioInput = null
        this.audioInputOptions = {}
    }

    async playSong(){
        if(this.sequencer.playing){
            this.sequencer.stop()
            this.playNoteButton.textContent = "Play song"
            return
        }
        if(this.micInput.status === "active"){
            this.micInput.stop()
            this.clearAudioInput()
        }
        this.playNoteButton.disabled = true
        this.playNoteButton.textContent = "Loading piano..."

        try{
            await this.sequencer.start()
            this.playNoteButton.textContent = "Stop song"
        }catch(error){
            console.error(error)
            this.playNoteButton.textContent = "Audio failed"
        }finally{
            this.playNoteButton.disabled = false
        }
    }

    midiFromName(name){
        const match = name.match(/^([A-G]#?)(-?\d+)$/)
        const names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
        return (Number(match[2]) + 1) * 12 + names.indexOf(match[1])
    }

    scheduleNotes(now){
        this.sequencer.update(now)
        if(!this.sequencer.playing && this.playNoteButton.textContent === "Stop song"){
            this.playNoteButton.textContent = "Play song"
        }
    }

    resize(){
        this.stageWidth = window.innerWidth
        this.stageHeight = window.innerHeight

        this.canvas.width = this.stageWidth
        this.canvas.height = this.stageHeight

        this.lineGroup.resize(this.stageWidth , this.stageHeight)
    }

    addImage(source){
        this.image = new Image()
        this.image.onload = () => {
            this.imageLoaded = true
        }
        this.image.src = source
    }

    drawImage(){
        if(!this.imageLoaded) return

        const maxWidth = this.stageWidth * 0.6
        const maxHeight = this.stageHeight * 0.6
        const scale = Math.min(
            maxWidth / this.image.naturalWidth,
            maxHeight / this.image.naturalHeight
        )
        const width = this.image.naturalWidth * scale
        const height = this.image.naturalHeight * scale
        const x = (this.stageWidth - width) / 2
        const y = (this.stageHeight - height) / 2

        this.ctx.drawImage(this.image, x, y, width, height)
    }

    drawPlusBackground(){
        const centerX = this.stageWidth / 2
        const centerY = this.stageHeight / 2
        const plusSize = Math.min(this.stageWidth, this.stageHeight) * 0.3
        const strokeWidth = 40

        this.ctx.strokeStyle = this.lineGroup.colorMode === "light"
            ? "rgba(0, 0, 0, 0.08)"
            : "rgba(255, 255, 255, 0.1)"
        this.ctx.lineWidth = strokeWidth
        this.ctx.lineCap = "round"

        // Vertical line of plus
        this.ctx.beginPath()
        this.ctx.moveTo(centerX, centerY - plusSize)
        this.ctx.lineTo(centerX, centerY + plusSize)
        this.ctx.stroke()

        // Horizontal line of plus
        this.ctx.beginPath()
        this.ctx.moveTo(centerX - plusSize, centerY)
        this.ctx.lineTo(centerX + plusSize, centerY)
        this.ctx.stroke()
    }

    animate(t){
        this.ctx.fillStyle = this.lineGroup.colorMode === "light" ? "#ffffff" : "#000000"
        this.ctx.fillRect(0, 0, this.stageWidth, this.stageHeight)
        this.drawPlusBackground()
        this.scheduleNotes(t)
        if(this.audioInput && this.audioInput.status === "active"){
            const levels = this.audioInput.getLevels(this.lineGroup.totalLines)
            this.lineGroup.applyLevels(levels, this.audioInputOptions)
        }
        this.lineGroup.update()
        this.lineGroup.draw(this.ctx)
        requestAnimationFrame(this.boundAnimate)
    }
}

window.onload = () => {
    new App();
}