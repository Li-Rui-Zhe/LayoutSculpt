// Repeated clicks cycle through distinct objects, not their individual mesh faces.
export function sameTarget(a, b) {
  return !!a && !!b && a.type === b.type && a.index === b.index;
}

export function createPickCycle() {
  let last;
  const pick = (targets, point, selected) => {
    const unique = new Map();
    for (const target of targets) {
      if (target) unique.set(target.type + ":" + target.index, target);
    }
    const items = [...unique.values()];
    const stack = [...unique.keys()].join(",");
    const { clientX: x, clientY: y, timeStamp: time } = point;
    const repeat =
      last &&
      sameTarget(last.target, selected) &&
      stack === last.stack &&
      time - last.time < 1400 &&
      Math.hypot(x - last.x, y - last.y) <= 6;
    const index = repeat && items.length ? (last.index + 1) % items.length : 0;
    const target = items[index] ?? null;
    last = target && { x, y, time, stack, index, target };
    return target;
  };
  // A cycled item may be underneath the top hit. Only prefer it at that spot.
  pick.preferSelected = (point, selected) =>
    !!last &&
    last.index > 0 &&
    sameTarget(last.target, selected) &&
    Math.hypot(point.clientX - last.x, point.clientY - last.y) <= 6;
  return pick;
}
