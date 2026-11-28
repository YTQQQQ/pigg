import React, { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ChevronDown, CircleHelp, Expand, Hand, Heart, LoaderCircle, Maximize, Minimize, MousePointer2,
  Palette, Rotate3D, RotateCcw, Volume2, VolumeX, X,
} from 'lucide-react'
import { Piggy } from './piggy'
import './style.css'

const themes = [
  { name: '草莓奶油', top: '#fff5f7', bottom: '#f9dce8', center: '#fff7ef', pop: '#be3868', brand: '#623044', swatch: '#f5a6bf', light: '#fff3ef', rim: '#ffe8f4', shadow: '#b45d7d' },
  { name: '蜜桃汽水', top: '#fff4e8', bottom: '#fbdccc', center: '#fffdf1', pop: '#a5413e', brand: '#633b39', swatch: '#f6a98e', light: '#fff1da', rim: '#ffccad', shadow: '#ba746d' },
  { name: '蓝色云朵', top: '#f3f7ff', bottom: '#dce9ff', center: '#fbf4ff', pop: '#62549a', brand: '#40356a', swatch: '#afc3f5', light: '#f3eeff', rim: '#c6d9ff', shadow: '#846caa' },
  { name: '奶油白', top: '#fffaf4', bottom: '#f3e7d8', center: '#fffdf8', pop: '#a24b64', brand: '#5f3f43', swatch: '#ecd9be', light: '#fff5e9', rim: '#fff3db', shadow: '#a47a79' },
  { name: '夜间星空', top: '#29203f', bottom: '#4e355f', center: '#6f4773', pop: '#ffd1e7', brand: '#fff1f7', swatch: '#5f4a83', light: '#f4d1f2', rim: '#baa3ff', shadow: '#180f31' },
]

const read = (key: string) => { try { return localStorage.getItem(key) } catch { return null } }
const save = (key: string, value: string) => { try { localStorage.setItem(key, value) } catch { /* optional preference */ } }
const readNumber = (key: string, fallback: number, max: number) => Math.min(max, Math.max(0, Number(read(key) ?? fallback) || 0))

type Panel = 'help' | 'theme' | 'sound' | null
const lessons = [
  { title: '轻轻戳一下', info: '点点小猪，看看它的反应。', Icon: MousePointer2 },
  { title: '捏捏软脸颊', info: '按住脸颊拖动，也可以用两根手指。', Icon: Expand },
  { title: '摸摸头', info: '轻扫额头，给小猪补充活力。', Icon: Hand },
]

function DockButton({ Icon, children, onClick, chosen = false }: {
  Icon: typeof Heart; children: ReactNode; onClick: () => void; chosen?: boolean
}) {
  return <button className={'tool' + (chosen ? ' chosen' : '')} onClick={onClick}>
    <span className="tool-icon"><Icon aria-hidden size={21} strokeWidth={1.85}/></span>
    <span>{children}</span>
  </button>
}

