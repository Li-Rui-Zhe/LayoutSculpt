import gaussian from "../../i18n/gaussian.json" with { type: "json" };
function reconstructionError(code) {
  const error = new Error(gaussian[code].zh);
  error.code = code;
  return error;
}
// Visual hull of a centred, evenly spaced turntable capture.
// Intersect silhouettes, then fit oriented surface Gaussians and sample only visible views.
const median = (values) =>
  values.sort((a, b) => a - b)[Math.floor(values.length / 2)];

function silhouette(frame, contrast) {
  const { width: w, height: h, data } = frame,
    total = w * h;
  const borders = [[], [], []];
  let transparent = 0;
  for (let i = 0; i < total; i++) {
    if (data[i * 4 + 3] < 64) transparent++;
    const x = i % w,
      y = Math.floor(i / w);
    if (
      (x === 0 || x === w - 1 || y === 0 || y === h - 1) &&
      data[i * 4 + 3] > 128
    )
      for (let c = 0; c < 3; c++) borders[c].push(data[i * 4 + c]);
  }
  const hasAlpha = transparent > 0.03 * total;
  const bg = borders.map((a) => (a.length ? median(a) : 0));
  const mask = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    const b = i * 4;
    const distance = Math.max(...bg.map((v, c) => Math.abs(data[b + c] - v)));
    mask[i] = hasAlpha
      ? Number(data[b + 3] >= 128)
      : Number(distance > contrast && data[b + 3] >= 128);
  }
  // Isolate the largest connected subject and keep interior holes between e.g. chair legs.
  const queue = new Int32Array(total);
  let largest = new Int32Array(0);
  for (let i = 0; i < total; i++) {
    if (mask[i] !== 1) continue;
    let end = 1;
    queue[0] = i;
    mask[i] = 2;
    for (let k = 0; k < end; k++) {
      const p = queue[k],
        x = p % w;
      for (const n of [x ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) {
        if (n >= 0 && n < total && mask[n] === 1) {
          mask[n] = 2;
          queue[end++] = n;
        }
      }
    }
    if (end > largest.length) largest = queue.slice(0, end);
  }
  if (largest.length < total * 0.025 || largest.length > total * 0.88)
    return null;
  let left = w,
    right = 0,
    top = h,
    bottom = 0;
  mask.fill(0);
  for (const p of largest) {
    mask[p] = 1;
    const x = p % w,
      y = Math.floor(p / w);
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  return {
    width: w,
    height: h,
    data,
    mask,
    whiteBackdrop:
      !hasAlpha &&
      borders.every(
        (channel) => channel[0] >= 235 && channel.at(-1) - channel[0] <= 8,
      ),
    touchesEdge: left === 0 || right === w - 1 || top === 0 || bottom === h - 1,
    cx: (left + right) / 2,
    cy: (top + bottom) / 2,
    span: Math.max(right - left, bottom - top) / h,
  };
}

export function reconstruct(
  frames,
  { clockwise = null, elevation = null, strategy = "default" } = {},
  progress = () => {},
) {
  if (frames.length < 8 || frames.length > 48)
    throw reconstructionError("use8To48DistinctAngles");
  let views = frames.map((frame) => silhouette(frame, 31));
  if (views.some((v) => !v))
    throw reconstructionError("cannotIsolateTheFurnitureKeepThe");
  if (views.filter((v) => v.touchesEdge).length > views.length / 4)
    throw reconstructionError("theSubjectTouchesTheEdgesIn");
  // Identical stills have no angular evidence; a turntable of a symmetric item can still change in colour.
  let change = 0;
  for (let i = 1; i < views.length; i++) {
    const a = views[i - 1],
      b = views[i];
    let diff = 0,
      count = 0;
    for (let y = 0; y < 24; y++)
      for (let x = 0; x < 24; x++) {
        const pixel = (v) =>
          4 *
          (Math.floor(((y + 0.5) * v.height) / 24) * v.width +
            Math.floor(((x + 0.5) * v.width) / 24));
        const pa = pixel(a),
          pb = pixel(b);
        if (!a.mask[pa / 4] && !b.mask[pb / 4]) continue;
        for (let c = 0; c < 3; c++)
          diff += Math.abs(a.data[pa + c] - b.data[pb + c]);
        count += 3;
      }
    change += diff / Math.max(count, 1);
  }
  if (change / (views.length - 1) < 1.2)
    throw reconstructionError("viewsAreTooSimilarCaptureA");
  centreViews(views);
  let direction = clockwise,
    angle = elevation;
  if (direction == null || angle == null) {
    let best = Infinity;
    for (const candidate of clockwise == null ? [false, true] : [clockwise]) {
      for (const pitch of elevation == null ? [0, 12, 24] : [elevation]) {
        const hull = buildHull(views, candidate, pitch, 36);
        const score = appearanceError(views, hull);
        if (score < best) {
          best = score;
          direction = candidate;
          angle = pitch;
        }
      }
    }
  }
  let n = strategy === "default" ? 88 : 144;
  let hull = buildHull(views, direction, angle, n, progress, strategy);
  // On white studio backgrounds a pale surface can merge into the backdrop.
  // Accept a softer mask only if the whole orbit supports the recovered shape.
  if (
    usableHull(hull) &&
    hull.agreement < 0.86 &&
    views.every((v) => v.whiteBackdrop)
  ) {
    const pale = frames.map((frame) => silhouette(frame, 16));
    if (pale.every((view) => view && !view.touchesEdge)) {
      centreViews(pale);
      const alternative = buildHull(
        pale,
        direction,
        angle,
        n,
        undefined,
        strategy,
      );
      if (
        usableHull(alternative) &&
        alternative.agreement >= hull.agreement + 0.08
      ) {
        hull = alternative;
        views = pale;
      }
    }
  }
  if (!usableHull(hull)) {
    const camera = recoverCamera(views, clockwise, elevation);
    if (camera) {
      n = Math.max(n, 128);
      hull = buildHull(
        views,
        camera.direction,
        camera.pitch,
        n,
        () => {},
        strategy,
        camera.distance,
      );
    }
  }
  if (!usableHull(hull))
    throw reconstructionError("theSilhouetteDiffersFromThePhotos");
  return colourSurface(views, hull, n, progress, strategy);
}

function centreViews(views) {
  // Opposite silhouettes mirror across the turntable axis. Recentring each
  // silhouette separately would shorten asymmetric features such as chair arms.
  const centres = views.map((v) => [v.cx / v.width, v.cy / v.height]);
  for (let i = 0; i < views.length; i++) {
    const opposite = (i + views.length / 2) % views.length;
    const a = centres[Math.floor(opposite)],
      b = centres[Math.ceil(opposite) % views.length];
    views[i].cx = (views[i].width * (centres[i][0] + (a[0] + b[0]) / 2)) / 2;
    views[i].cy = (views[i].height * (centres[i][1] + (a[1] + b[1]) / 2)) / 2;
  }
}

function usableHull(hull) {
  return hull.agreement >= 0.76 && hull.surface.length >= 180;
}

// Estimate perspective only when the initial silhouettes disagree. Fine legs
// can move several pixels between near and far views of a turntable.
function recoverCamera(views, clockwise, elevation) {
  const small = views.map((view) => {
    const step = Math.ceil(Math.max(view.width, view.height) / 110);
    const width = Math.ceil(view.width / step),
      height = Math.ceil(view.height / step);
    const data = new Uint8ClampedArray(width * height * 4),
      mask = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) {
      const row = Math.floor(((y + 0.5) * view.height) / height) * view.width;
      for (let x = 0; x < width; x++) {
        const p = row + Math.floor(((x + 0.5) * view.width) / width),
          to = y * width + x;
        data.set(view.data.subarray(p * 4, p * 4 + 4), to * 4);
        mask[to] = view.mask[p];
      }
    }
    return {
      width,
      height,
      data,
      mask,
      span: view.span,
      cx: (view.cx * width) / view.width,
      cy: (view.cy * height) / view.height,
    };
  });
  let best,
    bestScore = Infinity;
  function evaluate(direction, pitch, distance) {
    const hull = buildHull(
      small,
      direction,
      pitch,
      44,
      undefined,
      "default",
      distance,
    );
    const score = appearanceError(small, hull) + 65 * (1 - hull.agreement);
    if (score < bestScore) {
      best = { direction, pitch, distance };
      bestScore = score;
    }
  }
  for (const direction of clockwise == null ? [false, true] : [clockwise])
    for (const pitch of elevation == null ? [0, 8, 16, 24] : [elevation])
      for (const distance of [3.4, Infinity])
        evaluate(direction, pitch, distance);
  if (best && elevation == null) {
    const { direction, pitch, distance } = best;
    if (pitch >= 4) evaluate(direction, pitch - 4, distance);
    evaluate(direction, pitch + 4, distance);
  }
  return best;
}

