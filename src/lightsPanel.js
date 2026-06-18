// Left-side "Lights" panel. Lists every controllable light/group in the scene
// and exposes live controls for colour, intensity, radius (PointLight.distance)
// and dropoff (PointLight.decay). The values live in a shared controls object
// that weather.js and clouds.js read each frame, so edits apply immediately and
// ride on top of the lights' scripted (breath/phase-driven) behaviour.
//
// The control values are persisted to lights.yaml on the dev server (see
// serve.py): loaded once on startup and saved (debounced) on every edit.

import yaml from "js-yaml";

// Where the dev server reads/writes the saved panel state.
const LIGHTS_URL = "/lights.yaml";

// Merge any saved values from lights.yaml into the live controls object. Missing
// file / a server without the save endpoint just leaves the defaults in place.
export async function loadLightControls(controls) {
  try {
    const res = await fetch(LIGHTS_URL, { cache: "no-store" });
    if (!res.ok) return controls;
    const data = yaml.load(await res.text());
    if (data && typeof data === "object") {
      for (const key of Object.keys(controls)) {
        if (data[key] && typeof data[key] === "object") {
          Object.assign(controls[key], data[key]);
        }
      }
    }
  } catch (err) {
    // No saved file yet, or the plain static server has no save endpoint - the
    // panel simply starts from its defaults.
  }
  return controls;
}

// Persist the current controls to lights.yaml. Debounced so dragging a slider
// does not fire a request every frame.
let saveTimer = null;
export function saveLightControls(controls) {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const body = yaml.dump(controls, { sortKeys: false });
    fetch(LIGHTS_URL, {
      method: "POST",
      headers: { "Content-Type": "text/yaml" },
      body,
    }).catch(() => {
      // Saving is best-effort; ignore failures (e.g. static-only server).
    });
  }, 300);
}

// Default values mirror the lights as built in weather.js / clouds.js so the
// panel starts in sync with the scene.
export function createLightControls() {
  return {
    moon: { color: "#c2d4ff", gain: 1, distance: 60, decay: 0.9, emission: 1 },
    night: { color: "#1f4ec0", gain: 1, distance: 24, decay: 1.5 },
    sun: { color: "#fff6ec", gain: 1, distance: 80, decay: 0.0 },
    flash: { color: "#cfe2ff", gain: 1, distance: 40, decay: 1.0 },
    fork: { color: "#dceaff", gain: 1, distance: 18, decay: 1.5 },
    bulbs: { gain: 1, distance: 12, decay: 1.3 },
  };
}

// UI metadata: order, labels, and which controls each light supports.
// hasColor: a single colour swatch (skipped for the per-person breath bulbs).
// hasRange: radius + dropoff (PointLight.distance / decay).
// hasEmission: brightness of the visible orb/disc itself (only the moon has one).
const META = [
  { id: "moon", label: "Moon", hasColor: true, hasRange: true, hasEmission: true },
  { id: "night", label: "Night accents", hasColor: true, hasRange: true },
  { id: "sun", label: "Sun", hasColor: true, hasRange: true },
  { id: "flash", label: "Lightning flash", hasColor: true, hasRange: true },
  { id: "fork", label: "Cloud forks", hasColor: true, hasRange: true },
  { id: "bulbs", label: "Breath bulbs", hasColor: false, hasRange: true },
];

export class LightsPanel {
  constructor(container, controls, onChange) {
    this.controls = controls;
    this.onChange = onChange;
    META.forEach((m, i) => {
      if (i > 0) {
        const hr = document.createElement("hr");
        hr.className = "light-sep";
        container.appendChild(hr);
      }
      this.buildGroup(container, m);
    });
  }

  buildGroup(container, m) {
    const cfg = this.controls[m.id];

    const group = document.createElement("div");
    group.className = "light-group";

    const head = document.createElement("div");
    head.className = "light-head";

    const name = document.createElement("span");
    name.className = "light-name";
    name.textContent = m.label;
    head.appendChild(name);

    if (m.hasColor) {
      const color = document.createElement("input");
      color.type = "color";
      color.className = "light-color";
      color.value = cfg.color;
      color.title = "Colour";
      color.addEventListener("input", () => {
        cfg.color = color.value;
        if (this.onChange) this.onChange();
      });
      head.appendChild(color);
    }

    group.appendChild(head);

    this.addParam(
      group,
      "Intensity",
      0,
      3,
      0.05,
      cfg.gain,
      (v) => (cfg.gain = v),
      (v) => `${Math.round(v * 100)}%`
    );
    if (m.hasEmission) {
      this.addParam(
        group,
        "Emission",
        0,
        1,
        0.01,
        cfg.emission,
        (v) => (cfg.emission = v),
        (v) => `${Math.round(v * 100)}%`
      );
    }
    if (m.hasRange) {
      this.addParam(
        group,
        "Radius",
        1,
        80,
        1,
        cfg.distance,
        (v) => (cfg.distance = v),
        (v) => `${Math.round(v)}`
      );
      this.addParam(
        group,
        "Dropoff",
        0,
        4,
        0.05,
        cfg.decay,
        (v) => (cfg.decay = v),
        (v) => v.toFixed(2)
      );
    }

    container.appendChild(group);
  }

  // One parameter, stacked vertically: a [label .... value] line with the
  // slider full-width beneath it, so the whole panel stays narrow.
  addParam(group, label, min, max, step, value, onInput, format) {
    const wrap = document.createElement("div");
    wrap.className = "param";

    const top = document.createElement("div");
    top.className = "param-top";
    const lab = document.createElement("label");
    lab.textContent = label;
    const val = document.createElement("span");
    val.className = "val";
    val.textContent = format(value);
    top.append(lab, val);

    const input = document.createElement("input");
    input.type = "range";
    input.min = min;
    input.max = max;
    input.step = step;
    input.value = value;
    input.addEventListener("input", () => {
      const v = parseFloat(input.value);
      onInput(v);
      val.textContent = format(v);
      if (this.onChange) this.onChange();
    });

    wrap.append(top, input);
    group.appendChild(wrap);
  }
}
