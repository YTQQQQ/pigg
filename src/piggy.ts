import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { PiggyAudio } from './audio'
import { Dent, SoftMesh, Spring, clamp, smooth, type Pose, type Zone } from './soft'
import { Effects } from './effects'

type Feedback = { hp: number; status: 'ready' | 'rest'; action?: 'poke' | 'pet' | 'pinch' | 'orbit' }
type Region = 'snout' | 'left' | 'right' | 'brow' | 'body' | 'ear'
type Expression = 'smile' | 'surprise' | 'squint' | 'puff' | 'pinch' | 'wink' | 'spiral' | 'happy' | 'drowsy' | 'sleep'
type Contact = {
  id: number; x: number; y: number; start: number; distance: number; region: Region | 'orbit' | 'blocked';
  dent?: Dent; plane?: T.Plane; startWorld?: T.Vector3; inward?: T.Vector3;
  lastPet: number; sweep: number; squeezing: boolean;
}
type Hit = { region: Region; zone: Zone; point: T.Vector3; normal: T.Vector3 }
type Limb = { assembly: T.Group; spring: Spring; side: number; tail?: boolean }

const vec = (x: number, y: number, z: number) => new T.Vector3(x, y, z)
const mouthAt = vec(0, 1.205, .677)
const restYaw = -.115
const fixedStep = 1 / 120
const isFace = (name: string) => /^(head|ear|inner_ear|eye|shine|snout|nostril|smile|blush)/.test(name)
const materialColors: Record<string, string> = {
  skin: '#faaebe', hoof: '#f07892', foot: '#f07892', inner_ear: '#f07892',
  snout: '#f07892', blush: '#f6899f', nostril: '#772b41', smile: '#772b41',
  eye: '#1e181e', shine: '#fff7f8',
}
const clampSize = (v: T.Vector3, max: number) => v.lengthSq() > max * max ? v.setLength(max) : v
const setPose = (pose: Pose, sx: number, sy: number, sz: number, x = 0, y = 0, z = 0) => {
  pose.scale.set(sx, sy, sz)
  pose.shift.set(x, y, z)
}
const poseAt = (pivot: T.Vector3): Pose => ({ pivot, scale: vec(1, 1, 1), shift: vec(0, 0, 0) })

export class Piggy {
  private readonly scene = new T.Scene()
  private readonly camera = new T.OrthographicCamera(0, 0, 0, 0, .1, 30)
  private readonly renderer: T.WebGLRenderer
  private readonly root = new T.Group()
  private readonly toy = new T.Group()
  private readonly face = new T.Group()
  private readonly body = new T.Group()
  private readonly key = new T.DirectionalLight('#fff3ef', 1.62)
  private readonly rim = new T.DirectionalLight('#ffe8f4', 1.74)
  private readonly hemisphere = new T.HemisphereLight('#fff5fb', '#ffe5ec', 1.64)
  private readonly shadow: T.Mesh<T.PlaneGeometry, T.ShaderMaterial>
  private readonly ray = new T.Raycaster()
  private readonly ndc = new T.Vector2()
  private readonly gaze = new T.Vector2()
  private readonly scratch = new T.Vector3()
  private readonly inverse = new T.Matrix4()
  private readonly inverseLinear = new T.Matrix3()
  private readonly soft: SoftMesh[] = []
  private readonly targets: T.Mesh[] = []
  private readonly byName = new Map<string, SoftMesh>()
  private readonly limb = new Map<string, Limb>()
  private readonly poses = new Map<string, Pose>()
  private readonly contacts = new Map<number, Contact>()
  private readonly dents: Dent[] = []
  private readonly activeFace: Dent[] = []
  private readonly activeBody: Dent[] = []
  private readonly audio = new PiggyAudio()
  private readonly effects: Effects
  private readonly resizeObserver: ResizeObserver
  private readonly listeners = new AbortController()
  private readonly jolt = new Spring()
  private readonly tilt = new Spring()
  private readonly twist = new Spring()
  private readonly faceSpring = new Spring()
  private readonly lightColor = new T.Color('#fff3ef')
  private readonly rimColor = new T.Color('#ffe8f4')
  private readonly shadeColor = new T.Color('#b45d7d')
  private readonly reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  private frame = 0
  private isDisposed = false
  private loaded = false
  private hp = 100
  private width = 1
  private height = 1
  private currentYaw = restYaw
  private targetYaw = restYaw
  private currentPitch = .075
  private targetPitch = .075
  private time = 0
  private previous = 0
  private accumulator = 0
  private idle = 0
  private nextBlink = 3.5
  private blinkTime = -1
  private faceUntil = 0
  private transient: Expression = 'smile'
  private faceName: Expression = 'smile'
  private previousSnore = -10
  private mouthOpen = 0
  private mouthWidth = 1
  private smileArc = 1
  private eyeLeft = 1
  private eyeRight = 1
  private spiral = .001
  private puffy = 0
  private flaps = 0
  private tapCount = 0
  private prevTap = -5
  private frameAverage = 16.6
  private nextBudget = 2
  private pixelRatio = Math.min(devicePixelRatio, 1.65)

