export type Cue = 'poke' | 'snout' | 'squeeze' | 'release' | 'bounce' | 'pet' | 'heal' | 'sleep'

const sounds: Record<Cue, [number, number, number, number, number]> = {
  poke: [235, 128, .18, .33, 720],
  snout: [170, 95, .25, .32, 540],
  squeeze: [315, 194, .15, .12, 960],
  release: [145, 315, .19, .22, 540],
  bounce: [260, 82, .24, .29, 520],
  pet: [152, 112, .28, .14, 510],
  heal: [522, 785, .36, .22, 1650],
  sleep: [88, 62, .75, .08, 300],
}

export class PiggyAudio {
  private context?: AudioContext
  private master?: GainNode
  private readonly last = new Map<Cue, number>()
  private readonly pending = new Map<Cue, number>()
  private noise?: AudioBuffer
  enabled = true
  volume = .48

  unlock() {
    if (!this.enabled) return
    try {
      const Context = window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!this.context && Context) {
        this.context = new Context()
        this.master = this.context.createGain()
        this.master.gain.value = this.volume
        const limiter = this.context.createDynamicsCompressor()
        this.master.connect(limiter).connect(this.context.destination)
        const frames = Math.ceil(this.context.sampleRate * .22)
        this.noise = this.context.createBuffer(1, frames, this.context.sampleRate)
        const samples = this.noise.getChannelData(0)
        for (let i = 0; i < frames; i++) samples[i] = Math.random() * 2 - 1
        this.context.onstatechange = this.flush
      }
      // Safari may only grant touch activation at pointerup/click.
      if (this.context && this.context.state !== 'running' && this.context.state !== 'closed') {
        void this.context.resume().then(this.flush, () => {})
      }
    } catch {
      // Interaction stays available when the device cannot start audio.
    }
  }

  update(enabled: boolean, volume: number) {
    this.enabled = enabled
    if (!enabled || volume === 0) this.pending.clear()
    this.volume = volume
    if (this.context && this.master) {
      this.master.gain.setTargetAtTime(enabled ? volume : 0, this.context.currentTime, .025)
    }
  }

  play(cue: Cue) {
    if (!this.enabled || !this.volume || document.hidden) return
    if (this.context?.state === 'running') {
      this.schedule(cue, this.flush())
    } else if (this.context && cue !== 'sleep') {
      this.pending.set(cue, performance.now())
    }
  }

  private flush = () => {
    if (this.context?.state !== 'running' || !this.pending.size) return 0
    const queued = [...this.pending.entries()]
    this.pending.clear()
    if (!this.enabled || !this.volume || document.hidden) return 0
    const now = performance.now()
    let offset = 0
    for (const [cue, when] of queued) {
      if (now - when > 1800) continue
      this.schedule(cue, offset)
      offset += .04
    }
    return offset
  }

  private schedule(cue: Cue, offset = 0) {
    const ctx = this.context!
    const now = ctx.currentTime + offset
    if (now - (this.last.get(cue) ?? -Infinity) < (cue === 'squeeze' ? .13 : .065)) return
    this.last.set(cue, now)
    const [start, end, duration, loudness, cutoff] = sounds[cue]
    const gain = ctx.createGain()
    const filter = ctx.createBiquadFilter()
    const note = ctx.createOscillator()
    filter.type = 'lowpass'
    filter.frequency.value = cutoff
    note.type = cue === 'heal' || cue === 'release' ? 'sine' : 'triangle'
    note.frequency.setValueAtTime(start, now)
    note.frequency.exponentialRampToValueAtTime(end, now + duration * .83)
    gain.gain.setValueAtTime(.0001, now)
    gain.gain.exponentialRampToValueAtTime(loudness, now + (cue === 'sleep' ? .12 : .019))
    gain.gain.exponentialRampToValueAtTime(.0001, now + duration)
    note.connect(filter).connect(gain).connect(this.master!)
    const wobble = ctx.createOscillator()
    const depth = ctx.createGain()
    wobble.frequency.value = cue === 'sleep' ? 12 : 25
    depth.gain.value = cue === 'snout' || cue === 'poke' ? 27 : 8
    wobble.connect(depth).connect(note.frequency)
    wobble.start(now)
    wobble.stop(now + duration)
    note.start(now)
    note.stop(now + duration)
    if (this.noise && (cue === 'snout' || cue === 'poke' || cue === 'squeeze' || cue === 'sleep')) {
      const air = ctx.createBufferSource()
      const nose = ctx.createBiquadFilter()
      const breath = ctx.createGain()
      const tail = now + Math.min(duration, .19)
      air.buffer = this.noise
      nose.type = 'bandpass'
      nose.frequency.value = cue === 'squeeze' ? 1100 : cue === 'sleep' ? 330 : 640
      nose.Q.value = 1.1
      breath.gain.setValueAtTime(.001, now)
      breath.gain.exponentialRampToValueAtTime(cue === 'snout' ? .16 : .078, now + .027)
      breath.gain.exponentialRampToValueAtTime(.001, tail)
      air.connect(nose).connect(breath).connect(this.master!)
      air.start(now)
      air.stop(tail)
      air.onended = () => { air.disconnect(); nose.disconnect(); breath.disconnect() }
    }
    note.onended = () => {
      note.disconnect()
      wobble.disconnect()
      depth.disconnect()
      filter.disconnect()
      gain.disconnect()
    }
  }

  dispose() {
    this.pending.clear()
    if (this.context) {
      this.context.onstatechange = null
      void this.context.close().catch(() => {})
    }
  }
}
