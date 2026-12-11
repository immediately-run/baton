export const fixedBackoff = (seconds) => ({ first_s: seconds, factor: 1, cap_s: seconds });

/** A one-based step. The cap bounds the nominal delay; jitter applies afterward (R-BTN-122). */
export function backoffMs({ first_s, factor, cap_s }, step, sample) {
  const nominal = first_s === 0 ? 0 : Math.min(cap_s, first_s * factor ** (step - 1));
  return Math.round(nominal * 1000 * (0.9 + 0.2 * sample));
}
