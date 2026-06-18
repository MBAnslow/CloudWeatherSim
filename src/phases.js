// Phase state machine. Four phases move the room from stormy twilight to shared
// daylight. Each phase exposes target parameters that weather.js eases toward:
//
//   weatherGain     - how much room synchrony is allowed to clear the storm
//   baseStorm       - baseline storminess before synchrony is applied
//   baseSky         - sky colour before any synchrony clearing (per phase)
//   baseGlow        - baseline room light level before synchrony (0..1)
//   moonLevel       - brightness of the moon (the Entry light source) 0..1
//   cloudBreath     - how much the breath drives each cloud's bulb (0..1)
//   cloudTint       - how much personal colour the bulb carries (1) vs being
//                     bleached white for daylight clouds (0)
//   cloudForks      - base activity of each cloud's LED-strip lightning (0..1)
//   forksCalmedBySync - if true, rising synchrony reduces the cloud forks
//   calmsStorm      - if true, sustained synchrony fills a storm-calming meter
//                     that gradually clears the storm (and drains when apart)
//   allowSun        - whether the warm "sun" reward can appear at high sync
//   sunrise         - if true, this phase runs the full night->day sunrise ramp
//   roomLightning   - whether room-wide distant lightning can fire
//   ambient         - baseline ambient fill (sets the overall darkness)
//
// Phases can be stepped manually (prev/next) or advanced automatically (Auto).

export const PHASES = [
  {
    id: "entry",
    name: "Entry",
    desc: "Deep blue night fills the room, lit by a soft moon. The cloud above is lit only from the moon. Settle onto a bean bag and look up.",
    weatherGain: 0.0,
    baseStorm: 0.0,
    baseSky: 0x33466f, // deep moonlit night blue
    baseGlow: 0.3, // dim fill; the room reads as dark blue night
    moonLevel: 1.0, // the moon is up, lighting the clouds from above
    nightFill: 0.9, // strong blue night accents around the room
    cloudBreath: 0.0, // breath does not affect the clouds yet
    cloudTint: 1.0,
    cloudForks: 0.0, // no lightning in the clouds yet
    forksCalmedBySync: false,
    allowSun: false,
    roomLightning: false,
    ambient: 0.2,
    autoDuration: 14,
  },
  {
    id: "lightning",
    name: "Lightning storm",
    desc: "The moon sets and a storm rolls in. Lightning flashes the cloud and its LED strips crackle with forks - still no breath.",
    weatherGain: 0.1,
    baseStorm: 1.0,
    baseSky: 0x0a1730, // deep stormy blue
    baseGlow: 0.12,
    moonLevel: 0.0, // moon turns off for the storm
    nightFill: 0.4, // faint blue night accents under the storm
    cloudBreath: 0.0, // no breath lighting during the storm
    cloudTint: 1.0,
    cloudForks: 1.0, // strips flicker with forks; the cloud flickers
    forksCalmedBySync: false,
    allowSun: false,
    roomLightning: true, // dramatic room-wide storm (tunable via controls)
    ambient: 0.1,
    autoDuration: 16,
  },
  {
    id: "breathing",
    name: "Breathing",
    desc: "Now your breath begins to count. Breathe together: rising synchrony gradually slows both the cloud's forks and the storm overhead.",
    weatherGain: 1.0,
    baseStorm: 0.9,
    baseSky: 0x12203c,
    baseGlow: 0.18,
    moonLevel: 0.0,
    nightFill: 0.45, // blue night accents fade as the storm calms
    cloudBreath: 1.0, // breath now drives each cloud's bulb
    cloudTint: 1.0, // each cloud carries its person's colour
    cloudForks: 1.0, // forks still fire...
    forksCalmedBySync: true, // ...but synchrony calms them
    calmsStorm: true, // sustained synchrony fills the storm-calming progress
    allowSun: false,
    roomLightning: true, // the global storm continues, also calmed by sync
    ambient: 0.14,
    autoDuration: 30,
  },
  {
    id: "daylight",
    name: "Daylight rising",
    desc: "From the black of night, breathing together raises a slow sunrise - deep blue, then warm orange, up to a full daytime sky. The clouds turn white and each bulb breathes with its person.",
    weatherGain: 1.0,
    baseStorm: 0.0,
    baseSky: 0x01030a, // night black; the sunrise ramp takes over from here
    baseGlow: 0.6,
    moonLevel: 0.0,
    cloudBreath: 1.0,
    cloudTint: 0.0, // clouds are white in daylight, not personally tinted
    cloudForks: 0.0, // no more lightning
    forksCalmedBySync: false,
    allowSun: false, // the sunrise ramp owns the sun in this phase
    sunrise: true, // night -> blue -> orange -> full daytime, driven by sync
    roomLightning: false,
    ambient: 0.42,
    autoDuration: 0, // last phase: no auto-advance
  },
];

export class Phases {
  constructor({ nameEl, descEl, prevBtn, nextBtn, autoBtn }) {
    this.index = 0;
    this.auto = false;
    this.autoTimer = 0;
    this.els = { nameEl, descEl, prevBtn, nextBtn, autoBtn };

    prevBtn.addEventListener("click", () => this.prev());
    nextBtn.addEventListener("click", () => this.next());
    autoBtn.addEventListener("click", () => this.toggleAuto());

    this.render();
  }

  get current() {
    return PHASES[this.index];
  }

  next() {
    if (this.index < PHASES.length - 1) {
      this.index += 1;
      this.autoTimer = 0;
      this.render();
    } else if (this.auto) {
      // Loop back to the start when auto-advancing past the end.
      this.index = 0;
      this.autoTimer = 0;
      this.render();
    }
  }

  prev() {
    if (this.index > 0) {
      this.index -= 1;
      this.autoTimer = 0;
      this.render();
    }
  }

  toggleAuto() {
    this.auto = !this.auto;
    this.autoTimer = 0;
    this.els.autoBtn.classList.toggle("active", this.auto);
  }

  update(dt) {
    if (!this.auto) return;
    const dur = this.current.autoDuration;
    if (dur <= 0) return; // don't auto-advance past the final phase
    this.autoTimer += dt;
    if (this.autoTimer >= dur) {
      this.autoTimer = 0;
      this.next();
    }
  }

  render() {
    this.els.nameEl.textContent = this.current.name;
    this.els.descEl.textContent = this.current.desc;
    this.els.prevBtn.disabled = this.index === 0;
    this.els.nextBtn.disabled = this.index === PHASES.length - 1 && !this.auto;
  }
}
