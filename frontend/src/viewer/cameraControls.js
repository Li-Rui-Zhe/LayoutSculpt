import * as THREE from "three";
import { updateCutaway } from "./cutaway.js";
import { visualCenter, perspectiveCenter } from "./viewFraming.js";

export function resetCamera(scene, top, showcase) {
  scene.tour?.stop();
  if (scene.perspectiveCamera) {
    scene.perspectiveCamera.fov = 22;
    scene.perspectiveCamera.near = 0.1;
    scene.perspectiveCamera.updateProjectionMatrix();
  }
  scene.controls.minDistance = 3;
  scene.controls.maxPolarAngle = Math.PI * 0.43;
  scene.controls.cursor?.copy(scene.center);
  // 先耗尽残留惯性，避免复位后继续漂移。
  scene.controls.autoRotate = false;
  const damping = scene.controls.enableDamping;
  scene.controls.enableDamping = false;
  scene.controls.update();
  scene.topView = top;
  const nextCamera = top ? scene.orthographicCamera : scene.perspectiveCamera;
  if (nextCamera && nextCamera !== scene.camera) {
    scene.camera = nextCamera;
    scene.controls.object = nextCamera;
    for (const pass of scene.composer.passes || []) {
      if ("camera" in pass) pass.camera = nextCamera;
    }
    if (scene.ao?.gtaoMaterial) {
      scene.ao.gtaoMaterial.defines.PERSPECTIVE_CAMERA =
        nextCamera.isPerspectiveCamera ? 1 : 0;
      scene.ao.gtaoMaterial.needsUpdate = true;
    }
  }
  scene.controls.enableRotate = !top;
  scene.controls.minPolarAngle = top ? 0 : 0.08;
  scene.controls.target.copy(scene.center);
  const distance = Math.max(20, scene.modelSize.length() * 2);
  const wideCanvas =
    (scene.host?.clientWidth || scene.width || 1) /
      (scene.host?.clientHeight || scene.height || 1) >=
    1.2;
  const longAlongZ = scene.modelSize.z > scene.modelSize.x;
  const showZAcross = wideCanvas ? longAlongZ : !longAlongZ;
  const offset = new THREE.Vector3(
    ...(top
      ? [0, 1, 0.00001]
      : showcase
        ? [1.35, 2.45, 2.8]
        : showZAcross
          ? [1.85, 3.1, 0.55]
          : [0.55, 3.1, 1.85]),
  )
    .normalize()
    .multiplyScalar(distance);
  updateCutaway(scene.model, scene.camera, {
    enabled: scene.cutaway !== false,
  });
  const points = [];
  scene.model?.updateMatrixWorld(true);
  scene.model?.traverseVisible((obj) => {
    if (!obj.isMesh || !obj.geometry) return;
    obj.geometry.computeBoundingBox();
    const box = obj.geometry.boundingBox;
    if (!box || box.isEmpty()) return;
    for (const x of [box.min.x, box.max.x])
      for (const y of [box.min.y, box.max.y])
        for (const z of [box.min.z, box.max.z]) {
          points.push(
            new THREE.Vector3(x, y, z)
              .applyMatrix4(obj.matrixWorld)
              .sub(scene.center),
          );
        }
  });
  const aspect =
    (scene.host?.clientWidth || scene.width || 1) /
    (scene.host?.clientHeight || scene.height || 1);
  const shift = points.length
    ? top
      ? visualCenter(points, offset)
      : perspectiveCenter(points, offset, aspect, scene.camera.fov || 22)
    : new THREE.Vector3();
  scene.framingPoints = points.length
    ? points.map((point) => point.sub(shift))
    : null;
  scene.controls.target.copy(scene.center).add(shift);
  scene.camera.position.copy(scene.controls.target).add(offset);
  scene.camera.zoom = 1;
  scene.fittingCamera = true;
  scene.resize();
  scene.fittingCamera = false;
  scene.controls.update();
  scene.controls.enableDamping = damping;
  scene.controls.autoRotate = scene.autoRotate && !top;
  updateCutaway(scene.model, scene.camera, {
    enabled: scene.cutaway !== false,
  });
  scene.dirty = true;
}
export function zoomCamera(scene, factor) {
  if (scene.camera.isPerspectiveCamera) {
    const offset = scene.camera.position.clone().sub(scene.controls.target);
    const distance = THREE.MathUtils.clamp(
      offset.length() / factor,
      scene.controls.minDistance,
      scene.controls.maxDistance,
    );
    scene.camera.position
      .copy(scene.controls.target)
      .add(offset.setLength(distance));
    scene.controls.update();
    scene.dirty = true;
    scene.callbacks.onZoom?.(scene.zoomPercent());
    return;
  }
  scene.camera.zoom = THREE.MathUtils.clamp(
    scene.camera.zoom * factor,
    scene.controls.minZoom,
    scene.controls.maxZoom,
  );
  scene.camera.updateProjectionMatrix();
  scene.dirty = true;
  scene.callbacks.onZoom?.(Math.round(scene.camera.zoom * 100));
}
export function cameraZoomPercent(scene) {
  return Math.round(
    scene.camera.isPerspectiveCamera && scene.fitDistance
      ? (100 * scene.fitDistance) /
          scene.camera.position.distanceTo(scene.controls.target)
      : scene.camera.zoom * 100,
  );
}
