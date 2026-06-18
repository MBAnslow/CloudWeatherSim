import * as THREE from "three";
import { ROOM_SIZE } from "./room.js";

// The "weather" is the relationship layer: a single room synchrony value (plus
// the current phase params) drives the shared sky. Higher synchrony clears the
// storm; sustained high synchrony reveals a warm sun. Low synchrony brings a
// restless shimmer and occasional, gentle distant lightning that fades out as
// people align (it invites settling, it never scolds).

const STORM_SKY = new THREE.Color(0x0a1730); // deep stormy twilight blue
const CLEAR_SKY = new THREE.Color(0x6fa8ff); // open daylight blue
// Everything beyond the room is a dark void - the "sky" only ever appears on the
// ceiling (what the reclining people look up at), never as a background colour.
const VOID = new THREE.Color(0x01020a);
const SUN_TINT = new THREE.Color(0xfff0cf); // soft warm orb
const SUN_LIGHT = new THREE.Color(0xfff6ec); // near-white daylight on the clouds
const MOON_ORB_TINT = new THREE.Color(0xeaf0ff); // the moon disc's full-bright glow

// Sunrise ramp for the final phase. The whole sky moves from the black of night,
// up through deep blue and a warm orange dawn, to a bright daytime blue.
const SUNRISE_SKY = [
  { p: 0.0, c: new THREE.Color(0x01030a) }, // night
  { p: 0.3, c: new THREE.Color(0x0c2150) }, // deep pre-dawn blue
  { p: 0.5, c: new THREE.Color(0x5b3b6e) }, // violet first light
  { p: 0.62, c: new THREE.Color(0xff7a3c) }, // orange sunrise
  { p: 0.78, c: new THREE.Color(0xffd0a0) }, // warm pale morning
  { p: 1.0, c: new THREE.Color(0x6fa8ff) }, // full daytime blue
];
// The sun orb's own colour as the day progresses (it never moves): a dim deep
// orange ember at first light, warming to a near-white midday sun.
const SUNRISE_SUN = [
  { p: 0.5, c: new THREE.Color(0xff4a1e) }, // deep orange at the horizon
  { p: 0.7, c: new THREE.Color(0xffc070) }, // golden
  { p: 1.0, c: new THREE.Color(0xfff6ec) }, // white daytime sun
];

// How fast the daylight accumulator fills / empties (per second).
const SUNRISE_CHARGE = 1 / 35; // ~35s of sustained sync to reach full daylight
const SUNRISE_DRAIN = 1 / 90; // ~90s to sink back to night when scattered

// How fast the storm-calming accumulator fills / empties (per second).
const STORM_CALM = 1 / 30; // ~30s of sustained sync to fully calm the storm
const STORM_RETURN = 1 / 60; // ~60s for the storm to build back when scattered

const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const smoothstep = (e0, e1, x) => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};
const ease = (cur, target, dt, rate) => cur + (target - cur) * (1 - Math.exp(-dt * rate));

// Sample a multi-stop colour ramp at progress p (0..1).
function sampleRamp(stops, p, out = new THREE.Color()) {
  if (p <= stops[0].p) return out.copy(stops[0].c);
  for (let i = 1; i < stops.length; i++) {
    if (p <= stops[i].p) {
      const a = stops[i - 1];
      const b = stops[i];
      const t = (p - a.p) / (b.p - a.p);
      return out.copy(a.c).lerp(b.c, t);
    }
  }
  return out.copy(stops[stops.length - 1].c);
}

