import * as THREE from "three";
import { createPreviewLighting } from "../viewer/previewLighting.js";
import { disposeModel } from "../viewer/modelResources.js";
import { clearLiveArchitecture } from "../editor/liveArchitecture.js";
import { clearRoomHighlight } from "../editor/roomSelection.js";
import { installPreviewInput } from "./previewInput.js";
import { interactionQuality } from "../viewer/interactionQuality.js";
import { usesSoftwareRenderer } from "../viewer/interiorRendering.js";
import { TransformControls } from "three/addons/controls/TransformControls.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { frameBounds, perspectiveCenter } from "../viewer/viewFraming.js";
import { createSceneObjectFeedback } from "../editor/sceneObjectFeedback.js";
import { createFrameRenderer } from "../viewer/frameRenderer.js";

export function fit(rt, view) {
  const bounds = new THREE.Box3();
  const points = [];
  rt.group.updateMatrixWorld(true);
  rt.group.traverseVisible((child) => {
    if (!child.isMesh || !child.geometry || child.userData.editor_proxy) return;
    child.geometry.computeBoundingBox();
    const box = child.geometry.boundingBox;
    if (!box || box.isEmpty()) return;
    for (const x of [box.min.x, box.max.x])
      for (const y of [box.min.y, box.max.y])
        for (const z of [box.min.z, box.max.z]) {
          const p = new THREE.Vector3(x, y, z).applyMatrix4(child.matrixWorld);
          points.push(p);
          bounds.expandByPoint(p);
        }
  });
  if (bounds.isEmpty()) return;
  const center = bounds.getCenter(new THREE.Vector3()),
    size = bounds.getSize(new THREE.Vector3());
  const directions = {
    perspective: rt.modelDocument
      ? [0.68, 2.6, 1.6 * rt.frontDirection]
      : [1.3, 0.9, 1.6 * (rt.frontDirection ?? -1)],
    front: [0, 0, rt.frontDirection ?? -1],
    side: [1, 0, 0],
    top: [0, 1, 0.0001],
  };
  const direction = new THREE.Vector3(...directions[view]).normalize(),
    scale = Math.max(size.length(), 0.01);
  const normalized = points.map((p) => p.sub(center).divideScalar(scale));
  const shift = perspectiveCenter(
    normalized,
    direction,
    rt.camera.aspect,
    rt.camera.fov,
  );
  const distance =
    frameBounds(
      new THREE.Vector3(),
      direction,
      rt.camera.aspect,
      rt.camera.fov,
      1.22,
      normalized.map((p) => p.sub(shift)),
    ).distance * scale;
  center.addScaledVector(shift, scale);
  rt.controls.target.copy(center);
  rt.camera.position
    .copy(center)
    .add(
      new THREE.Vector3(...directions[view])
        .normalize()
        .multiplyScalar(distance),
    );
  rt.camera.near = Math.max(0.001, distance / 1000);
  rt.camera.far = Math.max(100, distance * 10);
  rt.controls.maxDistance = Math.max(30, distance * 4);
  rt.camera.updateProjectionMatrix();
  rt.controls.update();
  rt.render();
}

