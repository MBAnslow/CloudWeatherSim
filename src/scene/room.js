import * as THREE from "three";

// Builds the room: floor, white walls, sky-blue ceiling, and four reclined
// figures on bean bags (one per person). There is no ambient/sky light rig -
// the only light comes from the cloud lamps and the sun/moon (see weather.js),
// so the walls are white to reflect it. Returns references the rest of the app
// needs, plus the station positions used to place the cloud's per-person bulbs.

// Sized so the (big, thick, tall) overhead cloud sits fully inside the room with
// clearance. The cloud's baked volume now reaches ~x:11, y:10.5, z:7.5, so ±12
// walls and a 12-high ceiling keep it comfortably inside on every side.
const ROOM_SIZE = 24;
const ROOM_HEIGHT = 12;

// Four bean bags arranged in a ring around the centre, facing inward so the
// people face each other (and look up at the single shared cloud overhead).
const SEAT_RADIUS = 2.9;
export const STATIONS = [0, 1, 2, 3].map((i) => {
  const a = Math.PI * 0.25 + (i * Math.PI) / 2; // 45, 135, 225, 315 degrees
  return { x: Math.cos(a) * SEAT_RADIUS, z: Math.sin(a) * SEAT_RADIUS, angle: a };
});

export function buildRoom(scene) {
  // ---- Floor ----
  // Light, near-white surfaces so the only light in the room - the cloud lamps
  // and the sun/moon - bounces and reads cleanly (there is no ambient fill).
  const floorMat = new THREE.MeshStandardMaterial({
    color: 0xc4c9d2,
    roughness: 0.95,
    metalness: 0.0,
  });
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(ROOM_SIZE, ROOM_SIZE),
    floorMat
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  // ---- Walls (inward-facing soft box) ----
  // White, so they reflect whatever the lamps and sun/moon emit.
  const wallMat = new THREE.MeshStandardMaterial({
    color: 0xf4f6fa,
    roughness: 1.0,
    metalness: 0.0,
    side: THREE.BackSide,
  });
  const walls = new THREE.Mesh(
    new THREE.BoxGeometry(ROOM_SIZE, ROOM_HEIGHT, ROOM_SIZE),
    wallMat
  );
  walls.position.y = ROOM_HEIGHT / 2 - 0.01;
  walls.receiveShadow = true;
  scene.add(walls);

  // ---- Ceiling plane ----
  // The ceiling matches the walls (plain white, lit only by the room's lights) -
  // no sky tint. FrontSide (the plane's normal points down) makes it visible
  // from below - the reclining people's view - but see-through from above, so you
  // can still look down into the room from outside.
  const ceilingMat = new THREE.MeshStandardMaterial({
    color: 0xf4f6fa,
    roughness: 1.0,
    metalness: 0.0,
    side: THREE.FrontSide,
  });
  const ceiling = new THREE.Mesh(
    new THREE.PlaneGeometry(ROOM_SIZE, ROOM_SIZE),
    ceilingMat
  );
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.y = ROOM_HEIGHT - 0.02;
  scene.add(ceiling);

  // ---- Reclined figures on bean bags (one per station) ----
  const figures = STATIONS.map((s, i) => buildBeanBagFigure(scene, s, i));

  return { floor, walls, ceiling, ceilingMat, figures, ROOM_SIZE, ROOM_HEIGHT };
}

const deg = (d) => (d * Math.PI) / 180;

// Tints matching the four people, so each bean bag reads as "theirs".
const SEAT_COLORS = [0x7fd4ff, 0xffb27f, 0xb59bff, 0x8fffc4];

// Connect two joints (local-space Vector3s) with a capsule whose rounded ends
// overlap the joints, so limb segments read as one continuous body.
function limb(group, mat, a, b, radius) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const mesh = new THREE.Mesh(new THREE.CapsuleGeometry(radius, len, 6, 12), mat);
  mesh.position.copy(a).add(b).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    dir.normalize()
  );
  mesh.castShadow = true;
  group.add(mesh);
  return mesh;
}

