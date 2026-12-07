import { clamp } from './anik-glyphs';

export function boundedProjectIndex(index: number, direction: -1 | 1, count: number): number {
  if (count <= 0) return 0;
  return clamp(Math.round(index) + direction, 0, count - 1);
}
