/** The three choices a fan has for the next over, from low to high. */
export const BUCKETS = ['0-5', '6-10', '11+'] as const;
export type Bucket = (typeof BUCKETS)[number];

/** Which bucket the runs of a finished over belong to. Extras count too. */
export function bucketForRuns(runs: number): Bucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

/**
 * Points for one prediction:
 *   10 for the right bucket
 *    3 for the bucket next to it (one step up or one step down)
 *    0 for anything else
 */
export function pointsFor(picked: Bucket, actual: Bucket): number {
  const pickedPosition = BUCKETS.indexOf(picked);
  const actualPosition = BUCKETS.indexOf(actual);
  const distance = Math.abs(pickedPosition - actualPosition);
  if (distance === 0) return 10;
  if (distance === 1) return 3;
  return 0;
}
