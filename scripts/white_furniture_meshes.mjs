// 一次处理整套户型。只传输局部坐标的三角网格，姿态和实例复用由 GLB 导出器处理。
import { readFileSync } from "node:fs";
import { whiteFurnitureGeometry } from "../shared/white-model/geometry.js";

const requests = JSON.parse(readFileSync(0, "utf8"));
const meshes = requests.map(([key, width, depth, height]) => {
  let geometry;
  try {
    geometry = whiteFurnitureGeometry(key, width, depth, height);
    if (!geometry || geometry.index) throw Error("白模网格格式异常");
    return {
      positions: encode(geometry.getAttribute("position")),
      normals: encode(geometry.getAttribute("normal")),
    };
  } catch (error) {
    // 用空位保留请求顺序，其他尺寸和款式仍然使用精确网格。
    console.error("白模网格生成失败", key, error.message);
    return null;
  } finally {
    geometry?.dispose();
  }
});
process.stdout.write(JSON.stringify(meshes));

function encode({ array }) {
  return Buffer.from(array.buffer, array.byteOffset, array.byteLength).toString(
    "base64",
  );
}
