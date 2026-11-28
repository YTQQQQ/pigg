import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { Dent, SoftMesh } from '../src/soft.ts'

const vector = (x, y, z) => new THREE.Vector3(x, y, z)
const step = 1 / 120

test('shipping GLB keeps the original named parts and front-facing geometry', async () => {
  const bytes = await readFile(new URL('../public/models/piggy.glb', import.meta.url))
  const model = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
    .parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '')
  const names = []
  let triangles = 0
  model.scene.updateMatrixWorld(true)
  model.scene.traverse(part => {
    if (!part.isMesh) return
    names.push(part.name)
    triangles += part.geometry.index.count / 3
  })
  assert.equal(names.length, 23)
  for (const part of ['head', 'eye1', 'eye-1', 'snout', 'smile', 'ear1', 'ear-1', 'tail']) {
    assert.ok(names.includes(part), part)
  }
  assert.equal(triangles, 23750)
  const head = new THREE.Box3().setFromObject(model.scene.getObjectByName('head'), true)
  const snout = new THREE.Box3().setFromObject(model.scene.getObjectByName('snout'), true)
  assert.ok(head.min.y > .7 && head.max.y > 2.2)
  assert.ok(snout.max.z > head.max.z)
})

test('two live touches deform separate cheek vertices and release with damped rebound', () => {
  const left = new Dent(vector(-.54, 1.31, .58), .63, 'face')
  const right = new Dent(vector(.54, 1.31, .58), .63, 'face')
  left.target.set(-.22, .08, -.07)
  right.target.set(.16, -.1, -.04)
  const samples = [
    ...left.center.toArray(), ...right.center.toArray(), 0, 2.1, .3, 0, 1.31, -.71,
  ]
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(samples, 3))
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, -1], 3))
  const deformer = new SoftMesh(new THREE.Mesh(geometry), 'face')
  for (let frame = 0; frame < 90; frame++) {
    left.tick(step)
    right.tick(step)
  }
  deformer.update([left, right])
  const p = geometry.getAttribute('position')
  assert.ok(p.getX(0) < -.73 && p.getY(0) > 1.36)
  assert.ok(p.getX(1) > .68 && p.getY(1) < 1.24)
  assert.ok(Math.abs(p.getY(2) - samples[7]) < 1e-6)
  assert.ok(Math.abs(p.getZ(3) - samples[11]) < 1e-6)
  left.target.set(0, 0, 0)
  let overshot = false
  for (let frame = 0; frame < 150; frame++) {
    left.tick(step)
    right.tick(step)
    overshot ||= left.value.x > .001
  }
  deformer.update([left, right])
  assert.ok(overshot)
  assert.ok(left.value.length() < .001)
  assert.ok(Math.abs(p.getX(0) - samples[0]) < .001)
  assert.ok(p.getX(1) > .68)
  assert.ok(geometry.getAttribute('normal').array.every(Number.isFinite))
})
