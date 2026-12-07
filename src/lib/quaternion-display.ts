import type { Quaternion } from 'three';

/** Keep the controller on the model's rendered frame; skip visually unchanged poses. */
export function createQuaternionDisplaySync(
  initial: Quaternion,
  draw: (orientation: Quaternion) => void,
) {
  const displayed = initial.clone();
  return (orientation: Quaternion) => {
    if (1 - Math.abs(displayed.dot(orientation)) < 1e-10) return;
    draw(orientation);
    displayed.copy(orientation);
  };
}
