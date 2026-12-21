/**
 * Seeded PRNG (mulberry32) for the lab simulation. Kept inside `lab/` so the simulation does not
 * depend on the hero visual's modules; the sequence is identical to the one the engine always used.
 */
export function rand(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
