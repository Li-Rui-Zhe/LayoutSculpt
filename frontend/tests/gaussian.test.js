import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { readAsset, exportAsset } from "../src/diy/gaussian/asset.js";
import { reconstruct } from "../src/diy/gaussian/reconstruct.js";
import { orderedPhotos, reconstructPhoto } from "../src/diy/gaussian/capture.js";
import { displayApiError } from "../src/apiErrors.js";
import { i18n } from "../src/i18n/index.js";

const fields =
  "x y z scale_0 scale_1 scale_2 rot_0 rot_1 rot_2 rot_3 f_dc_0 f_dc_1 f_dc_2 opacity".split(
    " ",
  );
function ply(format = "ascii") {
  const header =
    "ply\nformat " +
    format +
    " 1.0\nelement vertex 2\n" +
    fields.map((f) => "property float " + f).join("\n") +
    "\nend_header\n";
  const rows = [
    [0, 0, 0, -4, -5, -6, 1, 0, 0, 0, 1, 0, 0, 2],
    [1, 2, 3, -4, -5, -6, 1, 0, 0, 0, 0, 0, 1, 2],
  ];
  if (format === "ascii")
    return new TextEncoder().encode(
      header + rows.map((r) => r.join(" ")).join("\n") + "\n",
    ).buffer;
  const prefix = new TextEncoder().encode(header),
    out = new Uint8Array(prefix.length + rows.length * fields.length * 4);
  out.set(prefix);
  const view = new DataView(out.buffer);
  rows
    .flat()
    .forEach((v, i) => view.setFloat32(prefix.length + i * 4, v, true));
  return out.buffer;
}
test("ASCII 和二进制 3DGS PLY 保留中心、各向异性、基础色与不透明度", () => {
  const a = readAsset(ply(), "chair.ply"),
    b = readAsset(ply("binary_little_endian"), "chair.ply");
  assert.deepEqual(a.buffer, b.buffer);
  assert.equal(a.count, 2);
  const bytes = new Uint8Array(a.buffer),
    f = new Float32Array(a.buffer);
  assert.equal(f[9], 2);
  assert.ok(f[3] > f[4] && f[4] > f[5]);
  assert.ok(bytes[24] > bytes[25]);
  assert.equal(bytes[27], 225);
});
test("导出包含用户选择的高度、落地位置和旋转，原文件保持可再次编辑", () => {
  const a = readAsset(ply(), "a.ply"),
    original = a.buffer.slice(0);
  const edited = readAsset(
    exportAsset(a, { height: 1.24, turn: 1, tilt: 1 }),
    "result.splat",
  );
  assert.deepEqual(a.buffer, original);
  assert.ok(Math.abs(edited.max[1] - 1.24) < 1e-5);
  assert.ok(Math.abs(edited.min[1]) < 1e-5);
  assert.ok(Math.abs(edited.max[0] + edited.min[0]) < 1e-5);
  assert.notDeepEqual(
    new Uint8Array(edited.buffer).slice(28, 32),
    new Uint8Array(original).slice(28, 32),
  );
});
test("错误文件、非有限坐标、不可见点和普通 PLY 给出有效提示", () => {
  assert.throws(() => readAsset(new ArrayBuffer(33), "bad.splat"), (error) => {
    assert.match(error.message, /长度/);
    assert.match(displayApiError(error, i18n.getFixedT("en")), /SPLAT length/);
    return true;
  });
  const bytes = new ArrayBuffer(32);
  assert.throws(() => readAsset(bytes, "empty.splat"), /可见/);
  new Float32Array(bytes)[0] = NaN;
  assert.throws(() => readAsset(bytes, "bad.splat"), /无效坐标/);
  const plain = new TextEncoder().encode(
    "ply\nformat ascii 1.0\nelement vertex 1\nproperty float x\nend_header\n0\n",
  );
  assert.throws(() => readAsset(plain.buffer, "cloud.ply"), /普通点云/);
});
test("高斯单图接口保留错误码，已显示的错误可切换语言", async (t) => {
  t.mock.method(globalThis, "fetch", async (url) =>
    url.startsWith("/api/client-access")
      ? Response.json({
          application: "layoutsculpt",
          protocol: 1,
          origin: "",
          write_allowed: true,
        })
      : Response.json(
          { error_code: "singlePhotoBackground", detail: "原始诊断" },
          { status: 422 },
        ),
  );
  await assert.rejects(
    reconstructPhoto(new Blob(["photo"]), new AbortController().signal),
    (error) => {
      assert.equal(error.code, "singlePhotoBackground");
      assert.match(displayApiError(error, i18n.getFixedT("zh")), /背景/);
      assert.match(displayApiError(error, i18n.getFixedT("en")), /background/);
      return true;
    },
  );
});
test("环拍帧顺序按文件名数字排序，不依赖系统语言或选择顺序", () => {
  const files = ["背面10.jpg", "侧面2.jpg", "背面2.jpg", "背面02.jpg"].map(
    (name) => ({ name }),
  );
  const names = (list) => orderedPhotos(list).map((file) => file.name);
  const expected = ["侧面2.jpg", "背面02.jpg", "背面2.jpg", "背面10.jpg"];
  assert.deepEqual(names(files), expected);
  assert.deepEqual(names([...files].reverse()), expected);
  assert.equal(files[0].name, "背面10.jpg");
});

function image(angle, clip = false) {
  const w = 80,
    h = 80,
    data = new Uint8ClampedArray(w * h * 4);
  const width = clip
    ? 45
    : Math.abs(Math.cos(angle)) * 14 + Math.abs(Math.sin(angle)) * 8;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = 4 * (y * w + x);
      data[i + 3] = 255;
      if (Math.abs(x - w / 2) < width && Math.abs(y - h / 2) < 16)
        data.set([150 + Math.round(50 * Math.cos(angle)), 100, 40], i);
    }
  // Browser ImageData exposes its properties on the prototype.
  return Object.create({ width: w, height: h, data });
}
test("CPU 环拍对轮廓求交，输出有深度的彩色高斯，并拒绝静帧和裁切", () => {
  const views = Array.from({ length: 16 }, (_, i) =>
    image((2 * Math.PI * i) / 16),
  );
  const a = readAsset(reconstruct(views, { elevation: 0 }), "capture.splat");
  assert.ok(a.count > 1000);
  assert.ok(a.max[0] - a.min[0] > 1.4 * (a.max[2] - a.min[2]));
  assert.throws(() => reconstruct(views.slice(0, 3)), {
    reconstructionCode: "use8To48DistinctAngles",
  });
  assert.throws(() => reconstruct(Array(12).fill(views[0])), {
    reconstructionCode: "viewsAreTooSimilarCaptureA",
  });
  assert.throws(() => reconstruct(Array(12).fill(image(0, true))), {
    reconstructionCode: "theSubjectTouchesTheEdgesIn",
  });
});
test("内置青绿扶手椅使用有效的标准 SPLAT", async () => {
  const file = await readFile(
    new URL("../../public/gaussian/teal-armchair.splat", import.meta.url),
  );
  const sample = readAsset(
    file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength),
    "teal-armchair.splat",
  );
  assert.ok(sample.count > 1000);
  assert.ok(sample.max[1] - sample.min[1] > 0.6);
});
