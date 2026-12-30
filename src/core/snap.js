// Snaps a moving box to the edges and centers of other boxes.
const stops = (start, length) => [start, start + length / 2, start + length];

function best(moving, targets, threshold) {
  let found = null;
  for (const t of targets) {
    for (const m of moving) {
      const delta = t - m;
      if (Math.abs(delta) <= threshold && (!found || Math.abs(delta) < Math.abs(found.delta))) {
        found = { delta, at: t };
      }
    }
  }
  return found;
}

export function snapBox(box, others, threshold) {
  const x = best(
    stops(box.x, box.w),
    others.flatMap((o) => stops(o.x, o.w)),
    threshold,
  );
  const y = best(
    stops(box.y, box.h),
    others.flatMap((o) => stops(o.y, o.h)),
    threshold,
  );
  return {
    dx: x?.delta ?? 0,
    dy: y?.delta ?? 0,
    guideX: x?.at ?? null,
    guideY: y?.at ?? null,
  };
}
