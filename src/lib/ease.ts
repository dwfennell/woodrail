/** Smoothstep on [0, 1]: 0 and 1 at the ends, level there, 0.5 halfway. Unclamped: outside [0, 1] it keeps going. */
export function smoothstep(u: number): number {
  return u * u * (3 - 2 * u);
}

/** `smoothstep` with `u` held to [0, 1] first (0 below, 1 above). */
export function smoothstepClamped(u: number): number {
  const x = Math.max(0, Math.min(1, u));
  return x * x * (3 - 2 * x);
}