// Select the camera motion for which the same visible surface has consistent colours.
function appearanceError(views, { surface, agreement, project, cp, sp }) {
  if (surface.length < 80 || agreement < 0.55) return Infinity;
  let error = 0,
    observed = 0;
  for (const { x, y, z, nx, ny, nz } of surface) {
    let sum = 0,
      square = 0,
      weight = 0,
      count = 0;
    for (const v of views) {
      const facing = (nx * v.sin + nz * v.cos) * cp + ny * sp;
      if (facing < 0.35) continue;
      const p = project(v, x, y, z),
        depth = (v.sin * x + v.cos * z) * cp + y * sp;
      if (p < 0 || !v.mask[p] || v.depth[p] - depth > 1.5) continue;
      const luminance =
        (v.data[p * 4] + 2 * v.data[p * 4 + 1] + v.data[p * 4 + 2]) / 4;
      sum += facing * luminance;
      square += facing * luminance * luminance;
      weight += facing;
      count++;
    }
    if (count >= 2) {
      error += Math.sqrt(Math.max(0, square / weight - (sum / weight) ** 2));
      observed++;
    }
  }
  return observed ? error / observed + 32 * (1 - agreement) : Infinity;
}

function buildHull(
  views,
  clockwise,
  elevation,
  n,
  progress = () => {},
  strategy = "default",
  distance = Infinity,
) {
  const plane = n * n,
    volume = new Uint8Array(n * plane);
  const pitch = (elevation * Math.PI) / 180,
    cp = Math.cos(pitch),
    sp = Math.sin(pitch);
  const extent = Math.max(...views.map((v) => v.span)) * 1.16;
  for (let i = 0; i < views.length; i++) {
    const v = views[i],
      a = ((clockwise ? -1 : 1) * 2 * Math.PI * i) / views.length;
    v.sin = Math.sin(a);
    v.cos = Math.cos(a);
    v.scale = (v.height * extent) / n;
    v.depth = new Float32Array(v.width * v.height).fill(-Infinity);
  }
  function project(v, x, y, z) {
    const along = v.sin * x + v.cos * z;
    const scale =
      distance === Infinity
        ? v.scale
        : v.scale / (1 - (along * cp + y * sp) / (n * distance));
    const u = Math.round(v.cx + (v.cos * x - v.sin * z) * scale);
    const t = Math.round(v.cy - (y * cp - along * sp) * scale);
    return u >= 0 && t >= 0 && u < v.width && t < v.height
      ? t * v.width + u
      : -1;
  }
  const half = (n - 1) / 2,
    allowed = Math.floor(
      views.length * (strategy === "structure" ? 0.11 : 0.07),
    );
  for (let z = 1; z < n - 1; z++) {
    for (let y = 1; y < n - 1; y++)
      for (let x = 1; x < n - 1; x++) {
        let misses = 0;
        for (const v of views) {
          if (
            !v.mask[project(v, x - half, y - half, z - half)] &&
            ++misses > allowed
          )
            break;
        }
        if (misses <= allowed) volume[z * plane + y * n + x] = 1;
      }
    if (z % 8 === 0) progress(12 + Math.round((48 * z) / n));
  }
  const surface = [];
  for (let i = plane; i < volume.length - plane; i++) {
    if (
      !volume[i] ||
      (volume[i - 1] &&
        volume[i + 1] &&
        volume[i - n] &&
        volume[i + n] &&
        volume[i - plane] &&
        volume[i + plane])
    )
      continue;
    const x = (i % n) - half,
      y = (Math.floor(i / n) % n) - half,
      z = Math.floor(i / plane) - half;
    let nx = 0,
      ny = 0,
      nz = 0;
    for (let dz = -1; dz <= 1; dz++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++)
          if (volume[i + dx + dy * n + dz * plane]) {
            nx -= dx;
            ny -= dy;
            nz -= dz;
          }
    const length = Math.hypot(nx, ny, nz) || 1;
    surface.push({
      x,
      y,
      z,
      nx: nx / length,
      ny: ny / length,
      nz: nz / length,
    });
    for (const v of views) {
      const p = project(v, x, y, z);
      if (p >= 0)
        v.depth[p] = Math.max(
          v.depth[p],
          (v.sin * x + v.cos * z) * cp + y * sp,
        );
    }
  }
  // Compare occupied silhouettes with the source at a common resolution.
  // A coarse grid tolerates the spacing between projected surface samples.
  const overlap = views.map((v) => {
    const side = 36,
      seen = new Uint8Array(side * side),
      original = new Uint8Array(side * side);
    for (let p = 0; p < v.mask.length; p++) {
      const cell =
        Math.floor((Math.floor(p / v.width) * side) / v.height) * side +
        Math.floor(((p % v.width) * side) / v.width);
      if (v.mask[p]) original[cell] = 1;
      if (Number.isFinite(v.depth[p])) seen[cell] = 1;
    }
    let intersection = 0,
      union = 0;
    for (let i = 0; i < seen.length; i++) {
      intersection += seen[i] & original[i];
      union += seen[i] | original[i];
    }
    return intersection / Math.max(union, 1);
  });
  return { surface, cp, sp, project, agreement: median(overlap) };
}
function colourSurface(
  views,
  { surface, cp, sp, project },
  n,
  progress,
  strategy,
) {
  const buffer = new ArrayBuffer(surface.length * 32),
    floats = new Float32Array(buffer),
    bytes = new Uint8ClampedArray(buffer);
  for (let i = 0; i < surface.length; i++) {
    const { x, y, z, nx, ny, nz } = surface[i];
    let r = 0,
      g = 0,
      b = 0,
      weight = 0;
    // Prefer the clearest unobstructed observation of this surface.
    for (const v of views) {
      const p = project(v, x, y, z);
      if (p < 0 || !v.mask[p]) continue;
      const depth = (v.sin * x + v.cos * z) * cp + y * sp;
      const facing = (nx * v.sin + nz * v.cos) * cp + ny * sp;
      const w =
        Math.max(0.02, facing) ** (strategy === "texture" ? 18 : 8) /
        (1 + Math.max(0, v.depth[p] - depth) ** 2);
      r += w * v.data[p * 4];
      g += w * v.data[p * 4 + 1];
      b += w * v.data[p * 4 + 2];
      weight += w;
    }
    floats.set([x / n, y / n, z / n, 0.78 / n, 0.78 / n, 0.43 / n], i * 8);
    bytes.set([r / weight, g / weight, b / weight, 246], i * 32 + 24);
    // Quaternion rotating local Z onto the surface normal.
    let qw = 1 + nz,
      qx = -ny,
      qy = nx;
    if (qw < 1e-7) {
      qw = 0;
      qx = 1;
      qy = 0;
    }
    const len = Math.hypot(qw, qx, qy) || 1;
    bytes.set(
      [
        128 + (127 * qw) / len,
        128 + (127 * qx) / len,
        128 + (127 * qy) / len,
        128,
      ],
      i * 32 + 28,
    );
    if (i % 1024 === 0) progress(62 + Math.round((36 * i) / surface.length));
  }
  return buffer;
}