  constructor(
    private readonly host: HTMLElement,
    effectHost: HTMLElement,
    private readonly feedback: (event: Feedback) => void,
    private readonly fault: (error: string) => void,
  ) {
    this.renderer = new T.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'high-performance' })
    this.effects = new Effects(effectHost)
    this.renderer.setClearColor(0x000000, 0)
    this.renderer.toneMapping = T.NeutralToneMapping
    this.renderer.toneMappingExposure = 1
    this.renderer.domElement.setAttribute('aria-hidden', 'true')
    this.host.prepend(this.renderer.domElement)
    this.scene.add(this.root, this.hemisphere, this.key, this.rim)
    this.root.add(this.toy)
    this.toy.add(this.body, this.face)

    this.key.position.set(-3.5, 5.2, 4.5)
    this.key.target.position.set(0, 1.12, 0)
    this.rim.position.set(3, 3.8, -3)
    const fill = new T.DirectionalLight('#fff5f7', .48)
    fill.position.set(2.8, 1.5, 5)
    this.scene.add(fill, this.key.target)

    this.shadow = new T.Mesh(new T.PlaneGeometry(4.4, 3.15), new T.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { tint: { value: this.shadeColor.clone() }, opacity: { value: 1 } },
      vertexShader: 'varying vec2 vUv; void main(){vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: `varying vec2 vUv; uniform vec3 tint; uniform float opacity;
        void main(){vec2 p=(vUv-.5)*2.; float a=exp(-dot(p*vec2(2.9,3.25),p*vec2(2.9,3.25)))*.29;
        float b=exp(-dot(p*vec2(4.1,4.8),p*vec2(4.1,4.8)))*.2;
        gl_FragColor=vec4(tint,(a+b)*opacity);
        #include <colorspace_fragment>
        }`,
    }))
    this.shadow.rotation.x = -Math.PI / 2
    this.shadow.position.set(0, -.062, .11)
    this.scene.add(this.shadow)
    this.resizeObserver = new ResizeObserver(this.resize)
    this.resizeObserver.observe(host)
    this.bind()
    this.resize()
    this.frame = requestAnimationFrame(this.animate)
  }

  async load() {
    const url = import.meta.env.BASE_URL + 'models/piggy.glb'
    const asset = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(url)
    if (this.isDisposed) {
      asset.scene.traverse(obj => {
        if (obj instanceof T.Mesh) {
          obj.geometry.dispose()
          for (const material of Array.isArray(obj.material) ? obj.material : [obj.material]) material.dispose()
        }
      })
      return
    }
    asset.scene.updateMatrixWorld(true)
    asset.scene.traverse(obj => {
      if (!(obj instanceof T.Mesh)) return
      const name = obj.name
      const family = name.replace(/-?\d+$/, '')
      const zone = isFace(name) ? 'face' : 'body'
      const shape: T.BufferGeometry = obj.geometry.clone()
      // Meshopt GLB stores normalized, interleaved integers. Decode before baking transforms.
      for (const name of ['position', 'normal']) {
        const source = shape.getAttribute(name)
        const decoded = new T.BufferAttribute(new Float32Array(source.count * 3), 3)
        for (let i = 0; i < source.count; i++) decoded.setXYZ(i, source.getX(i), source.getY(i), source.getZ(i))
        shape.setAttribute(name, decoded)
      }
      shape.applyMatrix4(obj.matrixWorld)
      if (family === 'smile') shape.translate(0, 0, .031)
      if (family === 'inner_ear') shape.scale(1, 1, .68).translate(0, 0, .052)
      const painted = family === 'head' || family === 'body'
      if (painted) this.paint(shape, family)
      const material = new T.MeshPhysicalMaterial({
        color: painted ? '#ffffff' : materialColors[family] ?? materialColors.skin,
        vertexColors: painted,
        roughness: family === 'eye' ? .26 : .57,
        clearcoat: family === 'eye' ? .27 : .12,
        clearcoatRoughness: .43,
        sheen: family === 'eye' || family === 'shine' ? 0 : .25,
        sheenColor: new T.Color('#ffdce5'),
        sheenRoughness: .78,
      })
      obj.geometry.dispose()
      for (const mat of Array.isArray(obj.material) ? obj.material : [obj.material]) mat.dispose()
      const mesh = new T.Mesh(shape, material)
      mesh.name = name
      mesh.visible = family !== 'blush'
      this.attach(mesh, zone)
      if (mesh.visible) this.targets.push(mesh)
    })
    if (!this.byName.has('head') || !this.byName.has('snout')) throw new Error('模型缺少头部或鼻子网格。')
    this.addExpressions()
    this.loaded = true
    this.host.dataset.ready = 'true'
  }

  private paint(shape: T.BufferGeometry, region: string) {
    const base = new T.Color(materialColors.skin)
    const cheek = new T.Color('#f57e9d')
    const occlusion = new T.Color('#db8c9e')
    const tint = new T.Color()
    const pos = shape.getAttribute('position')
    const data = new Float32Array(pos.count * 3)
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i)
      if (region === 'head') {
        const weight = Math.exp(-(((Math.abs(x) - .543) / .156) ** 2 + ((y - 1.36) / .075) ** 2))
        tint.copy(base).lerp(cheek, weight * .88 * T.MathUtils.smoothstep(z, .3, .57))
      } else {
        const weight = Math.exp(-(((y - .89) / .19) ** 2)) * Math.exp(-(x * x) / .32)
        tint.copy(base).lerp(occlusion, weight * .38)
      }
      tint.toArray(data, i * 3)
    }
    shape.setAttribute('color', new T.BufferAttribute(data, 3))
  }

  private attach(mesh: T.Mesh, zone: Zone) {
    const deformer = new SoftMesh(mesh, zone)
    this.soft.push(deformer)
    this.byName.set(mesh.name, deformer)
    const side = mesh.name.endsWith('-1') ? -1 : 1
    let limbName = '', pivot: T.Vector3 | undefined
    if (/^(ear|inner_ear)/.test(mesh.name)) {
      limbName = 'ear' + side
      pivot = vec(side * .58, 1.91, 0)
    } else if (/^(arm|hoof)/.test(mesh.name)) {
      limbName = 'arm' + side
      pivot = vec(side * .47, .73, .28)
    } else if (mesh.name.startsWith('foot')) {
      limbName = 'foot' + side
      pivot = vec(side * .48, .21, .17)
    } else if (mesh.name === 'tail') {
      limbName = 'tail'
      pivot = vec(0, .47, -.52)
    }
    const parent = zone === 'face' ? this.face : this.body
    if (pivot) {
      let limb = this.limb.get(limbName)
      if (!limb) {
        const pivotGroup = new T.Group()
        const assembly = new T.Group()
        pivotGroup.position.copy(pivot)
        assembly.position.copy(pivot).negate()
        pivotGroup.add(assembly)
        parent.add(pivotGroup)
        limb = { assembly, spring: new Spring(), side, tail: limbName === 'tail' }
        this.limb.set(limbName, limb)
      }
      limb.assembly.add(mesh)
    } else {
      parent.add(mesh)
    }
  }

  private addExpressions() {
    const color = (c: string) => new T.MeshStandardMaterial({ color: c, roughness: .64 })
    const mouth = new T.Mesh(new T.SphereGeometry(1, 32, 20), color('#612237'))
    mouth.name = 'openMouth'
    mouth.geometry.scale(.136, .111, .027).translate(mouthAt.x, mouthAt.y - .011, mouthAt.z)
    this.attach(mouth, 'face')
    const tongue = new T.Mesh(new T.SphereGeometry(1, 24, 12), color('#f07e97'))
    tongue.name = 'tongue'
    tongue.geometry.scale(.072, .039, .015).translate(0, 1.152, .695)
    this.attach(tongue, 'face')
    for (const side of [-1, 1]) {
      const eye = vec(side * .37, 1.6, .683)
      const ocular = poseAt(eye)
      this.poses.set('eye' + side, ocular)
      this.poses.set('shine' + side, ocular)
      const points = Array.from({ length: 49 }, (_, i) => {
        const t = i / 48, angle = t * 4.9 * Math.PI
        const radius = .005 + t * .105
        return vec(eye.x + Math.cos(angle) * radius, eye.y + Math.sin(angle) * radius, eye.z + .029 - t * .017)
      })
      const spiral = new T.Mesh(new T.TubeGeometry(new T.CatmullRomCurve3(points), 48, .011, 7, false), color('#261421'))
      spiral.name = 'spiral' + side
      this.attach(spiral, 'face')
      this.poses.set(spiral.name, poseAt(eye))
    }
    this.poses.set('openMouth', poseAt(mouthAt))
    this.poses.set('tongue', this.poses.get('openMouth')!)
    this.poses.set('smile', poseAt(mouthAt))
  }

  private resize = () => {
    const { width, height } = this.host.getBoundingClientRect()
    this.width = Math.max(1, width)
    this.height = Math.max(1, height)
    const viewport = Math.max(3.4, 2.78 * this.height / this.width)
    const halfWidth = viewport * this.width / this.height / 2
    Object.assign(this.camera, { left: -halfWidth, right: halfWidth, top: viewport / 2, bottom: -viewport / 2 })
    this.camera.position.set(0, 2.04, 8)
    this.camera.lookAt(0, 1.21, 0)
    this.camera.updateProjectionMatrix()
    this.camera.updateMatrixWorld()
    this.renderer.setPixelRatio(this.pixelRatio)
    this.renderer.setSize(this.width, this.height, false)
  }

  private bind() {
    const signal = this.listeners.signal
    this.host.addEventListener('pointerdown', this.down, { signal })
    this.host.addEventListener('pointermove', this.move, { signal })
    this.host.addEventListener('pointerup', this.up, { signal })
    this.host.addEventListener('pointercancel', this.cancel, { signal })
    this.host.addEventListener('lostpointercapture', this.cancel, { signal })
    this.host.addEventListener('keydown', this.keyDown, { signal })
    this.host.addEventListener('contextmenu', event => event.preventDefault(), { signal })
    this.renderer.domElement.addEventListener('webglcontextlost', event => {
      event.preventDefault()
      this.fault('3D 图形连接已中断，请重新打开玩具。')
    }, { signal })
    window.addEventListener('blur', this.cancelAll, { signal })
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.cancelAll() }, { signal })
  }

  private getRay(x: number, y: number) {
    const rect = this.host.getBoundingClientRect()
    this.ndc.set((x - rect.left) / this.width * 2 - 1, 1 - (y - rect.top) / this.height * 2)
    this.ray.setFromCamera(this.ndc, this.camera)
  }

  private hit(x: number, y: number): Hit | undefined {
    this.getRay(x, y)
    const found = this.ray.intersectObjects(this.targets, false).find(part => part.object.visible)
    if (!found) return
    const name = found.object.name
    const face = isFace(name)
    const space = face ? this.face : this.body
    const point = space.worldToLocal(found.point.clone())
    let region: Region = 'body'
    if (face) {
      if (/^(ear|inner_ear)/.test(name)) region = 'ear'
      else if (/^(snout|nostril)/.test(name)) region = 'snout'
      else if (point.z > .26 && point.y < 1.69 && point.y > .98) region = point.x < 0 ? 'left' : 'right'
      else region = 'brow'
    }
    const normal = found.normal
      ? found.normal.clone().transformDirection(found.object.matrixWorld)
        .transformDirection(this.inverse.copy(space.matrixWorld).invert())
      : vec(0, 0, 1)
    return { region, zone: face ? 'face' : 'body', point, normal }
  }

  private down = (e: PointerEvent) => {
    if (!this.loaded || e.button !== 0 || this.contacts.size >= 5) return
    e.preventDefault()
    this.audio.unlock()
    this.idle = this.time
    const hit = this.hit(e.clientX, e.clientY)
    const contact: Contact = {
      id: e.pointerId, x: e.clientX, y: e.clientY, start: this.time, distance: 0, lastPet: -10, sweep: 0, squeezing: false,
      region: hit ? hit.region : this.contacts.size ? 'blocked' : 'orbit',
    }
    if (hit) {
      for (const p of this.contacts.values()) if (p.region === 'orbit') p.region = 'blocked'
      if (this.hp) {
        contact.dent = new Dent(hit.point, hit.zone === 'face' ? .69 : .72, hit.zone)
        contact.inward = hit.normal.clone().multiplyScalar(-.107)
        contact.dent.target.copy(contact.inward)
        contact.startWorld = (hit.zone === 'face' ? this.face : this.body).localToWorld(hit.point.clone())
        contact.plane = new T.Plane().setFromNormalAndCoplanarPoint(this.camera.getWorldDirection(vec(0, 0, 0)), contact.startWorld)
        this.dents.push(contact.dent)
      }
    }
    this.contacts.set(e.pointerId, contact)
    this.host.setPointerCapture(e.pointerId)
    this.host.dataset.dragging = 'true'
    this.noteContactCount()
  }

  private move = (e: PointerEvent) => {
    const contact = this.contacts.get(e.pointerId)
    if (e.pointerType === 'mouse') {
      const rect = this.host.getBoundingClientRect()
      this.gaze.set(clamp((e.clientX - rect.left) / this.width * 2 - 1, -1, 1), clamp((e.clientY - rect.top) / this.height * 2 - 1, -1, 1))
    }
    if (!contact) return
    e.preventDefault()
    const dx = e.clientX - contact.x
    const dy = e.clientY - contact.y
    const delta = Math.hypot(dx, dy)
    contact.x = e.clientX
    contact.y = e.clientY
    contact.distance += delta
    contact.sweep += delta
    if (contact.region === 'blocked') return
    this.idle = this.time
    if (contact.region === 'orbit') {
      this.targetYaw += dx * .011
      this.targetPitch = clamp(this.targetPitch + dy * .007, -.35, .54)
      if (contact.distance > 13 && contact.distance - delta <= 13) this.feedback({ hp: this.hp, status: this.hp ? 'ready' : 'rest', action: 'orbit' })
      return
    }

    const cheek = contact.region === 'left' || contact.region === 'right' || contact.region === 'snout'
    if ((!cheek || !this.hp) && contact.sweep >= 34 && this.time - contact.lastPet > .38) {
      contact.sweep = 0
      contact.lastPet = this.time
      this.pet(e.clientX, e.clientY, 5)
    }

    if (contact.dent && this.hp) {
      const space = contact.dent.zone === 'face' ? this.face : this.body
      this.getRay(e.clientX, e.clientY)
      if (this.ray.ray.intersectPlane(contact.plane!, this.scratch)) {
        this.scratch.sub(contact.startWorld!)
        this.scratch.applyMatrix3(this.inverseLinear.setFromMatrix4(this.inverse.copy(space.matrixWorld).invert()))
        clampSize(this.scratch.multiplyScalar(cheek ? .76 : .4), cheek ? .31 : .17)
        clampSize(contact.dent.target.copy(contact.inward!).add(this.scratch), cheek ? .31 : .19)
        if (cheek && contact.distance > 13 && !contact.squeezing) {
          contact.squeezing = true
          this.audio.play('squeeze')
          this.feedback({ hp: this.hp, status: 'ready', action: 'pinch' })
        }
      }
    }
  }

  private end(contact: Contact, cancelled: boolean) {
    this.contacts.delete(contact.id)
    this.noteContactCount()
    if (contact.dent) {
      contact.dent.active = false
      contact.dent.target.set(0, 0, 0)
    }
    if (!cancelled && contact.region !== 'orbit' && contact.region !== 'blocked') {
      if (this.hp && contact.distance < 12 && this.time - contact.start < .29) {
        this.poke(contact.region, contact.dent, contact.x, contact.y)
      } else if (this.hp && contact.dent && contact.lastPet < contact.start) {
        this.audio.play('release')
        this.temporary(contact.squeezing ? 'wink' : 'puff', .65)
        this.jolt.speed += .67
      } else if (!this.hp && contact.distance < 12) {
        this.audio.play('sleep')
        this.spawn(contact.x, contact.y, 0, 'sleep')
      }
    }
    if (this.host.hasPointerCapture(contact.id)) this.host.releasePointerCapture(contact.id)
    this.host.dataset.dragging = String(this.contacts.size > 0)
  }

  private noteContactCount() {
    this.host.dataset.contacts = String(Array.from(this.contacts.values()).filter(contact => contact.dent).length)
  }

  private up = (e: PointerEvent) => {
    const contact = this.contacts.get(e.pointerId)
    if (contact) {
      this.audio.unlock()
      this.end(contact, false)
    }
  }

  private cancel = (e: PointerEvent) => {
    const contact = this.contacts.get(e.pointerId)
    if (contact) this.end(contact, true)
  }

  private cancelAll = () => {
    for (const contact of this.contacts.values()) this.end(contact, true)
  }

  private keyDown = (e: KeyboardEvent) => {
    if (!this.loaded) return
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault()
      this.targetYaw += e.key === 'ArrowLeft' ? -.28 : .28
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (!e.repeat) this.pet()
    } else if (e.key === ' ' && !e.repeat) {
      e.preventDefault()
      this.audio.unlock()
      if (!this.hp) return
      const dent = new Dent(vec(0, 1.44, .86), .62, 'face')
      this.dents.push(dent)
      this.poke('snout', dent)
    }
  }

  private spawn(x: number | undefined, y: number | undefined, amount: number, kind: 'star' | 'heart' | 'sleep') {
    const rect = this.host.getBoundingClientRect()
    this.effects.burst(x === undefined ? this.width * .5 : x - rect.left, y === undefined ? this.height * .39 : y - rect.top, amount, kind)
  }

  private poke(region: Region, dent?: Dent, x?: number, y?: number) {
    if (!this.hp) return
    const amount = Math.min(this.hp, region === 'snout' ? 8 : region === 'body' ? 4 : region === 'ear' ? 3 : 5)
    this.hp -= amount
    this.idle = this.time
    if (dent) {
      dent.active = false
      dent.target.set(0, 0, 0)
      dent.speed.addScaledVector(dent.center.clone().sub(vec(0, dent.center.y, 0)).normalize(), -3.6)
    }
    const side = region === 'left' ? -1 : region === 'right' ? 1 : Math.sign(dent?.center.x ?? 0)
    this.jolt.speed += region === 'body' ? 3.6 : 1.7
    this.tilt.speed += -side * 1.8
    this.twist.speed += side * 1.25
    this.faceSpring.speed -= region === 'snout' ? 2.8 : 1.5
    this.flaps = .75
    for (const limb of this.limb.values()) limb.spring.speed += 2 + .7 * limb.side * side
    this.tapCount = this.time - this.prevTap < .8 ? this.tapCount + 1 : 0
    this.prevTap = this.time
    this.temporary(this.tapCount >= 3 ? 'spiral' : region === 'ear' ? 'wink' : region === 'body' ? 'puff' : this.tapCount % 2 ? 'squint' : 'surprise', .63)
    if (!this.hp) {
      this.dents.forEach(field => { field.active = false; field.target.set(0, 0, 0) })
      this.previousSnore = this.time
    }
    this.spawn(x, y, -amount, 'star')
    this.audio.play(region === 'snout' ? 'snout' : region === 'body' ? 'bounce' : 'poke')
    this.feedback({ hp: this.hp, status: this.hp ? 'ready' : 'rest', action: 'poke' })
  }

  pet(x?: number, y?: number, value = 20) {
    if (!this.loaded) return
    this.audio.unlock()
    const before = this.hp
    this.hp = Math.min(100, this.hp + value)
    this.idle = this.time
    this.jolt.speed += before ? .95 : 2.55
    this.temporary('happy', before ? .95 : 1.45)
    this.spawn(x, y, this.hp - before, 'heart')
    this.audio.play(value === 20 || !before ? 'heal' : 'pet')
    this.feedback({ hp: this.hp, status: 'ready', action: 'pet' })
  }

  private temporary(face: Expression, duration: number) {
    this.transient = face
    this.faceUntil = this.time + duration
  }

  resetView() {
    this.cancelAll()
    this.targetYaw = restYaw + Math.round((this.currentYaw - restYaw) / (2 * Math.PI)) * 2 * Math.PI
    this.targetPitch = .075
    this.idle = this.time
  }

  reset() {
    this.effects.clear()
    this.resetView()
    this.dents.splice(0)
    this.tapCount = 0
    this.prevTap = -5
    this.hp = 100
    this.temporary('happy', .5)
    this.feedback({ hp: 100, status: 'ready' })
  }

  setSound(enabled: boolean, volume: number, unlock = false) {
    this.audio.update(enabled, volume)
    if (unlock) this.audio.unlock()
  }

  setLights(key: string, rim: string, shade: string) {
    this.lightColor.set(key)
    this.rimColor.set(rim)
    this.shadeColor.set(shade)
  }

  private tick(dt: number) {
    this.jolt.tick(0, dt, 170, 13)
    this.tilt.tick(0, dt, 145, 13)
    this.twist.tick(0, dt, 130, 12)
    this.faceSpring.tick(0, dt, 167, 14)
    for (const limb of this.limb.values()) limb.spring.tick(0, dt, 115, 10)
    for (let i = this.dents.length - 1; i >= 0; i--) {
      const dent = this.dents[i]
      dent.tick(dt)
      if (!dent.active && dent.value.lengthSq() < .0000005 && dent.speed.lengthSq() < .00007) this.dents.splice(i, 1)
    }
    if (this.dents.length > 11) {
      const extra = this.dents.findIndex(dent => !dent.active)
      if (extra >= 0) this.dents.splice(extra, 1)
    }
  }

  private express(dt: number, idleFor: number) {
    let cheekTouches = 0
    let squeeze = false
    for (const contact of this.contacts.values()) {
      if (contact.region !== 'left' && contact.region !== 'right' && contact.region !== 'snout') continue
      cheekTouches++
      if (contact.squeezing || this.time - contact.start > .29) squeeze = true
    }
    const state: Expression = !this.hp || idleFor > 59 ? 'sleep' :
      cheekTouches >= 2 || squeeze ? 'pinch' :
      this.time < this.faceUntil ? this.transient :
      idleFor > 29 ? 'drowsy' : 'smile'
    if (this.faceName !== state) {
      this.faceName = state
      this.host.dataset.expression = state
    }

    if (this.time >= this.nextBlink) {
      this.blinkTime = this.time
      this.nextBlink = this.time + 2.5 + Math.random() * 3.4
      this.flaps = .23
    }
    const phase = (this.time - this.blinkTime) / .17
    const blink = phase > 0 && phase < 1 ? Math.sin(phase * Math.PI) * .97 : 0
    const base = state === 'sleep' ? .065 : state === 'happy' ? .16 : state === 'drowsy' ? .45 :
      state === 'squint' ? .15 : state === 'pinch' ? .29 : state === 'surprise' ? 1.12 : 1
    this.eyeLeft = smooth(this.eyeLeft, Math.max(.04, base - blink), 37, dt)
    this.eyeRight = smooth(this.eyeRight, state === 'wink' || state === 'spiral' ? .06 : Math.max(.04, base - blink), 37, dt)
    this.spiral = smooth(this.spiral, state === 'spiral' ? 1 : .001, 23, dt)
    this.puffy = smooth(this.puffy, state === 'puff' || state === 'pinch' ? 1 : 0, 16, dt)

    const yawn = idleFor > 35 && idleFor < 37.1 ? Math.sin((idleFor - 35) * Math.PI / 2.1) * .88 : 0
    const opening = state === 'surprise' ? 1 : state === 'pinch' ? .55 : state === 'spiral' ? .65 : state === 'sleep' ? .26 : yawn
    this.mouthOpen = smooth(this.mouthOpen, opening, 21, dt)
    const mouthPose = this.poses.get('openMouth')!
    this.mouthWidth = smooth(this.mouthWidth, state === 'pinch' ? 1.32 : state === 'sleep' ? .52 : 1, 21, dt)
    this.smileArc = smooth(this.smileArc, state === 'happy' ? 1.32 : 1, 21, dt)
    setPose(mouthPose, this.mouthWidth, Math.max(.05, this.mouthOpen), 1)
    this.byName.get('openMouth')!.mesh.visible = this.mouthOpen > .12
    this.byName.get('tongue')!.mesh.visible = this.mouthOpen > .34
    this.byName.get('smile')!.mesh.visible = this.mouthOpen < .42
    setPose(this.poses.get('smile')!, 1, this.smileArc, 1)

    for (const side of [-1, 1]) {
      const eyeKey = 'eye' + side
      const scale = side === -1 ? this.eyeLeft : this.eyeRight
      const stateLook = scale < .3 ? 0 : 1
      const drag = state === 'pinch' ? cheekTouches > 1 ? .012 : -.015 : 0
      setPose(this.poses.get(eyeKey)!, state === 'surprise' ? 1.045 : 1, scale, 1,
        (this.gaze.x * .019 + side * drag) * stateLook, -this.gaze.y * .014 * stateLook)
      this.byName.get('shine' + side)!.mesh.visible = scale > .38 && (side === -1 || this.spiral < .23)
      this.byName.get(eyeKey)!.mesh.visible = side === -1 || this.spiral < .36
      const name = 'spiral' + side
      this.byName.get(name)!.mesh.visible = side === 1 && this.spiral > .18
      setPose(this.poses.get(name)!, this.spiral, this.spiral, 1)
    }
    if (state === 'sleep' && this.time - this.previousSnore > 5.7 && this.contacts.size === 0) {
      this.previousSnore = this.time
      this.audio.play('sleep')
      this.spawn(this.host.getBoundingClientRect().left + this.width * .62, undefined, 0, 'sleep')
    }
  }

  private animate = (ms: number) => {
    this.frame = requestAnimationFrame(this.animate)
    const elapsed = this.previous ? (ms - this.previous) / 1000 : 0
    this.previous = ms
    if (!this.loaded || document.hidden) return
    const dt = Math.min(.083, elapsed)
    this.time += dt
    this.accumulator += dt
    while (this.accumulator >= fixedStep) {
      this.tick(fixedStep)
      this.accumulator -= fixedStep
    }

    if (elapsed > 0 && elapsed < .09) this.frameAverage = smooth(this.frameAverage, elapsed * 1000, 2, dt)
    if (this.time > this.nextBudget) {
      this.nextBudget = this.time + 3
      const desired = this.frameAverage > 23 ? Math.max(.83, this.pixelRatio - .16) :
        this.frameAverage < 17.5 ? Math.min(devicePixelRatio, 1.65, this.pixelRatio + .1) : this.pixelRatio
      if (Math.abs(desired - this.pixelRatio) > .03) {
        this.pixelRatio = desired
        this.resize()
      }
    }

    const idleFor = this.time - this.idle
    this.express(dt, idleFor)
    const breath = Math.sin(this.time * (this.faceName === 'sleep' ? 1.8 : 2.75)) * (this.reduced ? .002 : .011)
    this.currentYaw = smooth(this.currentYaw, this.targetYaw, 18, dt)
    this.currentPitch = smooth(this.currentPitch, this.targetPitch, 18, dt)
    this.root.rotation.set(this.currentPitch, this.currentYaw, 0, 'YXZ')
    const jump = clamp(this.jolt.value, -.033, .23)
    this.toy.position.y = jump
    this.toy.rotation.set(this.twist.value * .18, this.twist.value * .33, clamp(this.tilt.value * .72, -.23, .23))
    this.body.scale.set(1 + breath - jump * .11, 1 + breath + jump * .19, 1 + breath)
    this.face.position.y = breath * 1.05 + this.faceSpring.value * .23
    this.face.scale.set(1 - this.faceSpring.value * .11, 1 + this.faceSpring.value * .13, 1)
    this.shadow.scale.setScalar(1 + jump * .75)
    this.shadow.material.uniforms.opacity.value = 1 - jump * 1.7
    this.flaps = smooth(this.flaps, 0, 4.7, dt)
    for (const [name, limb] of this.limb) {
      const motion = limb.spring.value
      const hinge = limb.assembly.parent!
      hinge.rotation.z = limb.side * (motion * (name.startsWith('ear') ? .95 : .35) + this.flaps * Math.sin(this.time * 16) * .08)
      hinge.rotation.x = name.startsWith('arm') ? -motion * .77 : motion * .46
      if (limb.tail) hinge.rotation.y = Math.sin(this.time * 4) * (this.reduced ? .035 : .14) + motion
    }

    this.activeFace.length = this.activeBody.length = 0
    for (const dent of this.dents) (dent.zone === 'face' ? this.activeFace : this.activeBody).push(dent)
    for (const item of this.soft) {
      if (!item.mesh.visible) continue
      const name = item.mesh.name
      item.update(item.zone === 'face' ? this.activeFace : this.activeBody, this.poses.get(name),
        /^(head|blush)/.test(name) ? this.puffy : 0)
    }

    this.key.color.lerp(this.lightColor, 1 - Math.exp(-5 * dt))
    this.rim.color.lerp(this.rimColor, 1 - Math.exp(-5 * dt))
    this.shadow.material.uniforms.tint.value.lerp(this.shadeColor, 1 - Math.exp(-5 * dt))
    this.renderer.render(this.scene, this.camera)
  }

  dispose() {
    this.isDisposed = true
    this.cancelAll()
    this.listeners.abort()
    this.resizeObserver.disconnect()
    cancelAnimationFrame(this.frame)
    this.effects.dispose()
    this.audio.dispose()
    this.scene.traverse(object => {
      if (object instanceof T.Mesh) {
        object.geometry.dispose()
        for (const material of Array.isArray(object.material) ? object.material : [object.material]) material.dispose()
      }
    })
    this.renderer.dispose()
    this.renderer.domElement.remove()
    delete this.host.dataset.ready
  }
}
