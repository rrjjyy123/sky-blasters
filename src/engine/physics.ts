import * as THREE from 'three';
import type { AABB } from '../types';

export interface PlayerMoveResult {
  grounded: boolean;
  hitCeiling: boolean;
}

/**
 * Rock-solid AABB capsule-like player movement with smooth wall sliding,
 * ramp-side blocking (prevents walking inside tall ramp sides),
 * auto step-up, and continuous ramp elevation!
 */
export function moveWithColliders(
  pos: THREE.Vector3,
  vel: THREE.Vector3,
  dt: number,
  radius: number,
  height: number,
  colliders: AABB[]
): PlayerMoveResult {
  const stepMax = 0.68;
  let grounded = false;
  let hitCeiling = false;

  // 1. Horizontal X
  pos.x += vel.x * dt;
  for (const box of colliders) {
    if (!overlapsHorizontal(pos, radius, box)) continue;
    const effectiveTop = box.isRamp ? sampleRampHeight(pos.x, pos.z, box) : box.maxY;
    if (pos.y + stepMax < effectiveTop && pos.y + height > box.minY) {
      if (vel.x > 0) pos.x = box.minX - radius - 0.001;
      else if (vel.x < 0) pos.x = box.maxX + radius + 0.001;
      vel.x = 0;
    }
  }

  // 2. Horizontal Z
  pos.z += vel.z * dt;
  for (const box of colliders) {
    if (!overlapsHorizontal(pos, radius, box)) continue;
    const effectiveTop = box.isRamp ? sampleRampHeight(pos.x, pos.z, box) : box.maxY;
    if (pos.y + stepMax < effectiveTop && pos.y + height > box.minY) {
      if (vel.z > 0) pos.z = box.minZ - radius - 0.001;
      else if (vel.z < 0) pos.z = box.maxZ + radius + 0.001;
      vel.z = 0;
    }
  }

  // 3. Vertical Y + Ramps + Auto step-up
  const prevY = pos.y;
  pos.y += vel.y * dt;

  // Floor at Y = 0
  let floorY = 0;

  for (const box of colliders) {
    if (!overlapsHorizontal(pos, radius * 0.92, box)) continue;

    if (box.isRamp && box.rampDir) {
      const rampY = sampleRampHeight(pos.x, pos.z, box);
      if (prevY + 0.9 >= rampY - 0.45 && rampY > floorY) {
        floorY = rampY;
      }
      continue;
    }

    // Standing on top or stepping up onto box
    if (prevY + stepMax >= box.maxY && pos.y <= box.maxY + 0.06) {
      if (box.maxY > floorY) {
        floorY = box.maxY;
      }
    } else if (prevY + height <= box.minY + 0.1 && pos.y + height > box.minY) {
      // Hitting underside
      pos.y = box.minY - height - 0.001;
      vel.y = Math.min(0, vel.y);
      hitCeiling = true;
    }
  }

  // Always clamp above floorY to prevent clipping into ramps while ascending
  if (pos.y < floorY) {
    pos.y = floorY;
    if (vel.y <= 0.1) {
      vel.y = 0;
      grounded = true;
    }
  } else if (pos.y <= floorY + 0.03 && vel.y <= 0.1) {
    pos.y = floorY;
    vel.y = 0;
    grounded = true;
  }

  return { grounded, hitCeiling };
}

function overlapsHorizontal(pos: THREE.Vector3, radius: number, box: AABB): boolean {
  return (
    pos.x + radius > box.minX &&
    pos.x - radius < box.maxX &&
    pos.z + radius > box.minZ &&
    pos.z - radius < box.maxZ
  );
}

export function sampleRampHeight(x: number, z: number, box: AABB): number {
  let t = 0;
  if (box.rampDir === '+z') {
    t = (z - box.minZ) / Math.max(0.001, box.maxZ - box.minZ);
  } else if (box.rampDir === '-z') {
    t = (box.maxZ - z) / Math.max(0.001, box.maxZ - box.minZ);
  } else if (box.rampDir === '+x') {
    t = (x - box.minX) / Math.max(0.001, box.maxX - box.minX);
  } else if (box.rampDir === '-x') {
    t = (box.maxX - x) / Math.max(0.001, box.maxX - box.minX);
  }
  t = Math.max(0, Math.min(1, t));
  return box.minY + (box.maxY - box.minY) * t;
}

/**
 * Ray-vs-AABB & Sloped-Ramp intersection for accurate hitscan occlusion & orb reflection!
 */
export function raycastColliders(
  origin: THREE.Vector3,
  dir: THREE.Vector3,
  maxDist: number,
  colliders: AABB[]
): { dist: number; point: THREE.Vector3; normal: THREE.Vector3 } | null {
  let closest = maxDist;
  let hitNormal = new THREE.Vector3(0, 1, 0);
  let hit = false;

  // Ground plane Y=0
  if (dir.y < -0.0001) {
    const tGround = -origin.y / dir.y;
    if (tGround > 0.01 && tGround < closest) {
      closest = tGround;
      hitNormal.set(0, 1, 0);
      hit = true;
    }
  }

  for (const b of colliders) {
    const res = b.isRamp ? intersectRayRamp(origin, dir, b) : intersectRayAABB(origin, dir, b);
    if (res && res.t > 0.01 && res.t < closest) {
      closest = res.t;
      hitNormal.copy(res.normal);
      hit = true;
    }
  }

  if (!hit) return null;
  return {
    dist: closest,
    point: origin.clone().addScaledVector(dir, closest),
    normal: hitNormal
  };
}

