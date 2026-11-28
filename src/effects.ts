export class Effects {
  private cursor = 0
  private readonly slots: HTMLSpanElement[]
  private readonly animations = new Map<HTMLElement, Animation>()
  private readonly reduced = matchMedia('(prefers-reduced-motion: reduce)')

  constructor(private readonly host: HTMLElement) {
    this.slots = Array.from({ length: 50 }, () => {
      const node = document.createElement('span')
      node.hidden = true
      host.append(node)
      return node
    })
  }

  burst(x: number, y: number, amount: number, kind: 'star' | 'heart' | 'sleep') {
    const glyphs = kind === 'star' ? ['✦', '✧', '⋆', '○'] : kind === 'heart' ? ['♥', '♡', '✦'] : ['z', 'Z']
    const count = this.reduced.matches ? 2 : kind === 'sleep' ? 3 : 9
    for (let i = 0; i < count; i++) {
      const angle = Math.PI * 2 * i / count + Math.random() * .34
      const reach = 26 + Math.random() * 61
      this.emit(glyphs[i % glyphs.length], x, y, Math.cos(angle) * reach, Math.sin(angle) * reach - 32, kind, 530 + i * 24, false)
    }
    if (amount) this.emit(amount > 0 ? '+' + amount : '−' + Math.abs(amount), x, y, 0, -74, kind, 1000, true)
  }

  private emit(label: string, x: number, y: number, dx: number, dy: number, kind: string, duration: number, number: boolean) {
    const el = this.slots[this.cursor++ % this.slots.length]
    this.animations.get(el)?.cancel()
    el.hidden = false
    el.className = 'particle ' + kind + (number ? ' number' : '')
    el.textContent = label
    el.style.left = x + 'px'
    el.style.top = y + 'px'
    const animation = el.animate([
      { transform: 'translate(-50%, -50%) scale(.44)', opacity: 0 },
      { transform: 'translate(calc(-50% + ' + dx * .28 + 'px), calc(-50% + ' + dy * .31 + 'px)) scale(1.18)', opacity: 1, offset: .24 },
      { transform: 'translate(calc(-50% + ' + dx + 'px), calc(-50% + ' + dy + 'px)) scale(.76)', opacity: 0 },
    ], { duration, easing: 'cubic-bezier(.14,.7,.23,1)' })
    this.animations.set(el, animation)
    animation.onfinish = () => {
      el.hidden = true
      this.animations.delete(el)
    }
  }

  clear() {
    this.animations.forEach(animation => animation.cancel())
    this.animations.clear()
    this.slots.forEach(el => { el.hidden = true })
  }

  dispose() {
    this.clear()
    this.host.replaceChildren()
  }
}