function App() {
  const app = useRef<HTMLDivElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const particles = useRef<HTMLDivElement>(null)
  const engine = useRef<Piggy | null>(null)
  const hpBar = useRef<HTMLDivElement>(null)
  const delayedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const stepRef = useRef(read('piggy-guide') === 'done' ? 3 : 0)
  const [step, setStep] = useState(stepRef.current)
  const [hp, setHp] = useState(100)
  const [delayed, setDelayed] = useState(100)
  const [ready, setReady] = useState(false)
  const [fault, setFault] = useState('')
  const [resetKey, reload] = useState(0)
  const [themeIndex, setThemeIndex] = useState(() => readNumber('piggy-theme', 0, themes.length - 1))
  const [sound, setSound] = useState(() => read('piggy-muted') !== 'yes')
  const [volume, setVolume] = useState(() => readNumber('piggy-volume', 48, 100))
  const [panel, setPanel] = useState<Panel>(null)
  const [full, setFull] = useState(false)
  const [focusMode, setFocusMode] = useState(false)
  const theme = themes[themeIndex] ?? themes[0]

  useEffect(() => {
    let alive = true
    let toy: Piggy | undefined
    try {
      toy = new Piggy(stage.current!, particles.current!, event => {
        setHp(event.hp)
        clearTimeout(delayedTimer.current)
        delayedTimer.current = setTimeout(() => setDelayed(event.hp), 240)
        hpBar.current?.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.045)' }, { transform: 'scale(1)' }], { duration: 370 })
        const expected = ['poke', 'pinch', 'pet'][stepRef.current]
        if (event.action === expected && expected) {
          stepRef.current += 1
          setStep(stepRef.current)
          if (stepRef.current === 3) save('piggy-guide', 'done')
        }
      }, error => { if (alive) { setFault(error); setReady(false) } })
      engine.current = toy
      toy.load().then(() => { if (alive) setReady(true) }).catch(error => {
        if (alive) { console.error(error); setFault('小猪暂时加载失败，请再试一次。') }
      })
    } catch (error) {
      console.error(error)
      setFault('这里暂时无法开启 3D。请在支持 WebGL 2 的浏览器中打开。')
    }
    return () => {
      alive = false
      clearTimeout(delayedTimer.current)
      toy?.dispose()
      engine.current = null
    }
  }, [resetKey])

  useEffect(() => {
    engine.current?.setLights(theme.light, theme.rim, theme.shadow)
    save('piggy-theme', String(themeIndex))
  }, [theme, themeIndex, resetKey])

  useEffect(() => {
    engine.current?.setSound(sound, volume / 100)
    save('piggy-muted', sound ? 'no' : 'yes')
    save('piggy-volume', String(volume))
  }, [sound, volume, resetKey])

  useEffect(() => {
    const changed = () => {
      setFull(Boolean(document.fullscreenElement))
      setFocusMode(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setPanel(null); setFocusMode(false) }
    }
    document.addEventListener('fullscreenchange', changed)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('fullscreenchange', changed)
      document.removeEventListener('keydown', escape)
    }
  }, [])

  async function fullscreen() {
    setPanel(null)
    if (document.fullscreenElement) { await document.exitFullscreen().catch(() => {}); return }
    if (focusMode) { setFocusMode(false); return }
    setFocusMode(true)
    if (document.fullscreenEnabled) {
      try { await app.current?.requestFullscreen?.() } catch { /* keep viewport focus mode */ }
    }
  }

  function toggleSound() {
    engine.current?.setSound(!sound, volume / 100, true)
    setSound(!sound)
  }

  const colors = {
    '--top': theme.top, '--bottom': theme.bottom, '--glow': theme.center,
    '--accent': theme.pop, '--ink': theme.brand, '--swatch': theme.swatch,
    '--hp': hp + '%', '--delayed': delayed + '%',
  } as CSSProperties
  const lesson = lessons[step]
  const HintIcon = hp ? lesson?.Icon ?? Hand : Heart

  return (
    <div className={`playroom ${themeIndex === 4 ? 'night' : ''} ${focusMode ? 'focus-mode' : ''}`} ref={app} style={colors}>
      <div className="wash" aria-hidden="true" />
      <header className="topbar">
        <div className="wordmark">
          <img src="./piggy.svg" alt="" width="46" height="46" />
          <div><h1>小猪QQ</h1><span>PIGGY QQ</span></div>
        </div>
        <div className={'vitals' + (hp === 0 ? ' resting' : '')} ref={hpBar} role="meter" aria-label="小猪活力" aria-valuemin={0} aria-valuemax={100} aria-valuenow={hp}>
          <span className="vital-heart"><Heart fill="currentColor" size={18}/></span>
          <div className="vital-data">
            <div className="vital-label"><span>活力 <b>HP</b></span><span><strong>{hp}</strong><span className="denominator"> / 100</span></span></div>
            <div className="track"><i className="trail"/><i className="level"/></div>
          </div>
        </div>
        <div className="header-actions">
          <button className="round" aria-label="手势教学" aria-expanded={panel === 'help'} onClick={() => setPanel(panel === 'help' ? null : 'help')} title="手势教学"><CircleHelp size={20}/></button>
          <div className="sound-control">
            <button className="round sound-toggle" aria-label={sound ? '关闭音效' : '开启音效'} aria-pressed={sound} onClick={toggleSound} title={sound ? '关闭音效' : '开启音效'}>
              {sound ? <Volume2 size={20}/> : <VolumeX size={20}/>}
            </button>
            <button className="sound-more" aria-label="调节音量" aria-expanded={panel === 'sound'} onClick={() => setPanel(panel === 'sound' ? null : 'sound')}><ChevronDown size={14}/></button>
          </div>
        </div>
      </header>

      <main className="experience">
        <div className="stage" ref={stage} tabIndex={0} role="group" aria-label="3D 小猪互动区。空格轻戳，回车抚摸，左右方向键旋转。" onPointerDown={() => panel && setPanel(null)}>
          <div className="halo" aria-hidden="true"/>
          <div className="ambient" aria-hidden="true">
            <span className="twinkle twinkle-one">✧</span><span className="twinkle twinkle-two">✦</span>
            <span className="twinkle twinkle-three">✦</span><span className="twinkle twinkle-four">✧</span>
            <i className="ambient-dot dot-one"/><i className="ambient-dot dot-two"/><i className="ambient-dot dot-three"/>
            <i className="ambient-dot dot-four"/><i className="ambient-dot dot-five"/>
          </div>
          <div className="particles" ref={particles} aria-hidden="true"/>
          {!ready && <div className="load-state" role="status">
            {fault ? <><span>{fault}</span><button onClick={() => { setFault(''); setHp(100); setDelayed(100); reload(key => key + 1) }}>重试</button></> :
              <><LoaderCircle className="spinner" size={20}/><span>小猪正在过来…</span></>}
          </div>}
        </div>

        <div className="interaction" aria-live="polite">
          <span className="hint-icon" key={step + ':' + Boolean(hp)}><HintIcon size={18} strokeWidth={1.8}/></span>
          <span className="hint-copy">
            <strong>{hp ? lesson?.title ?? '想怎么玩都可以' : '小猪在打盹'}</strong>
            <span>{hp ? lesson?.info ?? '捏捏脸颊，或拖动背景转个圈。' : '轻轻抚摸，或点爱心唤醒它。'}</span>
          </span>
          {hp > 0 && step < 3 && <button className="skip" onClick={() => { stepRef.current = 3; setStep(3); save('piggy-guide', 'done') }} aria-label="跳过手势教学" title="跳过教学"><X size={16}/></button>}
        </div>
      </main>

      <footer className="controls">
        {panel === 'theme' && <section className="popover theme-panel" aria-label="背景主题">
          <div className="popover-heading"><strong>背景主题</strong><button aria-label="关闭主题面板" onClick={() => setPanel(null)}><X size={17}/></button></div>
          <div className="swatches">{themes.map((item, i) => <button key={item.name}
            aria-pressed={themeIndex === i} onClick={() => setThemeIndex(i)}>
            <span style={{ background: item.swatch }} className={themeIndex === i ? 'selected' : ''} />
            {item.name}
          </button>)}</div>
        </section>}
        <nav className="dock" aria-label="玩具功能">
          <DockButton Icon={Heart} chosen onClick={() => { setPanel(null); engine.current?.pet() }}>摸摸</DockButton>
          <DockButton Icon={Rotate3D} onClick={() => { setPanel(null); engine.current?.resetView() }}>回正</DockButton>
          <DockButton Icon={Palette} chosen={panel === 'theme'} onClick={() => setPanel(panel === 'theme' ? null : 'theme')}>主题</DockButton>
          <DockButton Icon={full || focusMode ? Minimize : Maximize} onClick={() => void fullscreen()}>{full || focusMode ? '退出' : '全屏'}</DockButton>
          <DockButton Icon={RotateCcw} onClick={() => { setPanel(null); engine.current?.reset() }}>重置</DockButton>
        </nav>
      </footer>

      {panel === 'help' && <aside className="popover help-panel" aria-label="怎么玩">
        <div className="popover-heading"><strong>怎么玩</strong><button aria-label="关闭手势教学" onClick={() => setPanel(null)}><X size={17}/></button></div>
        {lessons.map(({ title, info, Icon }) => <div className="instruction" key={title}><Icon size={18}/><div><b>{title}</b><span>{info}</span></div></div>)}
        <div className="instruction"><Rotate3D size={18}/><div><b>转个圈</b><span>拖动小猪身边的空白处。</span></div></div>
      </aside>}
      {panel === 'sound' && <aside className="popover volume-panel" aria-label="音效音量">
        <div className="popover-heading"><strong>音效音量</strong><button aria-label="关闭音量面板" onClick={() => setPanel(null)}><X size={17}/></button></div>
        <label className="volume-row"><Volume2 size={18}/><input aria-label="音量" type="range" min="0" max="100" value={volume} onChange={event => {
          const value = Number(event.target.value)
          setVolume(value)
          engine.current?.setSound(sound, value / 100, true)
        }}/><span>{volume}%</span></label>
      </aside>}
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
