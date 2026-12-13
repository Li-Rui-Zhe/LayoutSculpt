// 一次处理整套户型。只传输局部坐标的三角网格，姿态和实例复用由 GLB 导出器处理。
import { readFileSync } from "node:fs";
import { whiteFurnitureGeometry } from "../frontend/src/viewer/whiteModelFurniture.js";

const requests = JSON.parse(readFileSync(0, "utf8"));
const meshes = requests.map(([key, width, depth, height]) => {
  const geometry = whiteFurnitureGeometry(key, width, depth, height);
  if (!geometry || geometry.index) throw Error("白模网格格式异常 " + key);
  function encode(attribute) {
    const values = geometry.getAttribute(attribute).array;
    return Buffer.from(
      values.buffer,
      values.byteOffset,
      values.byteLength,
    ).toString("base64");
  }
  const mesh = { positions: encode("position"), normals: encode("normal") };
  geometry.dispose();
  return mesh;
});
process.stdout.write(JSON.stringify(meshes));
