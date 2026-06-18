// Right-side control panel. One lane per person showing a live, scrolling
// breath waveform. Dragging a waveform left/right shifts that person's phase
// (the alignment control). Rate and amplitude sliders shape each breath, and a
// synchrony meter at the top shows how aligned the room is.

const WINDOW_SECONDS = 12; // time span shown across a lane
const DRAG_SENSITIVITY = 0.012; // radians of phase per pixel dragged

const hex = (n) => "#" + n.toString(16).padStart(6, "0");

// Normalise a person's phase (radians, possibly out of range) to [0, 360).
function phaseDeg(person) {
  const tau = Math.PI * 2;
  const wrapped = ((person.phase % tau) + tau) % tau;
  return (wrapped * 180) / Math.PI;
}

// Pure breath sample for drawing (mirrors breathing.js, no side effects).
function sampleBreath(person, t) {
  const a = Math.PI * 2 * person.rateHz * t + person.phase;
  return 0.5 + 0.5 * person.amplitude * Math.sin(a);
}

export class Panel {
  constructor({
    container,
    people,
    controls,
    syncFill,
    syncValue,
    syncRing,
    stormControls,
  }) {
    this.people = people;
    this.controls = controls;
    this.syncFill = syncFill;
    this.syncValue = syncValue;
    this.syncRing = syncRing;
    this.ringCtx = syncRing ? syncRing.getContext("2d") : null;
    this.lanes = people.map((person) => this.buildLane(container, person));
    if (stormControls && controls) this.buildStormControls(stormControls);
  }

  buildStormControls(container) {
    const freq = this.buildSlider(
      "Frequency",
      0,
      1,
      0.01,
      this.controls.stormFrequency,
      (v) => {
        this.controls.stormFrequency = v;
      },
      (v) => `${Math.round(v * 100)}%`
    );
    const inten = this.buildSlider(
      "Intensity",
      0,
      1,
      0.01,
      this.controls.stormIntensity,
      (v) => {
        this.controls.stormIntensity = v;
      },
      (v) => `${Math.round(v * 100)}%`
    );
    const speed = this.buildSlider(
      "Speed",
      0,
      1,
      0.01,
      this.controls.stormSpeed,
      (v) => {
        this.controls.stormSpeed = v;
      },
      (v) => `${Math.round(v * 100)}%`
    );
    container.append(...freq.nodes, ...inten.nodes, ...speed.nodes);
  }

  buildLane(container, person) {
    const colorCss = hex(person.color);

    const lane = document.createElement("div");
    lane.className = "lane";

    // Header: swatch, name, enable toggle.
    const head = document.createElement("div");
    head.className = "lane-head";

    const swatch = document.createElement("span");
    swatch.className = "lane-swatch";
    swatch.style.background = colorCss;

    const name = document.createElement("span");
    name.className = "lane-name";
    name.textContent = person.name;

    const enableWrap = document.createElement("label");
    enableWrap.className = "lane-enable";
    enableWrap.title = "Count this person toward room synchrony";
    const enable = document.createElement("input");
    enable.type = "checkbox";
    enable.checked = person.countsForSync;
    enableWrap.appendChild(enable);
    enableWrap.appendChild(document.createTextNode("counts"));

    head.append(swatch, name, enableWrap);

    // Waveform canvas.
    const canvas = document.createElement("canvas");
    canvas.className = "lane-wave";
    const ctx = canvas.getContext("2d");

    // Sliders: rate + amplitude.
    const sliders = document.createElement("div");
    sliders.className = "lane-sliders";

    // Rate is set directly in breaths-per-minute. The range spans slow, relaxed
    // breathing (5 bpm) up to the brisk end of a normal resting rate (20 bpm).
    const rateRow = this.buildSlider(
      "Rate",
      5,
      20,
      1,
      Math.round(person.rateHz * 60),
      (v) => {
        person.rateHz = v / 60;
      },
      (v) => `${Math.round(v)} bpm`
    );
    const ampRow = this.buildSlider(
      "Depth",
      0.2,
      1.0,
      0.01,
      person.amplitude,
      (v) => {
        person.amplitude = v;
      },
      (v) => `${Math.round(v * 100)}%`
    );
    // Phase slider: the direct alignment control. 0-360 degrees -> radians.
    const phaseRow = this.buildSlider(
      "Phase",
      0,
      360,
      1,
      phaseDeg(person),
      (v) => {
        person.phase = (v * Math.PI) / 180;
      },
      (v) => `${Math.round(v)}\u00b0`
    );

    sliders.append(...rateRow.nodes, ...ampRow.nodes, ...phaseRow.nodes);

    lane.append(head, canvas, sliders);
    container.appendChild(lane);

    // "Counts toward sync" toggle. The cloud keeps breathing either way; this
    // only includes/excludes the person from the room synchrony calculation.
    enable.addEventListener("change", () => {
      person.countsForSync = enable.checked;
      lane.classList.toggle("excluded", !person.countsForSync);
    });

    // Drag-to-shift-phase (keeps the phase slider in step via update()).
    this.attachPhaseDrag(canvas, person, phaseRow);

    return { person, lane, canvas, ctx, phaseRow };
  }

