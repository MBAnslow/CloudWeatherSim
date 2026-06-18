import * as THREE from "three";

// One big shared VOLUMETRIC cloud hangs over the centre of the room.
//
// Rather than a surface mesh, the cloud is a raymarched volume: a 3D density
// texture (baked once from the puff list below, so it keeps the familiar drifty
// silhouette) is marched in a fragment shader. Light is computed *inside* the
// medium, so the four per-person lamps buried in the cloud light it up properly
// - soft, distance-based, overlapping pools that read as one continuous, living
// glow instead of four flat panels. Because the lamps sit low in the volume the
// glow naturally rises from the base.
//
// Lighting is "density-weighted" (cheap): each sample sums the lamps' falloffs
// and the phase's base light (moon / daylight / lightning), with no secondary
// shadow-march - fast, still soft and volumetric. The per-person POINT LIGHTS
// (separate real lights) continue to spill each person's colour onto the people.
//
// Phase mixing (see main.js / phases.js):
//   Entry          - lit from above by the moon; no breath
//   Lightning storm- whole volume flashes electric blue with forks; no breath
//   Breathing      - each person's lamp lights its part of the volume from within
//   Daylight       - a white daylight fill washes the whole volume; breath glows

const CLOUD_Y = 6.2;

// Warm (exhale) and cool (inhale) endpoints for a breath bulb; blended with the
// person's tint for the point lights that fall on the people. BOLT is the cold
// electric white-blue of a lightning fork.
const WARM = new THREE.Color(0xffb27a);
const COOL = new THREE.Color(0xeaf3ff);
const BOLT = new THREE.Color(0xdceaff);
const WHITE = new THREE.Color(0xffffff);