function intersectRayRamp(
  origin: THREE.Vector3,
  dir: THREE.Vector3,
  box: AABB
): { t: number; normal: THREE.Vector3 } | null {
  const slab = intersectRayAABBInterval(origin, dir, box);
  if (!slab) return null;
  const { tmin, tmax, normal } = slab;
  const tStart = Math.max(0.01, tmin);
  if (tStart > tmax) return null;

  // Check if entry point is already below the ramp's sloped top surface
  const pEnter = origin.clone().addScaledVector(dir, tStart);
  const hEnter = sampleRampHeight(pEnter.x, pEnter.z, box);
  if (pEnter.y <= hEnter + 0.02) {
    return { t: tStart, normal };
  }

  // Otherwise solve ray intersection with the sloped top plane: y = minY + slope * (coord - start)
  const h = box.maxY - box.minY;
  let slopeX = 0;
  let slopeZ = 0;
  let c0 = box.minY;
  if (box.rampDir === '+z') {
    slopeZ = h / Math.max(0.001, box.maxZ - box.minZ);
    c0 = box.minY - slopeZ * box.minZ;
  } else if (box.rampDir === '-z') {
    slopeZ = -h / Math.max(0.001, box.maxZ - box.minZ);
    c0 = box.minY - slopeZ * box.maxZ;
  } else if (box.rampDir === '+x') {
    slopeX = h / Math.max(0.001, box.maxX - box.minX);
    c0 = box.minY - slopeX * box.minX;
  } else if (box.rampDir === '-x') {
    slopeX = -h / Math.max(0.001, box.maxX - box.minX);
    c0 = box.minY - slopeX * box.maxX;
  }

  const denom = dir.y - slopeX * dir.x - slopeZ * dir.z;
  if (Math.abs(denom) < 1e-6) return null;
  const tPlane = (c0 + slopeX * origin.x + slopeZ * origin.z - origin.y) / denom;
  if (tPlane >= tStart && tPlane <= tmax) {
    const n = new THREE.Vector3(-slopeX, 1, -slopeZ).normalize();
    return { t: tPlane, normal: n };
  }
  return null;
}

function intersectRayAABB(
  origin: THREE.Vector3,
  dir: THREE.Vector3,
  box: AABB
): { t: number; normal: THREE.Vector3 } | null {
  const res = intersectRayAABBInterval(origin, dir, box);
  if (!res || res.tmin < 0) return null;
  return { t: res.tmin, normal: res.normal };
}

function intersectRayAABBInterval(
  origin: THREE.Vector3,
  dir: THREE.Vector3,
  box: AABB
): { tmin: number; tmax: number; normal: THREE.Vector3 } | null {
  let tmin = -Infinity;
  let tmax = Infinity;
  let nx = 0;
  let ny = 0;
  let nz = 0;

  if (Math.abs(dir.x) < 1e-6) {
    if (origin.x < box.minX || origin.x > box.maxX) return null;
  } else {
    const inv = 1 / dir.x;
    let t1 = (box.minX - origin.x) * inv;
    let t2 = (box.maxX - origin.x) * inv;
    let sign = -1;
    if (t1 > t2) {
      [t1, t2] = [t2, t1];
      sign = 1;
    }
    if (t1 > tmin) {
      tmin = t1;
      nx = sign;
      ny = 0;
      nz = 0;
    }
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }

  if (Math.abs(dir.y) < 1e-6) {
    if (origin.y < box.minY || origin.y > box.maxY) return null;
  } else {
    const inv = 1 / dir.y;
    let t1 = (box.minY - origin.y) * inv;
    let t2 = (box.maxY - origin.y) * inv;
    let sign = -1;
    if (t1 > t2) {
      [t1, t2] = [t2, t1];
      sign = 1;
    }
    if (t1 > tmin) {
      tmin = t1;
      nx = 0;
      ny = sign;
      nz = 0;
    }
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }

  if (Math.abs(dir.z) < 1e-6) {
    if (origin.z < box.minZ || origin.z > box.maxZ) return null;
  } else {
    const inv = 1 / dir.z;
    let t1 = (box.minZ - origin.z) * inv;
    let t2 = (box.maxZ - origin.z) * inv;
    let sign = -1;
    if (t1 > t2) {
      [t1, t2] = [t2, t1];
      sign = 1;
    }
    if (t1 > tmin) {
      tmin = t1;
      nx = 0;
      ny = 0;
      nz = sign;
    }
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }

  if (tmax < 0) return null;
  return { tmin, tmax, normal: new THREE.Vector3(nx, ny, nz) };
}
