import * as T from 'three'

export const clamp = T.MathUtils.clamp
export const smooth = T.MathUtils.damp

export class Spring {
  value = 0
  speed = 0

  tick(target: number, dt: number, stiffness = 180, damping = 15) {
    this.speed += ((target - this.value) * stiffness - this.speed * damping) * dt
    this.value += this.speed * dt
  }
}

export type Zone = 'face' | 'body'
export class Dent {
  readonly value = new T.Vector3()
  readonly speed = new T.Vector3()
  readonly target = new T.Vector3()
  active = true

  constructor(
    readonly center: T.Vector3,
    readonly radius: number,
    readonly zone: Zone,
  ) {}

  tick(dt: number) {
    this.speed.addScaledVector(this.target, 190 * dt)
    this.speed.addScaledVector(this.value, -190 * dt)
    this.speed.multiplyScalar(1 - 13 * dt)
    this.value.addScaledVector(this.speed, dt)
  }
}

export type Pose = { pivot: T.Vector3; scale: T.Vector3; shift: T.Vector3 }
const unity = new T.Vector3(1, 1, 1)
const origin = new T.Vector3()

export class SoftMesh {
  readonly base: Float32Array
  private readonly normal: Float32Array
  private readonly position: T.BufferAttribute
  private readonly normals: T.BufferAttribute
  private hadFields = false
  private lastPuff = 0
  private readonly lastScale = new T.Vector3(1, 1, 1)
  private readonly lastShift = new T.Vector3()
  private readonly lastPivot = new T.Vector3()

  constructor(readonly mesh: T.Mesh, readonly zone: Zone) {
    const geometry = mesh.geometry
    this.position = new T.BufferAttribute(new Float32Array(geometry.attributes.position.array), 3)
    this.normals = new T.BufferAttribute(new Float32Array(geometry.attributes.normal.array), 3)
    this.base = new Float32Array(this.position.array)
    this.normal = new Float32Array(this.normals.array)
    this.position.setUsage(T.DynamicDrawUsage)
    this.normals.setUsage(T.DynamicDrawUsage)
    geometry.setAttribute('position', this.position)
    geometry.setAttribute('normal', this.normals)
    geometry.computeBoundingBox()
    geometry.boundingBox!.expandByScalar(.55)
    geometry.computeBoundingSphere()
    geometry.boundingSphere!.radius += .55
  }

  update(fields: Dent[], pose?: Pose, puff = 0) {
    const p = this.position.array
    const n = this.normals.array
    const s = pose?.scale ?? unity
    const c = pose?.pivot ?? origin
    const t = pose?.shift ?? origin
    if (!fields.length && !this.hadFields && Math.abs(puff - this.lastPuff) < .001 &&
        s.distanceToSquared(this.lastScale) < 1e-8 && t.distanceToSquared(this.lastShift) < 1e-8 &&
        c.distanceToSquared(this.lastPivot) < 1e-8) return
    this.hadFields = fields.length > 0
    this.lastPuff = puff
    this.lastScale.copy(s)
    this.lastShift.copy(t)
    this.lastPivot.copy(c)

    for (let i = 0; i < p.length; i += 3) {
      const x = c.x + (this.base[i] - c.x) * s.x + t.x
      const y = c.y + (this.base[i + 1] - c.y) * s.y + t.y
      const z = c.z + (this.base[i + 2] - c.z) * s.z + t.z
      const nx = this.normal[i] / Math.max(.04, s.x)
      const ny = this.normal[i + 1] / Math.max(.04, s.y)
      const nz = this.normal[i + 2] / Math.max(.04, s.z)
      let px = x, py = y, pz = z, rx = nx, ry = ny, rz = nz

      if (puff > .001 && z > .36 && Math.abs(x) > .15 && y > 1.07 && y < 1.57) {
        const front = Math.max(0, 1 - ((Math.abs(x) - .57) ** 2 + (y - 1.31) ** 2) / .052)
        px += Math.sign(x) * puff * front * front * .057
        pz += puff * front * front * .077
      }

      for (const field of fields) {
        const dx = x - field.center.x
        const dy = y - field.center.y
        const dz = z - field.center.z
        const radius2 = field.radius * field.radius
        const weight = 1 - (dx * dx + dy * dy + dz * dz) / radius2
        if (weight <= 0) continue

        const { x: fx, y: fy, z: fz } = field.value
        const w = weight * weight * weight
        px += fx * w
        py += fy * w
        pz += fz * w
        // Inverse-transpose of a rank-one displacement Jacobian.
        const gradient = -6 * weight * weight / radius2
        const correction = gradient * (fx * rx + fy * ry + fz * rz) /
          Math.max(.32, 1 + gradient * (dx * fx + dy * fy + dz * fz))
        rx -= dx * correction
        ry -= dy * correction
        rz -= dz * correction
      }

      const length = Math.hypot(rx, ry, rz) || 1
      p[i] = px
      p[i + 1] = py
      p[i + 2] = pz
      n[i] = rx / length
      n[i + 1] = ry / length
      n[i + 2] = rz / length
    }
    this.position.needsUpdate = true
    this.normals.needsUpdate = true
  }
}
