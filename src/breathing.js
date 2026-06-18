// Breath oscillator model for four people + room synchrony.
//
// Each person is a sine oscillator with its own rate, amplitude and phase.
// The breath signal is normalised to [0, 1]:
//
//   b_i(t) = 0.5 + 0.5 * amp * sin(2*pi*rate*t + phase)
//
// where 1 = fully filled (peak inhale) and 0 = fully released (peak exhale).
//
// Room synchrony is the Kuramoto order parameter R = |mean(e^{i*theta_i})|
// over the four phase angles theta_i = 2*pi*rate_i*t + phase_i, taken over the
// counting people only. R is in [0, 1]: 0 = scattered, 1 = perfectly locked.

const TAU = Math.PI * 2;

export const PERSON_TINTS = [
  { name: "Person A", color: 0x7fd4ff },
  { name: "Person B", color: 0xffb27f },
  { name: "Person C", color: 0xb59bff },
  { name: "Person D", color: 0x8fffc4 },
];

// Convert breaths-per-minute to the oscillator's rate in Hz (breaths/second).
const bpm = (n) => n / 60;

export function createPeople() {
  // Resting respiratory rates for sedentary adults lying down are roughly
  // 10-16 breaths/min; relaxed/settled people drift toward the slower end.
  // These start with a mild spread (and offset phases) so the room reads as
  // out-of-sync on load, but every rate is a believable resting breath.
  const seeds = [
    { rateHz: bpm(11), amplitude: 1.0, phase: 0.0 },
    { rateHz: bpm(13), amplitude: 0.9, phase: Math.PI * 0.7 },
    { rateHz: bpm(9), amplitude: 1.0, phase: Math.PI * 1.3 },
    { rateHz: bpm(14), amplitude: 0.85, phase: Math.PI * 0.4 },
  ];

  return seeds.map((seed, i) => ({
    index: i,
    name: PERSON_TINTS[i].name,
    color: PERSON_TINTS[i].color,
    rateHz: seed.rateHz, // breaths per second
    amplitude: seed.amplitude, // 0..1 depth of breath
    phase: seed.phase, // radians, user-adjustable offset
    // Whether this person feeds the room synchrony calculation. Their cloud
    // always breathes regardless; this only controls the shared "sky" layer.
    countsForSync: true,
    // Live, updated each frame:
    angle: seed.phase, // current oscillator angle (radians)
    breath: 0.5, // normalised breath value 0..1
    velocity: 0, // d(breath)/dt sign indicator (+ inhaling, - exhaling)
  }));
}

// Advance a person's oscillator and compute its normalised breath value.
export function updatePerson(person, t) {
  const angle = TAU * person.rateHz * t + person.phase;
  const s = Math.sin(angle);
  const breath = 0.5 + 0.5 * person.amplitude * s;
  // cos gives the derivative direction (filling vs releasing).
  person.velocity = Math.cos(angle) * person.rateHz;
  person.angle = angle;
  person.breath = breath;
  return breath;
}

// Kuramoto order parameter over the phase angles of people who count toward
// synchrony. Returns { R, meanAngle, n } so the UI can also draw the result.
export function computeSynchrony(people) {
  let sumX = 0;
  let sumY = 0;
  let n = 0;
  for (const p of people) {
    if (!p.countsForSync) continue;
    sumX += Math.cos(p.angle);
    sumY += Math.sin(p.angle);
    n += 1;
  }
  if (n === 0) return { R: 0, meanAngle: 0, n: 0 };
  return {
    R: Math.hypot(sumX, sumY) / n,
    meanAngle: Math.atan2(sumY, sumX),
    n,
  };
}

export { TAU };
