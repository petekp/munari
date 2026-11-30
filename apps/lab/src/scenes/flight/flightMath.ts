// Flight vector, quaternion, and camera-plane math for `@petepetrash/munari/gpu`.
//
// The law: Euler extraction (`quatToEulerZyx`) matches `mat4FromPositionEulerScale`
// (`Rz * Ry * Rx` in `@petepetrash/munari/gpu/math`) so rigid-body orientation round-trips
// identically between `Quat` physics and `SurfacePose.{rx, ry, rz}`.
//
// Ownership: `apps/lab/src/scenes/flight`.

export class Vec2 {
  x: number
  y: number

  constructor(x = 0, y = 0) {
    this.x = x
    this.y = y
  }

  set(x: number, y: number): this {
    this.x = x
    this.y = y
    return this
  }

  copy(v: { readonly x: number; readonly y: number }): this {
    this.x = v.x
    this.y = v.y
    return this
  }

  clone(): Vec2 {
    return new Vec2(this.x, this.y)
  }
}

export class Vec3 {
  x: number
  y: number
  z: number

  constructor(x = 0, y = 0, z = 0) {
    this.x = x
    this.y = y
    this.z = z
  }

  set(x: number, y: number, z: number): this {
    this.x = x
    this.y = y
    this.z = z
    return this
  }

  copy(v: { readonly x: number; readonly y: number; readonly z: number }): this {
    this.x = v.x
    this.y = v.y
    this.z = v.z
    return this
  }

  clone(): Vec3 {
    return new Vec3(this.x, this.y, this.z)
  }

  add(v: { readonly x: number; readonly y: number; readonly z: number }): this {
    this.x += v.x
    this.y += v.y
    this.z += v.z
    return this
  }

  sub(v: { readonly x: number; readonly y: number; readonly z: number }): this {
    this.x -= v.x
    this.y -= v.y
    this.z -= v.z
    return this
  }

  subVectors(
    a: { readonly x: number; readonly y: number; readonly z: number },
    b: { readonly x: number; readonly y: number; readonly z: number },
  ): this {
    this.x = a.x - b.x
    this.y = a.y - b.y
    this.z = a.z - b.z
    return this
  }

  addScaledVector(v: { readonly x: number; readonly y: number; readonly z: number }, s: number): this {
    this.x += v.x * s
    this.y += v.y * s
    this.z += v.z * s
    return this
  }

  multiply(v: { readonly x: number; readonly y: number; readonly z: number }): this {
    this.x *= v.x
    this.y *= v.y
    this.z *= v.z
    return this
  }

  multiplyScalar(s: number): this {
    this.x *= s
    this.y *= s
    this.z *= s
    return this
  }

  divideScalar(s: number): this {
    return this.multiplyScalar(1 / s)
  }

  lengthSq(): number {
    return this.x * this.x + this.y * this.y + this.z * this.z
  }

  length(): number {
    return Math.hypot(this.x, this.y, this.z)
  }

  distanceTo(v: { readonly x: number; readonly y: number; readonly z: number }): number {
    return Math.hypot(this.x - v.x, this.y - v.y, this.z - v.z)
  }

  dot(v: { readonly x: number; readonly y: number; readonly z: number }): number {
    return this.x * v.x + this.y * v.y + this.z * v.z
  }

  crossVectors(
    a: { readonly x: number; readonly y: number; readonly z: number },
    b: { readonly x: number; readonly y: number; readonly z: number },
  ): this {
    const ax = a.x
    const ay = a.y
    const az = a.z
    const bx = b.x
    const by = b.y
    const bz = b.z
    this.x = ay * bz - az * by
    this.y = az * bx - ax * bz
    this.z = ax * by - ay * bx
    return this
  }

  cross(v: { readonly x: number; readonly y: number; readonly z: number }): this {
    return this.crossVectors(this, v)
  }

  normalize(): this {
    const len = this.length()
    return len > 0 ? this.divideScalar(len) : this.set(0, 0, 0)
  }

  lerp(v: { readonly x: number; readonly y: number; readonly z: number }, alpha: number): this {
    this.x += (v.x - this.x) * alpha
    this.y += (v.y - this.y) * alpha
    this.z += (v.z - this.z) * alpha
    return this
  }

  applyQuaternion(q: Quat): this {
    const x = this.x
    const y = this.y
    const z = this.z
    const qx = q.x
    const qy = q.y
    const qz = q.z
    const qw = q.w
    const ix = qw * x + qy * z - qz * y
    const iy = qw * y + qz * x - qx * z
    const iz = qw * z + qx * y - qy * x
    const iw = -qx * x - qy * y - qz * z
    this.x = ix * qw + iw * -qx + iy * -qz - iz * -qy
    this.y = iy * qw + iw * -qy + iz * -qx - ix * -qz
    this.z = iz * qw + iw * -qz + ix * -qy - iy * -qx
    return this
  }
}

export class Quat {
  x: number
  y: number
  z: number
  w: number

  constructor(x = 0, y = 0, z = 0, w = 1) {
    this.x = x
    this.y = y
    this.z = z
    this.w = w
  }

  set(x: number, y: number, z: number, w: number): this {
    this.x = x
    this.y = y
    this.z = z
    this.w = w
    return this
  }

  copy(q: Quat): this {
    this.x = q.x
    this.y = q.y
    this.z = q.z
    this.w = q.w
    return this
  }

  clone(): Quat {
    return new Quat(this.x, this.y, this.z, this.w)
  }

  invert(): this {
    return this.conjugate()
  }