  buildSlider(label, min, max, step, value, onInput, format) {
    const lab = document.createElement("label");
    lab.textContent = label;
    const input = document.createElement("input");
    input.type = "range";
    input.min = min;
    input.max = max;
    input.step = step;
    input.value = value;
    const val = document.createElement("span");
    val.className = "val";
    val.textContent = format(value);
    input.addEventListener("input", () => {
      const v = parseFloat(input.value);
      onInput(v);
      val.textContent = format(v);
    });
    // Lets other controls (e.g. waveform drag) reflect their value here.
    const set = (v) => {
      input.value = v;
      val.textContent = format(v);
    };
    return { nodes: [lab, input, val], input, set };
  }

  attachPhaseDrag(canvas, person, phaseRow) {
    let dragging = false;
    let lastX = 0;

    const down = (e) => {
      dragging = true;
      lastX = e.clientX;
      canvas.setPointerCapture(e.pointerId);
      e.preventDefault();
    };
    const move = (e) => {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      lastX = e.clientX;
      // Drag right -> waveform shifts right (delay) -> phase decreases.
      person.phase -= dx * DRAG_SENSITIVITY;
      if (phaseRow) phaseRow.set(Math.round(phaseDeg(person)));
    };
    const up = (e) => {
      dragging = false;
      try {
        canvas.releasePointerCapture(e.pointerId);
      } catch (_) {}
    };

    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointercancel", up);
  }

  // Keep canvas backing store matched to its display size.
  resizeCanvas(canvas, ctx) {
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    return { w, h };
  }

  drawLane({ person, canvas, ctx }, time) {
    const { w, h } = this.resizeCanvas(canvas, ctx);
    ctx.clearRect(0, 0, w, h);

    // Midline.
    ctx.strokeStyle = "rgba(255,255,255,0.08)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, h / 2);
    ctx.lineTo(w, h / 2);
    ctx.stroke();

    const colorCss = hex(person.color);
    const dim = false; // the cloud always breathes; the whole lane dims if excluded

    // Plot breath over the window; right edge = now.
    ctx.beginPath();
    const samples = Math.max(48, Math.floor(w));
    for (let i = 0; i <= samples; i++) {
      const frac = i / samples; // 0 (left/past) .. 1 (right/now)
      const t = time - (1 - frac) * WINDOW_SECONDS;
      const b = sampleBreath(person, t);
      const x = frac * w;
      const y = h - 4 - b * (h - 8);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = dim ? "rgba(120,130,150,0.4)" : colorCss;
    ctx.lineWidth = 2;
    ctx.stroke();

    // "Now" marker dot at the right edge.
    const bNow = sampleBreath(person, time);
    const yNow = h - 4 - bNow * (h - 8);
    ctx.beginPath();
    ctx.arc(w - 3, yNow, 3, 0, Math.PI * 2);
    ctx.fillStyle = dim ? "rgba(120,130,150,0.5)" : colorCss;
    ctx.fill();
  }

  setSynchrony(R) {
    const pct = Math.round(R * 100);
    this.syncFill.style.width = `${pct}%`;
    this.syncValue.textContent = `${pct}%`;
  }

  // Draw the phase ring: each counting person as a dot on a unit circle at
  // their current breath angle, plus the resultant vector (length = R). A tight
  // cluster with a long arrow = high synchrony; scattered dots = low.
  drawRing(sync) {
    const canvas = this.syncRing;
    const ctx = this.ringCtx;
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    const cx = w / 2;
    const cy = h / 2;
    const r = Math.min(w, h) / 2 - 12;
    ctx.clearRect(0, 0, w, h);

    // Ring.
    ctx.strokeStyle = "rgba(255,255,255,0.12)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();

    // Resultant vector (combined rhythm).
    if (sync.n > 0) {
      const ang = -sync.meanAngle; // canvas y is down; negate for natural look
      const vx = cx + Math.cos(ang) * r * sync.R;
      const vy = cy + Math.sin(ang) * r * sync.R;
      ctx.strokeStyle = `rgba(120,160,255,${0.35 + sync.R * 0.55})`;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(vx, vy);
      ctx.stroke();
      ctx.fillStyle = "rgba(150,180,255,0.9)";
      ctx.beginPath();
      ctx.arc(vx, vy, 3, 0, Math.PI * 2);
      ctx.fill();
    }

    // Person dots.
    for (const person of this.people) {
      const ang = -person.angle;
      const x = cx + Math.cos(ang) * r;
      const y = cy + Math.sin(ang) * r;
      const counts = person.countsForSync;
      ctx.beginPath();
      ctx.arc(x, y, counts ? 5 : 4, 0, Math.PI * 2);
      ctx.fillStyle = counts ? hex(person.color) : "rgba(110,120,140,0.5)";
      ctx.fill();
      if (counts) {
        ctx.strokeStyle = "rgba(255,255,255,0.5)";
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }
  }

  update(time, sync) {
    for (const lane of this.lanes) {
      this.drawLane(lane, time);
      // Keep the phase slider showing the true phase (e.g. after a waveform
      // drag), but don't fight the user while they hold that slider.
      if (lane.phaseRow && document.activeElement !== lane.phaseRow.input) {
        lane.phaseRow.set(Math.round(phaseDeg(lane.person)));
      }
    }
    this.setSynchrony(sync.R);
    this.drawRing(sync);
  }
}
