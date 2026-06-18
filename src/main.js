import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

import { createPeople, updatePerson, computeSynchrony } from "./breathing.js";
import { Phases } from "./phases.js";
import { Panel } from "./panel.js";
import { buildRoom, STATIONS } from "./scene/room.js";
import { buildCloud, updateCloud } from "./scene/clouds.js";
import { Weather } from "./scene/weather.js";
import {
  createLightControls,
  LightsPanel,
  loadLightControls,
  saveLightControls,
} from "./lightsPanel.js";

// Build marker: if you do NOT see this line in the browser console, your browser
// is running a stale cached copy and you are not seeing the latest changes.
console.log(
  "%c[CloudWeatherSim] build: OMNI-SUN — sun is a PointLight (decay 0)",
  "color:#7fd4ff;font-weight:bold"
);

// ---- Renderer + camera ----
const canvas = document.getElementById("scene");
const stage = document.getElementById("stage");

const renderer = new THREE.WebGLRenderer({
  canvas,
  // MSAA mostly smooths hard edges; the cloud is a soft transparent volume and
  // the room edges are few, so the cost is not worth it on a low-power GPU.
  antialias: false,
  powerPreference: "low-power", // avoid forcing the hungry discrete GPU
});
// Cap the pixel ratio: on a Retina display a ratio of 2 renders 4x the pixels,
// which is the biggest single drain. 1.25 keeps the soft cloud acceptable for
// far less GPU work than the native 2x.
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.25));
// No light in the scene casts shadows, so the shadow map is pure overhead.
renderer.shadowMap.enabled = false;

const scene = new THREE.Scene();

const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 100);
camera.position.set(11, 8.5, 13);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.target.set(0, 2.4, 0);
controls.maxPolarAngle = Math.PI * 0.49; // stay above the floor
controls.minDistance = 5;
controls.maxDistance = 28;