// ---- Cheap deterministic 3D value noise (CPU, for baking the density) ----
function hash3(x, y, z) {
  let h = (x * 374761393 + y * 668265263 + z * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return ((h >>> 0) % 100000) / 100000;
}
function vnoise(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const w = zf * zf * (3 - 2 * zf);
  const lerp = (a, b, t) => a + (b - a) * t;
  const c000 = hash3(xi, yi, zi), c100 = hash3(xi + 1, yi, zi);
  const c010 = hash3(xi, yi + 1, zi), c110 = hash3(xi + 1, yi + 1, zi);
  const c001 = hash3(xi, yi, zi + 1), c101 = hash3(xi + 1, yi, zi + 1);
  const c011 = hash3(xi, yi + 1, zi + 1), c111 = hash3(xi + 1, yi + 1, zi + 1);
  const x00 = lerp(c000, c100, u), x10 = lerp(c010, c110, u);
  const x01 = lerp(c001, c101, u), x11 = lerp(c011, c111, u);
  return lerp(lerp(x00, x10, v), lerp(x01, x11, v), w);
}
function fbm(x, y, z) {
  let val = 0, amp = 0.5, f = 1;
  for (let o = 0; o < 3; o++) {
    val += amp * vnoise(x * f, y * f, z * f);
    f *= 2.0;
    amp *= 0.5;
  }
  return val; // ~0..0.875
}

// Build the single shared volumetric cloud.
export function buildCloud(scene, stations, people) {
  const group = new THREE.Group();
  group.position.set(0, CLOUD_Y, 0);

  // The drifty puff list that defines the cloud's shape (used to bake density).
  const puffs = [
    // --- big anchor lobes (off-centre, spread across x and z) ---
    { x: 0.8, y: 0.0, z: -0.4, r: 2.0, sx: 1.3, sy: 0.78, sz: 1.05 },
    { x: 2.9, y: 0.1, z: 1.4, r: 1.75, sx: 1.25, sy: 0.72, sz: 1.15 },
    { x: -1.6, y: -0.05, z: -1.6, r: 1.6, sx: 1.35, sy: 0.74, sz: 1.0 },
    { x: 4.6, y: 0.05, z: -0.8, r: 1.45, sx: 1.2, sy: 0.7, sz: 1.1 },
    { x: 1.4, y: -0.34, z: 2.6, r: 1.55, sx: 1.15, sy: 0.84, sz: 1.2 },
    { x: -2.8, y: 0.02, z: 2.2, r: 1.5, sx: 1.2, sy: 0.74, sz: 1.2 },
    // --- medium fillers ---
    { x: -3.4, y: 0.08, z: 0.6, r: 1.25, sx: 1.3, sy: 0.72, sz: 1.0 },
    { x: 6.2, y: 0.02, z: 1.3, r: 1.15, sx: 1.2, sy: 0.68, sz: 1.05 },
    { x: 3.8, y: 0.14, z: -2.6, r: 1.1, sx: 1.25, sy: 0.7, sz: 1.0 },
    { x: -0.4, y: 0.2, z: 3.4, r: 1.2, sx: 1.15, sy: 0.72, sz: 1.2 },
    { x: 0.6, y: 0.16, z: -3.4, r: 1.05, sx: 1.25, sy: 0.7, sz: 1.0 },
    { x: 5.1, y: 0.1, z: 2.8, r: 1.0, sx: 1.2, sy: 0.7, sz: 1.1 },
    { x: -2.6, y: -0.06, z: -2.8, r: 1.1, sx: 1.3, sy: 0.72, sz: 1.0 },
    { x: 2.6, y: 0.05, z: 3.2, r: 1.15, sx: 1.2, sy: 0.7, sz: 1.15 },
    { x: -4.6, y: 0.06, z: -1.4, r: 1.0, sx: 1.3, sy: 0.7, sz: 0.95 },
    { x: 3.2, y: -0.16, z: -1.4, r: 1.2, sx: 1.2, sy: 0.74, sz: 1.05 },
    { x: -4.0, y: 0.04, z: 1.9, r: 1.05, sx: 1.2, sy: 0.72, sz: 1.1 },
    // --- small straggling puffs (uneven edges in x and z) ---
    { x: 7.3, y: 0.0, z: 0.4, r: 0.7, sx: 1.2, sy: 0.66, sz: 1.0 },
    { x: 7.9, y: -0.05, z: 1.5, r: 0.52, sx: 1.25, sy: 0.66, sz: 1.0 },
    { x: -5.8, y: 0.0, z: 0.8, r: 0.8, sx: 1.25, sy: 0.7, sz: 1.0 },
    { x: -6.6, y: -0.04, z: -0.6, r: 0.58, sx: 1.2, sy: 0.66, sz: 1.0 },
    { x: 6.6, y: 0.06, z: -2.0, r: 0.6, sx: 1.2, sy: 0.66, sz: 1.0 },
    { x: -3.4, y: -0.02, z: 3.4, r: 0.72, sx: 1.2, sy: 0.7, sz: 1.05 },
    { x: 4.3, y: 0.04, z: 3.6, r: 0.66, sx: 1.2, sy: 0.68, sz: 1.05 },
    { x: 1.2, y: -0.42, z: -2.2, r: 1.3, sx: 1.2, sy: 0.84, sz: 1.1 },
    { x: -1.2, y: 0.22, z: 2.6, r: 0.9, sx: 1.2, sy: 0.7, sz: 1.1 },
    { x: 5.6, y: -0.12, z: -2.0, r: 0.78, sx: 1.2, sy: 0.7, sz: 1.0 },
    { x: -2.2, y: 0.18, z: 1.6, r: 0.85, sx: 1.2, sy: 0.7, sz: 1.1 },
    { x: 0.0, y: 0.05, z: -4.4, r: 0.6, sx: 1.2, sy: 0.66, sz: 1.0 },
    { x: 1.8, y: -0.02, z: 4.4, r: 0.62, sx: 1.2, sy: 0.66, sz: 1.05 },
    { x: -1.8, y: 0.0, z: -3.6, r: 0.7, sx: 1.2, sy: 0.68, sz: 1.05 },
    // --- gap-fillers: a dense scatter of small spheres knitting the lobes
    //     together so there are no holes between the bigger blobs ---
    { x: 0.0, y: 0.1, z: 0.8, r: 0.85, sx: 1.15, sy: 0.7, sz: 1.05 },
    { x: 1.6, y: 0.08, z: -0.6, r: 0.8, sx: 1.15, sy: 0.7, sz: 1.05 },
    { x: -0.8, y: 0.06, z: -1.0, r: 0.85, sx: 1.15, sy: 0.7, sz: 1.0 },
    { x: 2.2, y: 0.05, z: 0.4, r: 0.78, sx: 1.15, sy: 0.7, sz: 1.05 },
    { x: 3.5, y: 0.04, z: 0.6, r: 0.8, sx: 1.15, sy: 0.7, sz: 1.05 },
    { x: 4.0, y: 0.02, z: -1.0, r: 0.72, sx: 1.15, sy: 0.68, sz: 1.0 },
    { x: 5.4, y: 0.04, z: 0.4, r: 0.7, sx: 1.15, sy: 0.68, sz: 1.05 },
    { x: -2.0, y: 0.05, z: -0.4, r: 0.82, sx: 1.15, sy: 0.7, sz: 1.0 },
    { x: -3.2, y: 0.03, z: -0.4, r: 0.74, sx: 1.15, sy: 0.7, sz: 1.0 },
    { x: -3.6, y: 0.02, z: 1.0, r: 0.7, sx: 1.15, sy: 0.68, sz: 1.05 },
    { x: -5.2, y: 0.0, z: 0.0, r: 0.66, sx: 1.15, sy: 0.68, sz: 1.0 },
    { x: 0.8, y: 0.06, z: 1.9, r: 0.78, sx: 1.15, sy: 0.7, sz: 1.05 },
    { x: -0.8, y: 0.05, z: 1.8, r: 0.74, sx: 1.15, sy: 0.7, sz: 1.05 },
    { x: 2.2, y: 0.03, z: 2.4, r: 0.72, sx: 1.15, sy: 0.68, sz: 1.05 },
    { x: 3.6, y: 0.02, z: 2.0, r: 0.68, sx: 1.15, sy: 0.68, sz: 1.05 },
    { x: -2.4, y: 0.03, z: 1.4, r: 0.74, sx: 1.15, sy: 0.7, sz: 1.05 },
    { x: 0.4, y: 0.04, z: -2.8, r: 0.74, sx: 1.15, sy: 0.7, sz: 1.05 },
    { x: 2.2, y: 0.02, z: -2.2, r: 0.7, sx: 1.15, sy: 0.68, sz: 1.05 },
    { x: -1.4, y: 0.03, z: -2.4, r: 0.72, sx: 1.15, sy: 0.7, sz: 1.05 },
    { x: 4.8, y: 0.0, z: -1.8, r: 0.62, sx: 1.15, sy: 0.66, sz: 1.0 },
    { x: 1.0, y: 0.02, z: 3.6, r: 0.66, sx: 1.15, sy: 0.68, sz: 1.05 },
    { x: -2.6, y: 0.0, z: 2.8, r: 0.66, sx: 1.15, sy: 0.68, sz: 1.05 },
    { x: 6.4, y: 0.0, z: -0.6, r: 0.6, sx: 1.15, sy: 0.66, sz: 1.0 },
    { x: -4.6, y: 0.0, z: 0.8, r: 0.64, sx: 1.15, sy: 0.66, sz: 1.0 },
    { x: 5.2, y: -0.02, z: 1.8, r: 0.6, sx: 1.15, sy: 0.66, sz: 1.0 },
    { x: -0.2, y: 0.04, z: -0.2, r: 0.9, sx: 1.15, sy: 0.72, sz: 1.05 },
  ];

  // Per-person light loci: a point low in the cloud, toward each person's seat.
  const LAMP_RADIUS = 3.4;
  const XZSCALE = 1.18; // spread the puffs wider/deeper across the room
  const YSTRETCH = 2.1; // stretch the (squashed) puffs vertically: taller, fuller
  const GLOW_Y = -1.2; // low in the (now taller) body so the glow rises from the base
  const lampCenters = stations.map((s) => {
    const len = Math.hypot(s.x, s.z) || 1;
    return { x: (s.x / len) * LAMP_RADIUS, z: (s.z / len) * LAMP_RADIUS };
  });
  const NUM_LAMPS = lampCenters.length;

  // ---- Bake the density texture from the puffs (+ noise) ----
  const margin = 0.9;
  const min = { x: Infinity, y: Infinity, z: Infinity };
  const max = { x: -Infinity, y: -Infinity, z: -Infinity };
  for (const p of puffs) {
    min.x = Math.min(min.x, (p.x - p.r * p.sx) * XZSCALE);
    min.y = Math.min(min.y, (p.y - p.r * p.sy) * YSTRETCH);
    min.z = Math.min(min.z, (p.z - p.r * p.sz) * XZSCALE);
    max.x = Math.max(max.x, (p.x + p.r * p.sx) * XZSCALE);
    max.y = Math.max(max.y, (p.y + p.r * p.sy) * YSTRETCH);
    max.z = Math.max(max.z, (p.z + p.r * p.sz) * XZSCALE);
  }
  min.x -= margin; min.y -= margin; min.z -= margin;
  max.x += margin; max.y += margin; max.z += margin;
  const size = { x: max.x - min.x, y: max.y - min.y, z: max.z - min.z };
  const center = { x: (max.x + min.x) / 2, y: (max.y + min.y) / 2, z: (max.z + min.z) / 2 };

  const VOX = 0.22; // target voxel size in world units
  const dimX = Math.min(128, Math.max(8, Math.ceil(size.x / VOX)));
  const dimY = Math.min(96, Math.max(8, Math.ceil(size.y / VOX)));
  const dimZ = Math.min(128, Math.max(8, Math.ceil(size.z / VOX)));
  const data = new Uint8Array(dimX * dimY * dimZ);
  // Smooth window (0 at the box faces -> 1 in the interior) so density is forced
  // to zero at the bounding-box surface. Without this the (now-fuller) cloud can
  // reach a face and get hard-cut flat, reading as a clipped box when you orbit.
  const BAND = 0.1; // fraction of each axis used to ramp in/out
  const edgeFade = (t) => {
    const s = Math.min(Math.min(t, 1 - t) / BAND, 1);
    return s <= 0 ? 0 : s * s * (3 - 2 * s);
  };
  for (let kz = 0; kz < dimZ; kz++) {
    const gz = min.z + ((kz + 0.5) / dimZ) * size.z;
    for (let ky = 0; ky < dimY; ky++) {
      const gy = min.y + ((ky + 0.5) / dimY) * size.y;
      for (let kx = 0; kx < dimX; kx++) {
        const gx = min.x + ((kx + 0.5) / dimX) * size.x;
        // smooth union of the puff metaballs -> coverage 0..1
        let field = 0;
        for (const p of puffs) {
          const dx = (gx - p.x * XZSCALE) / (p.r * p.sx * XZSCALE);
          const dy = (gy - p.y * YSTRETCH) / (p.r * p.sy * YSTRETCH);
          const dz = (gz - p.z * XZSCALE) / (p.r * p.sz * XZSCALE);
          const q2 = dx * dx + dy * dy + dz * dz;
          if (q2 < 1) {
            const f = 1 - q2;
            field += f * f;
          }
        }
        let cov = field > 1 ? 1 : field;
        // erode/modulate with noise for a wispy, volumetric interior. Keep a
        // solid core (higher floor) so the body reads thick, not gauzy.
        const n = fbm(gx * 0.55 + 11.3, gy * 0.7 - 4.1, gz * 0.55 + 7.7);
        let dens = cov * (0.85 + 0.45 * n);
        // ramp to zero at the box faces so the volume is never cut flat
        const ux = (gx - min.x) / size.x;
        const uy = (gy - min.y) / size.y;
        const uz = (gz - min.z) / size.z;
        dens *= edgeFade(ux) * edgeFade(uy) * edgeFade(uz);
        dens = dens < 0 ? 0 : dens > 1 ? 1 : dens;
        data[kx + dimX * (ky + dimY * kz)] = Math.round(dens * 255);
      }
    }
  }
  const densityTex = new THREE.Data3DTexture(data, dimX, dimY, dimZ);
  densityTex.format = THREE.RedFormat;
  densityTex.type = THREE.UnsignedByteType;
  densityTex.minFilter = THREE.LinearFilter;
  densityTex.magFilter = THREE.LinearFilter;
  densityTex.wrapS = THREE.ClampToEdgeWrapping;
  densityTex.wrapT = THREE.ClampToEdgeWrapping;
  densityTex.wrapR = THREE.ClampToEdgeWrapping;
  densityTex.unpackAlignment = 1;
  densityTex.needsUpdate = true;

  // ---- Volume shader ----
  const uniforms = {
    uDensity: { value: densityTex },
    uBoxSize: { value: new THREE.Vector3(size.x, size.y, size.z) },
    uBoxCenter: { value: new THREE.Vector3(center.x, center.y, center.z) },
    uLampPos: {
      value: lampCenters.map((c) => new THREE.Vector3(c.x, GLOW_Y, c.z)),
    },
    uLampGlow: { value: new Array(NUM_LAMPS).fill(0) },
    // each lamp scatters its own person's colour into the volume
    uLampColor: {
      value: people.map((p) => new THREE.Color(p.color)),
    },
    uLampR: { value: 1.7 }, // tight: each lamp owns its own pool (no global wash)
    uMoon: { value: 0 },
    uMoonColor: { value: new THREE.Color(0xc2d4ff) },
    uDay: { value: 0 },
    uDayColor: { value: new THREE.Color(0xfff4ec) },
    uAmbient: { value: 0.04 },
    uForkColor: { value: BOLT.clone() },
    uForkGlow: { value: 0 },
    // The fork glow is not uniform: a bright wavefront sweeps through the cloud
    // along uForkDir starting at uForkOrigin, with uForkFront its position.
    uForkOrigin: { value: new THREE.Vector3() },
    uForkDir: { value: new THREE.Vector3(1, 0, 0) },
    uForkFront: { value: 0 },
    uDensityScale: { value: 1.0 },
    uSigma: { value: 14.0 },
    // self-shadow strength + a faint always-on sky fill from above, so the
    // cloud reads as top-lit with a shadowed underside in every phase.
    uShadowK: { value: 4.5 },
    uSkyFill: { value: 0.1 },
    uSkyColor: { value: new THREE.Color(0xdfe8ff) },
    uYmin: { value: min.y },
    uYmax: { value: max.y },
    uTime: { value: 0 },
  };

  const vertexShader = /* glsl */ `
    out vec3 vOrigin;
    out vec3 vDir;
    void main() {
      vec3 camLocal = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
      vOrigin = camLocal;
      vDir = position - camLocal;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `;

  const fragmentShader = /* glsl */ `
    precision highp float;
    precision highp sampler3D;
    out vec4 fragColor;
    in vec3 vOrigin;
    in vec3 vDir;
    uniform sampler3D uDensity;
    uniform vec3 uBoxSize;
    uniform vec3 uBoxCenter;
    uniform vec3 uLampPos[${NUM_LAMPS}];
    uniform float uLampGlow[${NUM_LAMPS}];
    uniform vec3 uLampColor[${NUM_LAMPS}];
    uniform float uLampR;
    uniform float uMoon;
    uniform vec3 uMoonColor;
    uniform float uDay;
    uniform vec3 uDayColor;
    uniform float uAmbient;
    uniform vec3 uForkColor;
    uniform float uForkGlow;
    uniform vec3 uForkOrigin;
    uniform vec3 uForkDir;
    uniform float uForkFront;
    uniform float uDensityScale;
    uniform float uSigma;
    uniform float uShadowK;
    uniform float uSkyFill;
    uniform vec3 uSkyColor;
    uniform float uYmin;
    uniform float uYmax;
    uniform float uTime;

    float hash13(vec3 p) {
      p = fract(p * 0.1031);
      p += dot(p, p.yzx + 33.33);
      return fract((p.x + p.y) * p.z);
    }

    vec2 hitBox(vec3 o, vec3 d) {
      vec3 inv = 1.0 / d;
      vec3 a = (vec3(-0.5) - o) * inv;
      vec3 b = (vec3(0.5) - o) * inv;
      vec3 tmin = min(a, b);
      vec3 tmax = max(a, b);
      return vec2(max(max(tmin.x, tmin.y), tmin.z), min(min(tmax.x, tmax.y), tmax.z));
    }

    void main() {
      vec3 dir = normalize(vDir);
      vec2 t = hitBox(vOrigin, dir);
      t.x = max(t.x, 0.0);
      if (t.x >= t.y) discard;

      const int MAX_STEPS = 72;
      const int SHADOW_STEPS = 5;
      const float SHADOW_STEP = 0.075;          // box-space stride toward the sky
      const vec3 SKY_DIR = vec3(0.12, 1.0, 0.08); // light comes from above
      float dist = t.y - t.x;
      float dt = dist / float(MAX_STEPS);
      vec3 p = vOrigin + dir * t.x;
      p += dir * dt * hash13(vec3(gl_FragCoord.xy, uTime)); // jitter to hide banding

      vec3 col = vec3(0.0);
      float trans = 1.0;

      for (int i = 0; i < MAX_STEPS; i++) {
        vec3 g = p * uBoxSize + uBoxCenter; // back to cloud-local coords
        float dens = texture(uDensity, p + 0.5).r * uDensityScale;
        if (dens > 0.003) {
          // --- cheap self-shadow: march a few steps up toward the sky and sum
          //     the cloud sitting ABOVE this sample. Lots of cloud above => the
          //     underside falls into shadow; exposed tops stay bright. This is
          //     what gives the cloud real top-lit / shadowed-belly form.
          float above = 0.0;
          for (int s = 1; s <= SHADOW_STEPS; s++) {
            vec3 sp = p + SKY_DIR * (SHADOW_STEP * float(s));
            above += texture(uDensity, sp + 0.5).r;
          }
          float skyT = exp(-above * uDensityScale * SHADOW_STEP * uShadowK);

          // base ambient fills the shadows so they are not pure black
          vec3 light = uAmbient * uMoonColor;
          // top-down light (faint always-on sky fill + moon + daylight),
          // attenuated by the cloud above => bright top, dark belly
          light += (uSkyFill * uSkyColor + uMoon * uMoonColor + uDay * uDayColor) * skyT;
          // interior breathing lamps glow from within (not sky-shadowed)
          for (int k = 0; k < ${NUM_LAMPS}; k++) {
            vec3 rp = uLampPos[k] - g;
            float dist2 = dot(rp, rp);
            float atten = 1.0 / (1.0 + dist2 / (uLampR * uLampR));
            light += uLampColor[k] * uLampGlow[k] * atten;
          }
          // fork lightning ripples THROUGH the cloud: a bright crest travels
          // along uForkDir from uForkOrigin (uForkFront = its position), leaving
          // a dimmer afterglow behind it, all broken up by crawling filaments so
          // it reads as branching forks rather than a uniform flash.
          if (uForkGlow > 0.001) {
            float axis = dot(p - uForkOrigin, uForkDir);
            float crest = exp(-pow((axis - uForkFront) / 0.16, 2.0));
            float trail =
              clamp(1.0 - (uForkFront - axis) / 0.7, 0.0, 1.0) *
              step(axis, uForkFront);
            float fil =
              0.55 +
              0.45 * sin(g.x * 3.3 + uTime * 11.0) *
                     sin(g.y * 2.9 - uTime * 8.0) *
                     sin(g.z * 3.7 + uTime * 6.5);
            float spatial = (crest + 0.28 * trail) * fil;
            light += uForkColor * uForkGlow * spatial;
          }
          float a = 1.0 - exp(-dens * dt * uSigma);
          col += trans * a * light;
          trans *= 1.0 - a;
          if (trans < 0.01) break;
        }
        p += dir * dt;
      }

      float alpha = 1.0 - trans;
      if (alpha <= 0.001) discard;
      fragColor = vec4(col, alpha);
    }
  `;

  const volumeMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms,
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    // No depth test: the volume is drawn on back faces, so its fragment depth is
    // the box's FAR side. Depth-testing that against the opaque floor/walls makes
    // grazing rays fail wholesale and slices the cloud flat along those planes.
    // The cloud always floats above the room, so skipping the test is safe and
    // keeps its soft silhouette intact from every angle.
    depthTest: false,
    side: THREE.BackSide,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor, // colour is already premultiplied by alpha
    blendDst: THREE.OneMinusSrcAlphaFactor,
  });

  const volume = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), volumeMat);
  volume.position.set(center.x, center.y, center.z);
  volume.scale.set(size.x, size.y, size.z);
  group.add(volume);

  // ---- Per-person point lights (these light the PEOPLE, not the volume) ----
  // Buried low in the cloud, tinted with each person's colour, breathing with
  // them; no shadows, so the colour spills down onto the figures below.
  const lamps = people.map((person, i) => {
    const cx = lampCenters[i].x;
    const cz = lampCenters[i].z;
    const tint = new THREE.Color(person.color);
    const light = new THREE.PointLight(tint.clone(), 0.0, 12.0, 1.3);
    light.position.set(cx, GLOW_Y, cz);
    group.add(light);
    return { light, tint, smooth: 0.5 };
  });

  // Dedicated electric light that spills into the room during fork strikes.
  const forkLight = new THREE.PointLight(BOLT.clone(), 0.0, 18, 1.5);
  forkLight.position.set(0, 0.1, 0);
  group.add(forkLight);

  scene.add(group);

  return {
    group,
    uniforms,
    lamps,
    forkLight,
    bi: 0, // smoothed breath influence (0 in entry/storm, 1 later)
    forkEnergy: 0,
    nextFork: 0.5 + Math.random() * 2.5,
    forkStrokes: [], // queued return strokes of the current fork burst
    forkFront: 0, // position of the ripple wavefront across the cloud
    forkOrigin: new THREE.Vector3(), // box-space start of the current ripple
    forkDir: new THREE.Vector3(1, 0, 0), // box-space travel direction
  };
}