  conjugate(): this {
    this.x = -this.x
    this.y = -this.y
    this.z = -this.z
    return this
  }

  normalize(): this {
    const l = Math.hypot(this.x, this.y, this.z, this.w)
    if (l === 0) return this.set(0, 0, 0, 1)
    const inv = 1 / l
    this.x *= inv
    this.y *= inv
    this.z *= inv
    this.w *= inv
    return this
  }

  multiplyQuaternions(a: Quat, b: Quat): this {
    const qax = a.x
    const qay = a.y
    const qaz = a.z
    const qaw = a.w
    const qbx = b.x
    const qby = b.y
    const qbz = b.z
    const qbw = b.w
    this.x = qax * qbw + qaw * qbx + qay * qbz - qaz * qby
    this.y = qay * qbw + qaw * qby + qaz * qbx - qax * qbz
    this.z = qaz * qbw + qaw * qbz + qax * qby - qay * qbx
    this.w = qaw * qbw - qax * qbx - qay * qby - qaz * qbz
    return this
  }

  multiply(q: Quat): this {
    return this.multiplyQuaternions(this, q)
  }

  premultiply(q: Quat): this {
    return this.multiplyQuaternions(q, this)
  }

  setFromAxisAngle(axis: { readonly x: number; readonly y: number; readonly z: number }, angle: number): this {
    const halfAngle = angle * 0.5
    const s = Math.sin(halfAngle)
    this.x = axis.x * s
    this.y = axis.y * s
    this.z = axis.z * s
    this.w = Math.cos(halfAngle)
    return this
  }

  slerp(qb: Quat, t: number): this {
    if (t === 0) return this
    if (t === 1) return this.copy(qb)
    const x = this.x
    const y = this.y
    const z = this.z
    const w = this.w
    let cosHalfTheta = w * qb.w + x * qb.x + y * qb.y + z * qb.z
    let qbx = qb.x
    let qby = qb.y
    let qbz = qb.z
    let qbw = qb.w
    if (cosHalfTheta < 0) {
      qbx = -qbx
      qby = -qby
      qbz = -qbz
      qbw = -qbw
      cosHalfTheta = -cosHalfTheta
    }
    if (cosHalfTheta >= 1.0) return this
    const sqrSinHalfTheta = 1.0 - cosHalfTheta * cosHalfTheta
    if (sqrSinHalfTheta <= 1e-12) {
      const s = 1 - t
      return this.set(s * x + t * qbx, s * y + t * qby, s * z + t * qbz, s * w + t * qbw).normalize()
    }
    const sinHalfTheta = Math.sqrt(sqrSinHalfTheta)
    const halfTheta = Math.atan2(sinHalfTheta, cosHalfTheta)
    const ratioA = Math.sin((1 - t) * halfTheta) / sinHalfTheta
    const ratioB = Math.sin(t * halfTheta) / sinHalfTheta
    return this.set(
      x * ratioA + qbx * ratioB,
      y * ratioA + qby * ratioB,
      z * ratioA + qbz * ratioB,
      w * ratioA + qbw * ratioB,
    )
  }

  angleTo(q: Quat): number {
    const dot = this.x * q.x + this.y * q.y + this.z * q.z + this.w * q.w
    return 2 * Math.acos(Math.min(1, Math.max(-1, Math.abs(dot))))
  }
}

const MOTION_QUERY = '(prefers-reduced-motion: reduce)'
export const reducedMotion = () => window.matchMedia(MOTION_QUERY).matches
export const reducedMotionOnServer = () => true
export function subscribeMotion(listener: () => void) {
  const media = window.matchMedia(MOTION_QUERY)
  media.addEventListener('change', listener)
  return () => media.removeEventListener('change', listener)
}

/** Decomposes a unit quaternion into Euler `(rx, ry, rz)` for `Rz * Ry * Rx` (`SurfacePose`). */
export function quatToEulerZyx(q: Quat): readonly [number, number, number] {
  const { x, y, z, w } = q
  const m20 = 2 * (x * z - w * y)
  const m21 = 2 * (y * z + w * x)
  const m22 = 1 - 2 * (x * x + y * y)
  const m10 = 2 * (x * y + w * z)
  const m00 = 1 - 2 * (y * y + z * z)
  const ry = Math.asin(Math.max(-1, Math.min(1, -m20)))
  if (Math.abs(m20) < 0.999999) {
    return [Math.atan2(m21, m22), ry, Math.atan2(m10, m00)]
  }
  return [0, ry, Math.atan2(-2 * (x * y - w * z), 1 - 2 * (x * x + z * z))]
}

export function cameraDistance(viewportHeight: number, fovDeg: number): number {
  return viewportHeight / 2 / Math.tan((fovDeg * Math.PI) / 360)
}

export function planeScale(camZ: number, z: number): number {
  return camZ / (camZ - z)
}

export function texelDemand(dpr: number, camZ: number, z: number): number {
  return dpr * planeScale(camZ, z)
}

export function screenToPlane(
  clientX: number,
  clientY: number,
  viewportWidth: number,
  viewportHeight: number,
  camZ: number,
  z: number,
  out: Vec3,
): Vec3 {
  const k = 1 / planeScale(camZ, z)
  return out.set((clientX - viewportWidth / 2) * k, (viewportHeight / 2 - clientY) * k, z)
}

export function carryToPlane(p: Vec3, camZ: number, z: number): Vec3 {
  const k = planeScale(camZ, p.z) / planeScale(camZ, z)
  p.x *= k
  p.y *= k
  p.z = z
  return p
}