export class Weather {
  constructor(scene, ceilingMat) {
    this.scene = scene;
    this.ceilingMat = ceilingMat;

    scene.fog = new THREE.FogExp2(VOID.clone(), 0.02);
    scene.background = VOID.clone();

    // NOTE: there is deliberately no ambient / hemisphere / sky-wash fill. The
    // only light in the room comes from the lamps inside the cloud (built in
    // clouds.js), the moon, the sun, and lightning. The walls are white so they
    // reflect whatever those sources emit.

    // Warm sun: a single glowing sphere fully inside the room, lit by an omni
    // (point) light at the orb so every wall and the floor catch it, instead of
    // a directional light that only lights surfaces facing one way. It is a fixed
    // fixture - only its colour/brightness change (see updateSunrise). fog:false
    // so the orb always reads as bright.
    // decay 0 = no distance falloff within its radius, so the omni light fills
    // the whole room evenly (the far walls get lit as much as the near ones).
    this.sun = new THREE.PointLight(0xffe6b0, 0.0, 80, 0.0);
    this.sun.position.set(-6.8, 7.4, -6.8);
    scene.add(this.sun);

    this.sunOrb = new THREE.Mesh(
      new THREE.SphereGeometry(0.9, 24, 24),
      new THREE.MeshBasicMaterial({
        color: SUN_TINT.clone(),
        transparent: true,
        opacity: 0,
        fog: false,
      })
    );
    this.sunOrb.position.copy(this.sun.position);
    scene.add(this.sunOrb);

    // Moon: the Entry light source - a single cool sphere fully inside the room,
    // above the cloud, that lights it; it sets (turns off) before the storm.
    this.moon = new THREE.PointLight(0xc2d4ff, 0.0, 60, 0.9);
    this.moon.position.set(6.8, 9.6, 6.8);
    scene.add(this.moon);

    this.moonOrb = new THREE.Mesh(
      new THREE.SphereGeometry(0.85, 28, 28),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(0xeaf0ff),
        transparent: true,
        opacity: 0,
        fog: false,
      })
    );
    this.moonOrb.position.copy(this.moon.position);
    scene.add(this.moonOrb);

    // Lightning flash light (kept distant and soft).
    this.flash = new THREE.PointLight(0xcfe2ff, 0.0, 40, 1.0);
    this.flash.position.set(-7, 7.6, 7);
    scene.add(this.flash);

    // Deep-blue night accent lights around the room. They wash the white walls
    // with a cool night-blue so the room reads as dark-blue night - strongest in
    // Entry, fading out toward daylight. The moon/sun/lightning still do the main
    // lighting; these only set the night mood.
    this.nightColor = new THREE.Color(0x1f4ec0);
    this.nightLights = [];
    const ringR = ROOM_SIZE * 0.5 - 1.6;
    for (const [sx, sz] of [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ]) {
      const l = new THREE.PointLight(this.nightColor.clone(), 0, ROOM_SIZE, 1.5);
      l.position.set(sx * ringR, 2.6, sz * ringR);
      scene.add(l);
      this.nightLights.push(l);
    }
    this.nightLevel = 0;

    // Smoothed state.
    this.clarity = 0;
    this.storm = 0.25;
    this.sunLevel = 0;
    this.moonLevel = 0;
    this.sunrise = 0; // 0 = night, 1 = full daytime (final phase only)
    this.calm = 0; // 0 = full storm, 1 = fully calmed (Breathing phase only)
    // Phase baseline (independent of synchrony): the sky colour + room glow
    // before any clearing happens. Lets Entry be a lit, pale-blue moonlit room
    // while the Lightning storm stays a deep, dark storm.
    this.baseGlow = 0.2;
    this.baseSky = STORM_SKY.clone();
    this._skyTarget = new THREE.Color();

    // Lightning scheduling. A flash is not one clean pop: it is a queue of
    // return strokes (each with a delay + amplitude), so a strike plays out as a
    // rapid, irregular flicker - faint stepped leader, bright main stroke, then
    // a few dimmer trailing strokes - the way real lightning behaves.
    this.flashIntensity = 0;
    this.nextFlashIn = 3;
    this.strokes = [];
    // The flash does not light the whole room at once: it sweeps across, from
    // one side to the other, so the strike ripples over the room. These track
    // that travelling wavefront.
    this.flashOrigin = new THREE.Vector3();
    this.flashDir = new THREE.Vector3(1, 0, 0);
    this.flashFront = 0;
  }

  // params: { synchrony, weatherGain, baseStorm, baseSky, baseGlow, moonLevel,
  //           allowSun, sunrise, calmsStorm, roomLightning, ambient, avgBreath,
  //           stormFrequency, stormIntensity }
  update(params, dt, time) {
    const {
      synchrony,
      weatherGain,
      baseStorm,
      baseSky,
      baseGlow,
      moonLevel,
      allowSun,
      sunrise,
      calmsStorm,
      roomLightning,
      ambient,
      avgBreath,
      stormFrequency = 0.5,
      stormIntensity = 0.7,
      stormSpeed = 0.4,
      nightFill = 0,
    } = params;

    // Storm-calming accumulator (the Breathing phase). Like the daylight ramp,
    // this is earned over time: sustained synchrony fills it gradually and
    // drifting apart lets it drain, so the storm is calmed by staying together.
    // Other phases let it relax back to 0 (full storm baseline).
    if (calmsStorm) {
      const syncGood = smoothstep(0.5, 0.9, synchrony);
      const v = lerp(-STORM_RETURN, STORM_CALM, syncGood);
      this.calm = clamp01(this.calm + v * dt);
    } else {
      this.calm = ease(this.calm, 0, dt, 0.8);
    }

    // The final phase runs a dedicated night -> day sunrise. The progress is an
    // accumulator, not a direct readout of synchrony: staying synchronized for a
    // while charges it up gradually, and drifting apart lets it sink back down
    // slowly. So full daylight is earned by sustained togetherness.
    if (sunrise) {
      // syncGood: 0 when scattered, 1 when tightly clustered.
      const syncGood = smoothstep(0.5, 0.9, synchrony);
      // Blend between a slow drain (scattered) and a gradual charge (synced).
      // Net-positive only once synchrony is reasonably high (~0.62+).
      const v = lerp(-SUNRISE_DRAIN, SUNRISE_CHARGE, syncGood);
      this.sunrise = clamp01(this.sunrise + v * dt);
      this.updateSunrise(dt, time, avgBreath);
      return { clarity: 1, storm: 0, sun: this.sunrise };
    }
    // Outside the final phase the day resets gently back toward night.
    this.sunrise = ease(this.sunrise, 0, dt, 0.5);

    // Targets from synchrony + phase. When the phase calms the storm, clearing
    // is driven by the accumulated calm (so the sky/storm match the meter);
    // otherwise it follows instantaneous synchrony.
    const clarityTarget = calmsStorm
      ? this.calm
      : clamp01(synchrony * weatherGain);
    const stormTarget = clamp01(baseStorm * (1 - clarityTarget));
    const sunTarget = allowSun ? smoothstep(0.62, 0.95, synchrony) : 0;

    this.clarity = ease(this.clarity, clarityTarget, dt, 1.6);
    this.storm = ease(this.storm, stormTarget, dt, 1.6);
    this.sunLevel = ease(this.sunLevel, sunTarget, dt, 1.2);
    this.moonLevel = ease(this.moonLevel, moonLevel ?? 0, dt, 1.2);
    this.baseGlow = ease(this.baseGlow, baseGlow ?? 0.2, dt, 1.5);
    // Ease the baseline sky colour toward the phase's target.
    this._skyTarget.set(baseSky ?? 0x0a1730);
    this.baseSky.lerp(this._skyTarget, 1 - Math.exp(-dt * 1.6));

    const clarity = this.clarity;
    const storm = this.storm;
    const sun = this.sunLevel;

    // Shared sky pulse: when synced, the whole room gently breathes with the
    // average breath. Scaled by clarity so it only emerges as people align.
    const pulse = (avgBreath - 0.5) * 2; // -1..1
    const sharedPulse = pulse * clarity * 0.35;

    // Restless shimmer when stormy; vanishes as the sky clears.
    const shimmer =
      storm *
      (0.5 +
        0.5 *
          Math.sin(time * 7.3) *
          Math.sin(time * 2.1 + 1.7) *
          Math.cos(time * 4.7));

    const glow = this.baseGlow;

    // ---- Storm sky tint (used only to colour the lightning flash now) ----
    // The ceiling is a plain white surface (like the walls), so this colour no
    // longer paints the ceiling - it only gives the lightning flash its cool
    // storm-sky cast (see updateLightning).
    const sky = this.baseSky.clone().lerp(CLEAR_SKY, clarity);
    sky.lerp(SUN_TINT, sun * 0.1);
    // Outside the room is dark; only the room's own lights reveal anything.
    this.scene.background.copy(VOID);
    this.scene.fog.color.copy(VOID);
    // Clearer air when the room is already lit (moonlight) or synced.
    const vis = Math.max(clarity, glow * 0.9);
    this.scene.fog.density = lerp(0.03, 0.01, vis);

    const moon = this.moonLevel;

    // ---- Moon (Entry light source) ----
    // The moon is a fixed physical fixture: it never moves or changes size, it
    // only changes brightness (and the cool light it casts). Kept soft so Entry
    // reads as a dim, dark-blue night rather than a bright moonlit room.
    const L = this.lightCfg;
    if (L) {
      this.moon.color.set(L.moon.color);
      this.moon.distance = L.moon.distance;
      this.moon.decay = L.moon.decay;
    }
    const moonGain = L ? L.moon.gain : 1;
    this.moon.intensity = moon * 5.0 * moonGain;
    // The visible moon disc has its own dedicated "Emission" control, separate
    // from the cast-light Intensity: it sets how bright the orb itself glows
    // (brightness + opacity), so it can be dimmed or lit independently. Still
    // gated by the phase moon level so the orb only shows when the moon is up.
    const orbBright = L ? L.moon.emission : 1;
    this.moonOrb.material.color.copy(MOON_ORB_TINT).multiplyScalar(orbBright);
    this.moonOrb.material.opacity = moon * orbBright;

    // ---- Blue night accents around the room ----
    this.nightLevel = ease(this.nightLevel, nightFill, dt, 1.5);
    this.setNightLights(this.nightLevel);

    // ---- Sun reward ----
    // The sun is also a fixed fixture - only its brightness/colour change.
    this.sun.color.copy(L ? new THREE.Color(L.sun.color) : SUN_LIGHT);
    if (L) {
      this.sun.distance = L.sun.distance;
      this.sun.decay = L.sun.decay;
    }
    this.sun.intensity = sun * 2.4 * (L ? L.sun.gain : 1);
    this.sunOrb.material.opacity = sun;

    // ---- Lightning (room-wide storm) ----
    this.updateLightning(
      dt,
      storm,
      roomLightning,
      sky,
      stormFrequency,
      stormIntensity,
      stormSpeed
    );

    return { clarity, storm, sun };
  }

  // The final-phase sunrise: a single progress value (this.sunrise) drives the
  // whole room from night to full daylight through a warm dawn.
  updateSunrise(dt, time, avgBreath) {
    const p = this.sunrise;

    // The world beyond the room stays a dark void.
    this.scene.background.copy(VOID);
    this.scene.fog.color.copy(VOID);
    // Misty before dawn, clearing as the day opens up.
    this.scene.fog.density = lerp(0.05, 0.008, smoothstep(0.1, 0.85, p));

    // Overall light level: essentially zero at night, full by midday. A gentle
    // shared breath pulse rides on top once it is bright.
    const level = smoothstep(0.04, 1.0, p);
    const pulse = (avgBreath - 0.5) * 2 * level * 0.12;

    // Sun: the room's daylight source (no ambient/hemisphere fill). It is a fixed
    // physical fixture - it does not move or change size, only its colour and
    // brightness change, hidden before dawn then warming and brightening as the
    // day breaks and carrying the whole room into daylight.
    const sunVis = smoothstep(0.42, 0.62, p);
    const sunCol = sampleRamp(SUNRISE_SUN, p);
    const L = this.lightCfg;
    this.sun.color.copy(sunCol);
    if (L) {
      this.sun.distance = L.sun.distance;
      this.sun.decay = L.sun.decay;
    }
    this.sun.intensity =
      (sunVis * (0.4 + level * 1.6) + pulse) * (L ? L.sun.gain : 1);

    this.sunOrb.material.color.copy(sunCol);
    this.sunOrb.material.opacity = sunVis;

    // The ceiling is a plain white surface (like the walls); the sun lights it
    // directly, so there is no separate sky-glow term to drive here.

    // Moon stays down; no lightning during the sunrise. The blue night accents
    // fade out as the day breaks.
    this.moon.intensity = 0;
    this.moonOrb.material.opacity = 0;
    this.flashIntensity = 0;
    this.flash.intensity = 0;
    this.nightLevel = ease(this.nightLevel, 0, dt, 1.0);
    this.setNightLights(this.nightLevel);
  }

  setNightLights(level) {
    const L = this.lightCfg;
    const intensity = level * 2.8 * (L ? L.night.gain : 1);
    for (const l of this.nightLights) {
      if (L) {
        l.color.set(L.night.color);
        l.distance = L.night.distance;
        l.decay = L.night.decay;
      }
      l.intensity = intensity;
    }
  }

  updateLightning(
    dt,
    storm,
    roomLightning,
    sky,
    frequency = 0.5,
    intensity = 0.7,
    speed = 0.4
  ) {
    // Fire any return strokes whose delay has elapsed (each jumps the flash up).
    for (let i = this.strokes.length - 1; i >= 0; i--) {
      const s = this.strokes[i];
      s.delay -= dt;
      if (s.delay <= 0) {
        this.flashIntensity = Math.max(this.flashIntensity, s.amp);
        this.strokes.splice(i, 1);
      }
    }
    // Decay each stroke; speed sets how snappy vs lingering it reads.
    this.flashIntensity = Math.max(
      0,
      this.flashIntensity - dt * (1.6 + speed * 5.0)
    );

    // No floors: frequency 0 = no strikes, intensity 0 = invisible strikes, so
    // low-on-both is essentially no lightning.
    const active =
      roomLightning && storm > 0.05 && frequency > 0.02 && intensity > 0.02;
    if (active) {
      this.nextFlashIn -= dt;
      if (this.nextFlashIn <= 0) {
        // Frequency (scaled by storm) sets the strike rate.
        const drive = clamp01(storm * frequency);
        const calmGap = 24; // seconds between strikes at very low frequency
        const stormGap = 1.5; // seconds between strikes at full frequency
        const gap = lerp(calmGap, stormGap, drive);
        this.nextFlashIn = gap * (0.55 + Math.random() * 0.9);
        this.queueFlash(intensity, speed);
        // Seed a fresh sweep: a random horizontal direction, starting beyond one
        // side of the room so the flash travels all the way across it.
        const ang = Math.random() * Math.PI * 2;
        this.flashDir.set(Math.cos(ang), 0, Math.sin(ang));
        this.flashOrigin.copy(this.flashDir).multiplyScalar(-ROOM_SIZE * 0.5);
        this.flashFront = 0;
      }
    } else {
      this.nextFlashIn = Math.max(this.nextFlashIn, 1.5);
      this.strokes.length = 0;
    }

    // Advance the wavefront and ride the flash light along it so the bright spot
    // sweeps across the room rather than lighting it all at once. Speed controls
    // how fast it crosses.
    this.flashFront += dt * (0.7 + speed * 4.5);
    const travel = this.flashFront * ROOM_SIZE;
    this.flash.position.set(
      this.flashOrigin.x + this.flashDir.x * travel,
      7.4,
      this.flashOrigin.z + this.flashDir.z * travel
    );

    const L = this.lightCfg;
    const base = L ? L.flash.color : 0xcfe2ff;
    if (L) {
      this.flash.distance = L.flash.distance;
      this.flash.decay = L.flash.decay;
    }
    this.flash.intensity = this.flashIntensity * 3.2 * (L ? L.flash.gain : 1);
    this.flash.color.copy(new THREE.Color(base).lerp(sky, 0.3));
  }

  // Build one flash as a train of return strokes: an optional faint stepped
  // leader, a bright main stroke, then a few dimmer trailing strokes at
  // irregular gaps. Times are in seconds from now; speed stretches the gaps.
  queueFlash(intensity, speed = 0.4) {
    const s = this.strokes;
    const g = 1 / (0.45 + speed);
    let t = 0;
    if (Math.random() < 0.7) {
      s.push({ delay: t, amp: (0.1 + 0.15 * Math.random()) * intensity });
      t += (0.06 + Math.random() * 0.1) * g;
      if (Math.random() < 0.5) {
        s.push({ delay: t, amp: (0.12 + 0.16 * Math.random()) * intensity });
        t += (0.07 + Math.random() * 0.12) * g;
      }
    }
    // bright main return stroke
    s.push({ delay: t, amp: (0.75 + 0.25 * Math.random()) * intensity });
    // a handful of dimmer, irregular return strokes
    const n = Math.floor(Math.random() * 4); // 0..3 extra
    for (let k = 0; k < n; k++) {
      t += (0.1 + Math.random() * 0.3) * g;
      s.push({ delay: t, amp: (0.3 + 0.45 * Math.random()) * intensity });
    }
  }
}