// Build one in-cloud fork strike as a train of return strokes: a faint stepped
// leader, a bright main stroke, then several dimmer trailing strokes at
// irregular gaps. This makes each strike crackle and flicker like real
// lightning instead of a single clean pop. Delays are in seconds from now.
function queueForkFlash(cloud, intensity, speed) {
  const s = cloud.forkStrokes;
  // Stretch the gaps between strokes at low speed (slower, more languid flicker)
  // and compress them at high speed.
  const g = 1 / (0.45 + speed);
  let t = 0;
  if (Math.random() < 0.75) {
    s.push({ delay: t, amp: (0.12 + 0.16 * Math.random()) * intensity });
    t += (0.06 + Math.random() * 0.1) * g;
  }
  // bright main stroke
  s.push({ delay: t, amp: (0.7 + 0.3 * Math.random()) * intensity });
  // 1..4 dimmer, irregular return strokes (the flicker tail)
  const n = 1 + Math.floor(Math.random() * 4);
  for (let k = 0; k < n; k++) {
    t += (0.09 + Math.random() * 0.26) * g;
    s.push({ delay: t, amp: (0.25 + 0.5 * Math.random()) * intensity });
  }
}

// opts:
//   breathInfluence    - 0..1, how much breath drives the lamps
//   forkPressure       - 0..1, phase/sync gate on the forks
//   lightningFrequency - 0..1, storm "frequency" slider (strike rate)
//   lightningIntensity - 0..1, storm "intensity" slider (strike brightness)
//   lightningSpeed     - 0..1, storm "speed" slider (how fast a strike ripples)
//   cloudTint          - 0..1, how much personal colour the point lights carry
//   moon               - 0..1, moon level (lights the volume from above in Entry)
//   daylight           - 0..1, sunrise progress (white daylight fill)
export function updateCloud(cloud, people, dt, opts = {}) {
  const breathInfluence = opts.breathInfluence ?? 0;
  const forkPressure = opts.forkPressure ?? 0;
  const frequency = opts.lightningFrequency ?? 0.5;
  const boltStrength = opts.lightningIntensity ?? 0.7;
  const speed = opts.lightningSpeed ?? 0.4;
  const cloudTint = opts.cloudTint ?? 1;
  const moon = opts.moon ?? 0;
  const daylight = opts.daylight ?? 0;
  const lc = opts.lightControls;
  const bulbGain = lc ? lc.bulbs.gain : 1;
  const forkGain = lc ? lc.fork.gain : 1;
  // The cloud's moonlight is the same light the Moon control governs, so turning
  // that control down (or to 0) dims the cloud exactly like the rest of the room.
  const moonGain = lc ? lc.moon.gain : 1;
  const litMoon = moon * moonGain;
  const u = cloud.uniforms;

  cloud.bi += (breathInfluence - cloud.bi) * (1 - Math.exp(-dt * 2.5));
  const bi = cloud.bi;

  // ---- Schedule fork strikes (shared across the whole volume) ----
  // Fire any queued return strokes whose delay has elapsed.
  for (let i = cloud.forkStrokes.length - 1; i >= 0; i--) {
    const s = cloud.forkStrokes[i];
    s.delay -= dt;
    if (s.delay <= 0) {
      cloud.forkEnergy = Math.max(cloud.forkEnergy, s.amp);
      cloud.forkStrokes.splice(i, 1);
    }
  }
  // Decay so each stroke lingers a moment - distinct flicker, not strobing.
  // Speed-controlled: slow = long, languid afterglow; fast = snappy.
  cloud.forkEnergy = Math.max(0, cloud.forkEnergy - dt * (1.8 + speed * 5.0));
  const forksActive =
    forkPressure > 0.02 && frequency > 0.02 && boltStrength > 0.02;
  if (forksActive) {
    cloud.nextFork -=
      dt * (0.12 + forkPressure * forkPressure * 2.2) * (0.15 + frequency * 1.85);
    if (cloud.nextFork <= 0) {
      cloud.nextFork = 0.45 + Math.random() * 3.0;
      queueForkFlash(cloud, boltStrength, speed);
      // Seed a fresh ripple path: a random direction across the cloud, starting
      // near one side so the wavefront has room to sweep all the way through.
      cloud.forkDir
        .set(
          Math.random() * 2 - 1,
          (Math.random() * 2 - 1) * 0.5,
          Math.random() * 2 - 1
        )
        .normalize();
      cloud.forkOrigin.copy(cloud.forkDir).multiplyScalar(-0.55);
      cloud.forkFront = 0;
    }
  } else {
    cloud.forkStrokes.length = 0;
  }
  // Advance the wavefront while a strike is live. Speed-controlled: slow lets
  // the ripple crawl through the cloud; fast makes it whip across.
  if (cloud.forkEnergy > 0.001) {
    cloud.forkFront += dt * (0.8 + speed * 6.5);
  }
  const fe = cloud.forkEnergy;

  // ---- Per-person lamps ----
  for (let i = 0; i < cloud.lamps.length; i++) {
    const lamp = cloud.lamps[i];
    // person.breath is the raw breathing sine: 0.5 + 0.5*amp*sin(angle), where
    // 1 = peak inhale and 0 = peak exhale. Track it closely (only light easing,
    // to absorb the jump when a phase is dragged) so the cloud's glow and colour
    // ride the actual waveform shown in the panel.
    const breath = people[i] ? people[i].breath : 0.5;
    lamp.smooth += (breath - lamp.smooth) * (1 - Math.exp(-dt * 11.0));
    const b = lamp.smooth;

    // brightness oscillates directly with the breath wave: brightest at the
    // inhale crest, dimmest in the exhale trough.
    const glow = (0.12 + 1.7 * b) * bi;

    // colour rides the same wave: warm at the exhale trough, cool at the inhale
    // crest (a clear shift, not a faint shimmer), washing to white in daylight.
    const col = lamp.tint
      .clone()
      .lerp(WARM, 0.34 * (1 - b))
      .lerp(COOL, 0.34 * b)
      .lerp(WHITE, (1 - cloudTint) * 0.85);
    const litCol = col.clone().lerp(BOLT, Math.min(1, fe));
    lamp.light.color.copy(litCol);
    // In daylight the sun lights the scene, so fade the interior bulbs down to a
    // gentle breath rather than washing the room with bright white light.
    lamp.light.intensity =
      (glow * 3.2 + fe * 1.8) * bulbGain * (1 - 0.6 * daylight);
    if (lc) {
      lamp.light.distance = lc.bulbs.distance;
      lamp.light.decay = lc.bulbs.decay;
    }

    // feed this lamp's brightness AND colour into the volume's glow field, so
    // the cloud glows in each person's hue (not a flat white) and pulses with
    // the breath wave. Kept below ~0.9 so a single hue never clamps to white;
    // the breath term (b) gives each pool its own independent oscillation.
    // The interior glow field fades out as daylight rises, so the finished cloud
    // reads as a solid white cloud lit from outside rather than glowing within.
    u.uLampGlow.value[i] = (0.07 + 0.82 * b) * bi * (1 - daylight);
    if (u.uLampColor.value[i]) u.uLampColor.value[i].copy(litCol);
  }

  // ---- Volume base lighting from the phase ----
  // Moon term is scaled by the Moon control (and tinted by its colour), so the
  // cloud is genuinely lit BY the moon rather than glowing on its own circuit.
  u.uMoon.value = litMoon;
  if (lc) u.uMoonColor.value.set(lc.moon.color);
  u.uDay.value = daylight * 0.85;
  // The cloud must not light itself: every base-light term is tied to an actual
  // source so it stays dark when nothing lights it. The top-down sky fill comes
  // from the daytime sky (daylight) or the brooding storm sky (forkPressure) -
  // never at night, where the moon is the sole top light. The flat shadow fill
  // likewise follows whatever light is present (moon / day / storm).
  u.uSkyFill.value = 0.1 * daylight + 0.12 * forkPressure;
  u.uAmbient.value = 0.03 * Math.max(litMoon, daylight, forkPressure);
  u.uForkGlow.value = fe * 0.95;
  u.uForkFront.value = cloud.forkFront;
  u.uForkOrigin.value.copy(cloud.forkOrigin);
  u.uForkDir.value.copy(cloud.forkDir);
  u.uTime.value += dt;

  // ---- Electric spill from forks (room light) ----
  // The spill light rides along with the wavefront so the room flash ripples
  // from the same place the in-cloud glow does.
  if (lc) {
    cloud.forkLight.color.set(lc.fork.color);
    cloud.forkLight.distance = lc.fork.distance;
    cloud.forkLight.decay = lc.fork.decay;
    u.uForkColor.value.set(lc.fork.color);
  }
  cloud.forkLight.intensity = fe * 5.5 * forkGain;
  const bc = u.uBoxCenter.value;
  const bs = u.uBoxSize.value;
  const ff = Math.min(Math.max(cloud.forkFront, 0), 1.05);
  cloud.forkLight.position.set(
    bc.x + (cloud.forkOrigin.x + cloud.forkDir.x * ff) * bs.x,
    bc.y + (cloud.forkOrigin.y + cloud.forkDir.y * ff) * bs.y,
    bc.z + (cloud.forkOrigin.z + cloud.forkDir.z * ff) * bs.z
  );
}

export { CLOUD_Y };