function ball(group, mat, p, radius, sy = 1) {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 16, 14), mat);
  mesh.position.copy(p);
  mesh.scale.set(1, sy, 1);
  mesh.castShadow = true;
  group.add(mesh);
  return mesh;
}

// A person reclined on a bean-bag cushion: hips on the seat, back leaning into a
// raised bolster, knees up, feet toward the centre, looking up at the cloud.
// Built in local space facing +Z (toward the centre) and rotated into place.
function buildBeanBagFigure(scene, station, i) {
  const group = new THREE.Group();
  group.position.set(station.x, 0, station.z);
  // Rotate local +Z to point at the room centre so the person faces inward.
  group.rotation.y = Math.atan2(-station.x, -station.z);

  // ---- Bean bag: a low, wide cushion plus a raised back bolster ----
  const bagMat = new THREE.MeshStandardMaterial({
    color: SEAT_COLORS[i % SEAT_COLORS.length],
    roughness: 0.95,
    metalness: 0.0,
  });
  const seat = new THREE.Mesh(new THREE.SphereGeometry(0.62, 20, 16), bagMat);
  seat.scale.set(1.35, 0.42, 1.3);
  seat.position.set(0, 0.2, 0.0);
  seat.receiveShadow = true;
  group.add(seat);

  const bolster = new THREE.Mesh(new THREE.SphereGeometry(0.36, 20, 16), bagMat);
  bolster.scale.set(1.15, 0.8, 0.78);
  bolster.position.set(0, 0.47, -0.64);
  bolster.receiveShadow = true;
  group.add(bolster);

  // ---- Body (darker so the coloured bag reads as the seat) ----
  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0x39435a,
    roughness: 0.7,
  });

  // Joint positions (local space, +Z toward centre). X is the lateral axis, so
  // limbs are mirrored to ±x to give a left and a right side.
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const hipC = V(0, 0.5, 0.12);
  const shoulderC = V(0, 1.02, -0.29);
  const headC = V(0, 1.26, -0.46);

  // ---- Torso (central back/spine) ----
  limb(group, bodyMat, hipC, shoulderC, 0.25); // back / torso
  ball(group, bodyMat, hipC, 0.28, 0.85); // pelvis
  ball(group, bodyMat, V(0, 0.99, -0.27), 0.24); // chest

  // ---- Legs (one each side), knees up, feet toward the centre ----
  for (const s of [-1, 1]) {
    const hip = V(s * 0.16, 0.5, 0.14);
    const knee = V(s * 0.2, 0.72, 0.62);
    const ankle = V(s * 0.18, 0.22, 0.85);
    limb(group, bodyMat, hip, knee, 0.17); // thigh
    limb(group, bodyMat, knee, ankle, 0.13); // shin
    ball(group, bodyMat, knee, 0.16); // knee cap
    ball(group, bodyMat, ankle, 0.12); // ankle
    ball(group, bodyMat, V(s * 0.18, 0.16, 1.0), 0.12, 0.7); // foot
  }

  // ---- Arms (one each side), draping from the shoulders down onto the lap ----
  for (const s of [-1, 1]) {
    const shoulder = V(s * 0.28, 0.97, -0.22);
    const elbow = V(s * 0.36, 0.66, 0.02);
    const hand = V(s * 0.26, 0.52, 0.3);
    limb(group, bodyMat, shoulder, elbow, 0.11); // upper arm
    limb(group, bodyMat, elbow, hand, 0.095); // forearm
    ball(group, bodyMat, shoulder, 0.15); // shoulder
    ball(group, bodyMat, elbow, 0.11); // elbow
    ball(group, bodyMat, hand, 0.1); // hand
  }

  // Head resting back, looking up toward the cloud.
  ball(group, bodyMat, headC, 0.22);

  scene.add(group);
  return group;
}

export { ROOM_SIZE, ROOM_HEIGHT };
