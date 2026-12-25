import Soundfont from "https://esm.sh/soundfont-player@0.12"
import { notes } from "./note-events.js"

export class Sequencer {
    constructor(onNote) {
        this.bpm = 80
        this.secondsPerBeat = 60 / this.bpm
        this.notes = notes
        this.onNote = onNote
        this.audioContext = null
        this.masterGain = null
        this.compressor = null
        this.instrument = null
        this.audioStartedAt = null
        this.nextAudioNoteIndex = 0
        this.nextVisualNoteIndex = 0
        this.schedulerTimer = null
        this.schedulerIntervalMs = 200
        this.lookaheadSeconds = 4
        this.scheduledPlayers = []
        this.loading = false
        this.playing = false
    }

    getSongDuration() {
        return this.notes[this.notes.length - 1].beat * this.secondsPerBeat + 2
    }

    async start() {
        if(this.loading || this.playing) return

        await this.loadInstrument()
        this.audioStartedAt = this.audioContext.currentTime + 0.05
        this.nextAudioNoteIndex = 0
        this.nextVisualNoteIndex = 0
        this.scheduledPlayers = []
        this.playing = true
        this.loading = false
        this.scheduleAudio()
        this.schedulerTimer = setInterval(() => this.scheduleAudio(), this.schedulerIntervalMs)
    }

    async loadInstrument(){
        if(this.instrument) return

        this.loading = true
        this.audioContext = this.audioContext || new (window.AudioContext || window.webkitAudioContext)()
        await this.audioContext.resume()
        if(!this.masterGain){
            this.masterGain = this.audioContext.createGain()
            this.masterGain.gain.value = 3.5

            this.compressor = this.audioContext.createDynamicsCompressor()
            this.compressor.threshold.value = -12
            this.compressor.knee.value = 18
            this.compressor.ratio.value = 4
            this.compressor.attack.value = 0.005
            this.compressor.release.value = 0.15

            this.masterGain.connect(this.compressor)
            this.compressor.connect(this.audioContext.destination)
        }
        this.instrument = await Soundfont.instrument(
            this.audioContext,
            "acoustic_grand_piano",
            {
                soundfont: "MusyngKite",
                destination: this.masterGain
            }
        )
        this.loading = false
    }

    async playChord(rootMidi){
        await this.loadInstrument()
        const chord = [rootMidi, rootMidi + 4, rootMidi + 7]
        const now = this.audioContext.currentTime
        chord.forEach((midi, index) => {
            const note = {
                midi,
                name: this.midiToName(midi),
                velocity: 0.7
            }
            const gain = this.shapeVolume(note)
            this.instrument.play(note.name, now + index * 0.015, {
                duration: 1.8,
                gain
            })
            this.onNote(note, gain)
        })
    }

    midiToName(midi){
        const names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
        return `${names[midi % 12]}${Math.floor(midi / 12) - 1}`
    }

    stop() {
        if(this.schedulerTimer !== null){
            clearInterval(this.schedulerTimer)
            this.schedulerTimer = null
        }
        for(const entry of this.scheduledPlayers){
            if(entry.player && typeof entry.player.stop === "function"){
                entry.player.stop()
            }
        }
        this.scheduledPlayers = []
        this.playing = false
        this.audioStartedAt = null
        this.nextAudioNoteIndex = 0
        this.nextVisualNoteIndex = 0
    }

    scheduleAudio() {
        if(!this.playing || !this.instrument || !this.audioContext) return

        const elapsed = this.audioContext.currentTime - this.audioStartedAt
        const songDuration = this.getSongDuration()

        while(
            this.nextAudioNoteIndex < this.notes.length &&
            this.notes[this.nextAudioNoteIndex].beat * this.secondsPerBeat <= elapsed + this.lookaheadSeconds
        ) {
            const note = this.notes[this.nextAudioNoteIndex]
            const noteTime = note.beat * this.secondsPerBeat
            const gain = this.shapeVolume(note)
            const player = this.instrument.play(note.name, this.audioStartedAt + noteTime, {
                duration: note.duration,
                gain
            })
            if(player){
                this.scheduledPlayers.push({ player, endTime: noteTime + note.duration })
            }
            this.nextAudioNoteIndex += 1
        }

        this.scheduledPlayers = this.scheduledPlayers.filter(entry => entry.endTime >= elapsed)

        if(elapsed >= songDuration) this.stop()
    }

    update() {
        if(!this.playing || !this.instrument || !this.audioContext) return

        const elapsed = this.audioContext.currentTime - this.audioStartedAt
        const songDuration = this.getSongDuration()

        while(
            this.nextVisualNoteIndex < this.notes.length &&
            this.notes[this.nextVisualNoteIndex].beat * this.secondsPerBeat <= elapsed
        ) {
            const note = this.notes[this.nextVisualNoteIndex]
            const noteTime = note.beat * this.secondsPerBeat
            this.nextVisualNoteIndex += 1

            // Skip stale notes after returning from a background tab
            if(noteTime < elapsed - 0.25) continue

            this.onNote(note, this.shapeVolume(note))
        }

        if(elapsed >= songDuration) this.stop()
    }

    shapeVolume(note) {
        const melodyBoost = note.name.endsWith("4") || note.name.endsWith("5") ? 1.15 : 1
        const bassCut = note.name.endsWith("1") || note.name.endsWith("2") ? 0.55 : 1
        const highSoftening = note.name.endsWith("6") || note.name.endsWith("7") ? 0.72 : 1
        return Math.min(1, note.velocity * melodyBoost * bassCut * highSoftening)
    }
}
