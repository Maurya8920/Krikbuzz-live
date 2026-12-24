import { describe, expect, it } from 'vitest';
import { bucketForRuns, pointsFor } from '../src/scoring.js';

describe('bucketForRuns', () => {
  it.each([[0, '0-5'], [5, '0-5'], [6, '6-10'], [10, '6-10'], [11, '11+'], [36, '11+']] as const)(
    '%i runs is %s',
    (runs, bucket) => expect(bucketForRuns(runs)).toBe(bucket),
  );
});

describe('pointsFor', () => {
  it('gives 10 for the right bucket', () => {
    expect(pointsFor('0-5', '0-5')).toBe(10);
    expect(pointsFor('6-10', '6-10')).toBe(10);
    expect(pointsFor('11+', '11+')).toBe(10);
  });
  it('gives 3 for the bucket next to it', () => {
    expect(pointsFor('0-5', '6-10')).toBe(3);
    expect(pointsFor('11+', '6-10')).toBe(3);
    expect(pointsFor('6-10', '0-5')).toBe(3);
    expect(pointsFor('6-10', '11+')).toBe(3);
  });
  it('gives 0 when the pick is two steps away', () => {
    expect(pointsFor('0-5', '11+')).toBe(0);
    expect(pointsFor('11+', '0-5')).toBe(0);
  });
});
