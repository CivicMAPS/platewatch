/**
 * Map pins keep a 44 px touch target, so the targets of nearby scans overlap and the pin drawn last
 * would take every tap in the overlap. A tap opens the pin whose dot is nearest to it instead; pins
 * at the same position keep the first drawn.
 */
export function nearestPin(pins: readonly { id: string; x: number; y: number }[], x: number, y: number): string | undefined {
  let best: string | undefined;
  let bestDistance = Infinity;
  for (const pin of pins) {
    const distance = (pin.x - x) ** 2 + (pin.y - y) ** 2;
    if (distance < bestDistance) {
      best = pin.id;
      bestDistance = distance;
    }
  }
  return best;
}