export function mountPreview({
  container,
  callbacks,
  runtime,
  viewRef,
  frontDirection,
  modelDocument,
  cutaway,
  onUnavailable,
}) {
  let disposed = false,
    renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true });
  } catch {
    onUnavailable();
    return;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#edf0e9");
  const camera = new THREE.PerspectiveCamera(38, 1, 0.01, 100);
  camera.position.set(3, 2.5, -4);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.minDistance = 0.05;
  controls.maxDistance = 100;
  const group = new THREE.Group();
  scene.add(group);
  const lighting = createPreviewLighting(renderer, scene, {
    shadows: modelDocument ? !usesSoftwareRenderer(renderer) : !cutaway,
    interior: !!modelDocument,
  });
  const { ambient, light } = lighting;
  lighting.apply();
  const grid = new THREE.GridHelper(20, 80, 0xa7b3a1, 0xd7ded1);
  grid.position.y = -0.005;
  scene.add(grid);
  const selection = new THREE.BoxHelper(new THREE.Object3D(), 0x2d8b65);
  selection.visible = false;
  scene.add(selection);
  const frames = createFrameRenderer(() => {
    if (!disposed) {
      runtime.current?.objectFeedback?.project();
      renderer.render(scene, camera);
    }
  });
  const render = frames.request;
  const quality = interactionQuality({
    ratio: window.devicePixelRatio,
    apply: (ratio) => {
      renderer.setPixelRatio(ratio);
      render();
    },
  });
  controls.addEventListener("start", quality.start);
  controls.addEventListener("end", quality.end);
  renderer.domElement.addEventListener("pointerdown", quality.start);
  window.addEventListener("pointerup", quality.end);
  window.addEventListener("pointercancel", quality.end);
  window.addEventListener("blur", quality.restore);
  const rt = {
    renderer,
    scene,
    camera,
    controls,
    group,
    grid,
    selection,
    render,
    renderNow: frames.flush,
    light,
    frontDirection,
    ambient,
    lighting,
    needsFit: true,
  };
  if (modelDocument)
    rt.objectFeedback = createSceneObjectFeedback(container, rt);
  const gizmo = new TransformControls(camera, renderer.domElement);
  gizmo.setSize(0.7);
  scene.add(gizmo.getHelper());
  rt.gizmo = gizmo;
  rt.editHandle = new THREE.Object3D();
  rt.editHandle.userData.sceneHandle = true;
  scene.add(rt.editHandle);
  const sceneTransform = () => ({
    x: rt.editHandle.position.x + rt.liveOrigin.x,
    y: rt.editHandle.position.z + rt.liveOrigin.y,
    elevation: rt.editHandle.position.y,
    rotation: -THREE.MathUtils.radToDeg(rt.editHandle.rotation.y),
    scale: {
      x: rt.editHandle.scale.x,
      y: rt.editHandle.scale.y,
      z: rt.editHandle.scale.z,
    },
  });
  gizmo.addEventListener("mouseDown", () => {
    if (gizmo.object !== rt.editHandle) return;
    rt.liveCancelled = false;
    callbacks.current.onSceneGesture?.("start", sceneTransform());
  });
  gizmo.addEventListener("objectChange", () => {
    if (gizmo.object === rt.editHandle && gizmo.dragging && !rt.liveCancelled)
      callbacks.current.onSceneGesture?.("preview", sceneTransform());
  });
  const cancelGesture = (event) => {
    if (
      event.key !== "Escape" ||
      !gizmo.dragging ||
      gizmo.object !== rt.editHandle
    )
      return;
    rt.liveCancelled = true;
    gizmo.reset();
    callbacks.current.onSceneGesture?.("cancel");
  };
  window.addEventListener("keydown", cancelGesture);
  gizmo.addEventListener("change", render);
  gizmo.addEventListener("dragging-changed", (e) => {
    controls.enabled = !e.value;
  });
  gizmo.addEventListener("mouseUp", () => {
    if (gizmo.object === rt.editHandle) {
      if (!rt.liveCancelled)
        callbacks.current.onSceneGesture?.("end", sceneTransform());
      return;
    }
    const mesh = gizmo.object,
      p = mesh?.userData.sourcePart,
      offset = mesh?.userData.designOffset;
    if (!p || !offset) return;
    const accepted = callbacks.current.onTransform?.(p.id, {
      x: mesh.position.x + offset.x,
      y: mesh.position.z + offset.y,
      z: Math.max(
        0,
        mesh.position.y - (p.height * mesh.scale.y) / 2 + offset.z,
      ),
      width: p.width * mesh.scale.x,
      depth: p.depth * mesh.scale.z,
      height: p.height * mesh.scale.y,
      rotation: ((((-mesh.rotation.y * 180) / Math.PI) % 360) + 360) % 360,
    });
    if (accepted === false) {
      mesh.scale.set(1, 1, 1);
      mesh.position.set(
        p.x - offset.x,
        p.z + p.height / 2 - offset.z,
        p.y - offset.y,
      );
      mesh.rotation.y = (-p.rotation * Math.PI) / 180;
      render();
    }
  });
  runtime.current = rt;
  const observer = new ResizeObserver(() => {
    if (disposed) return;
    const { width, height } = container.getBoundingClientRect();
    if (!width || !height) return;
    const firstSize = !rt.sized;
    rt.sized = true;
    renderer.setSize(width, height);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    if (rt.needsFit || firstSize) {
      fit(rt, viewRef.current);
      rt.needsFit = false;
    } else render();
  });
  container.appendChild(renderer.domElement);
  observer.observe(container);
  controls.addEventListener("change", render);
  const removeInput = installPreviewInput(rt, callbacks, !!modelDocument);
  return () => {
    disposed = true;
    frames.close();
    removeInput();
    rt.objectFeedback?.dispose();
    quality.close();
    window.removeEventListener("pointerup", quality.end);
    window.removeEventListener("pointercancel", quality.end);
    window.removeEventListener("blur", quality.restore);
    renderer.domElement.removeEventListener("pointerdown", quality.start);
    observer.disconnect();
    window.removeEventListener("keydown", cancelGesture);
    clearLiveArchitecture(rt);
    clearRoomHighlight(rt);
    gizmo.dispose();
    controls.dispose();
    lighting.dispose();
    disposeModel(scene);
    renderer.dispose();
    renderer.domElement.remove();
    runtime.current = null;
  };
}