function resize() {
  const w = stage.clientWidth;
  const h = stage.clientHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener("resize", resize);

// ---- World ----
const people = createPeople();
const room = buildRoom(scene);
const cloud = buildCloud(scene, STATIONS, people);
const weather = new Weather(scene, room.ceilingMat);

// User-tunable per-light controls (colour / intensity / radius / dropoff),
// shown in the left "Lights" panel. weather.js and clouds.js read these each
// frame and apply them on top of the scripted behaviour.
const lights = createLightControls();
// Load any saved panel state from lights.yaml before building the UI so the
// sliders/swatches start at the persisted values; edits are saved back below.
await loadLightControls(lights);
weather.lightCfg = lights;
new LightsPanel(document.getElementById("lights-list"), lights, () =>
  saveLightControls(lights)
);

// Shared, user-tunable storm parameters (the Lightning storm's own controls).
const storm = {
  stormFrequency: 0.55, // how often lightning strikes
  stormIntensity: 0.75, // how bright/strong each strike is
  stormSpeed: 0.3, // how fast each strike ripples across the room/cloud
};

// ---- UI ----
const phases = new Phases({
  nameEl: document.getElementById("phase-name"),
  descEl: document.getElementById("phase-desc"),
  prevBtn: document.getElementById("phase-prev"),
  nextBtn: document.getElementById("phase-next"),
  autoBtn: document.getElementById("phase-auto"),
});

const panel = new Panel({
  container: document.getElementById("lanes"),
  people,
  controls: storm,
  syncFill: document.getElementById("sync-fill"),
  syncValue: document.getElementById("sync-value"),
  syncRing: document.getElementById("sync-ring"),
  stormControls: document.getElementById("storm-controls"),
});

// Bottom progress bars. The storm bar shows during the Breathing phase (how far
// the storm has been calmed); the daylight bar shows during the final sunrise.
const stormBar = document.getElementById("storm-progress");
const stormFill = document.getElementById("storm-fill");
const stormPct = document.getElementById("storm-pct");
const dayBar = document.getElementById("daylight-progress");
const dayFill = document.getElementById("daylight-fill");
const dayPct = document.getElementById("daylight-pct");

// ---- Loop ----
const clock = new THREE.Clock();
let time = 0;

// Cap the frame rate. The breathing visuals are slow and smooth, so 30fps is
// plenty and roughly a third of the work versus an uncapped 90/120Hz display.
const TARGET_FPS = 30;
const FRAME_INTERVAL = 1 / TARGET_FPS;
let acc = 0;

// Pause the simulation entirely when the tab/window is hidden, so it stops
// burning power in the background.
let hidden = document.hidden;
document.addEventListener("visibilitychange", () => {
  hidden = document.hidden;
  if (!hidden) clock.getDelta(); // discard the long gap so we don't jump
});

function frame() {
  requestAnimationFrame(frame);

  if (hidden) return;

  // Throttle to TARGET_FPS: accumulate real time and only step+render once a
  // full frame interval has passed.
  acc += clock.getDelta();
  if (acc < FRAME_INTERVAL) return;
  const dt = Math.min(acc, 0.05);
  acc = 0;
  time += dt;

  // Advance each person's breath oscillator.
  let breathSum = 0;
  let countCount = 0;
  for (const p of people) {
    updatePerson(p, time);
    if (p.countsForSync) {
      breathSum += p.breath;
      countCount += 1;
    }
  }
  const avgBreath = countCount > 0 ? breathSum / countCount : 0.5;
  const sync = computeSynchrony(people);
  const synchrony = sync.R;

  const phase = phases.current;
  phases.update(dt);

  // Each cloud's LED forks fire according to the phase. In the Breathing phase
  // the accumulated calm (built from sustained synchrony) slows them; in the
  // storm they fire at full regardless of breath.
  const forkPressure =
    phase.cloudForks * (phase.forksCalmedBySync ? 1 - weather.calm : 1);

  // Individual layer: the one shared cloud carries a bulb per person (each
  // driven by that person's breath, scaled by how much breath the phase lets
  // through) plus shared lightning forks.
  updateCloud(cloud, people, dt, {
    breathInfluence: phase.cloudBreath,
    cloudTint: phase.cloudTint,
    forkPressure,
    lightningFrequency: storm.stormFrequency,
    lightningIntensity: storm.stormIntensity,
    lightningSpeed: storm.stormSpeed,
    lightControls: lights,
    // Base lighting for the volumetric cloud (it is a custom shader, so it is not
    // lit by the scene's moon/sun directly). Uses last frame's eased values.
    moon: weather.moonLevel,
    daylight: weather.sunrise,
  });

  // Relationship layer: synchrony drives the shared sky.
  weather.update(
    {
      synchrony,
      weatherGain: phase.weatherGain,
      baseStorm: phase.baseStorm,
      baseSky: phase.baseSky,
      baseGlow: phase.baseGlow,
      moonLevel: phase.moonLevel,
      allowSun: phase.allowSun,
      sunrise: phase.sunrise,
      calmsStorm: phase.calmsStorm,
      roomLightning: phase.roomLightning,
      ambient: phase.ambient,
      nightFill: phase.nightFill,
      avgBreath,
      stormFrequency: storm.stormFrequency,
      stormIntensity: storm.stormIntensity,
      stormSpeed: storm.stormSpeed,
    },
    dt,
    time
  );

  panel.update(time, sync);

  // Storm-calming bar: visible during the Breathing phase, tracking how far the
  // storm has been calmed (0% = full storm, 100% = calm).
  if (phase.calmsStorm) {
    stormBar.classList.add("visible");
    const pct = Math.round(weather.calm * 100);
    stormFill.style.width = `${pct}%`;
    stormPct.textContent = `${pct}%`;
  } else {
    stormBar.classList.remove("visible");
  }

  // Daylight completion bar: visible only in the sunrise phase, tracking the
  // accumulated progress from night (0%) to full daylight (100%).
  if (phase.sunrise) {
    dayBar.classList.add("visible");
    const pct = Math.round(weather.sunrise * 100);
    dayFill.style.width = `${pct}%`;
    dayPct.textContent = `${pct}%`;
  } else {
    dayBar.classList.remove("visible");
  }

  controls.update();
  renderer.render(scene, camera);
}

resize();
frame();
