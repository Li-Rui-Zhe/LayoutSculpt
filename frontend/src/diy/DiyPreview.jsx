import {createPickCycle, sameTarget} from "../editor/objectPicking.js";
import OperationStatus from "../components/OperationStatus.jsx";
import WhiteModelCaption from "../components/WhiteModelCaption.jsx";
import ContextRecovery from "../viewer/ContextRecovery.jsx";
import { useEffect, useImperativeHandle, useRef, useState } from "react";
import * as THREE from "three";
import { interactionQuality } from "../viewer/interactionQuality.js";
import { usesSoftwareRenderer } from "../viewer/interiorRendering.js";
import {
  createPreviewLighting,
  preparePreviewMesh,
} from "../viewer/previewLighting.js";
import { TransformControls } from "three/addons/controls/TransformControls.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import {
  installFixtureLights,
  setOverheadLightsVisible,
  updateFixtureLights,
} from "../viewer/fixtureLights.js";
import { installCutaway, updateCutaway, setCutawaySelection } from "../viewer/cutaway.js";
import { repairLegacyWallMaterials } from "../viewer/materialCompatibility.js";
import { applyDesignFurniture } from "../viewer/designFurniture.js";
import { materials } from "../catalog.js";
import furnitureMaterials from "../../../assets/materials/furniture.json" with { type: "json" };
import { designBounds, designIssues } from "./design.js";
import { frameBounds, perspectiveCenter } from "../viewer/viewFraming.js";
import "./diy.css";
import {
  bindLiveFurniture,
  syncLiveFurniture,
  liveKey,
  selectionFromHit,
  planOrigin,
  installEditProxies,
} from "../editor/liveModel.js";
import { installFurniturePlacement } from "../editor/scenePlacement.js";
import { furnitureCorners } from "../editor/geometry.js";
import { installDirectDrag } from "../editor/directSceneDrag.js";
import {
  clearRoomHighlight,
  updateRoomHighlight,
} from "../editor/roomSelection.js";
import { scenePose, sceneModes } from "../editor/sceneEdits.js";
import { objectFocusBounds, focusCamera } from "../editor/objectFocus.js";
import { createSceneObjectFeedback } from "../editor/sceneObjectFeedback.js";
import "../editor/sceneObjectFeedback.css";
import { bindLiveDoors, syncLiveDoors } from "../editor/liveDoors.js";
import {
  liveSceneSnapshot,
  liveCapabilities,
} from "../editor/liveSceneUpdates.js";
import { syncFixtureParameters } from "../viewer/fixtureLights.js";
import { bindLiveLights, syncLiveLights } from "../editor/liveLights.js";
import { bindLiveLayers, syncLiveLayers } from "../editor/liveLayers.js";
import { createFrameRenderer } from "../viewer/frameRenderer.js";
import {
  updateLiveArchitecture,
  clearLiveArchitecture,
} from "../editor/liveArchitecture.js";

function dispose(group) {
  const resources = new Set();
  group.traverse((o) => {
    if (o.geometry) resources.add(o.geometry);
    for (const m of (Array.isArray(o.material)
      ? o.material
      : [o.material]
    ).filter(Boolean)) {
      resources.add(m);
      for (const value of Object.values(m))
        if (value?.isTexture) resources.add(value);
    }
  });
  resources.forEach((r) => r.dispose());
}
const views = { perspective: "三维", front: "正面", side: "侧面", top: "俯视" };
function fit(rt, view) {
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

// 按需渲染，切换部件只更新选中框，切换素材不重建 WebGL 上下文。
export default function DiyPreview({
  design,
  selected,
  onSelect,
  onTransform,
  assetKey,
  modelUrl,
  onInfo,
  emptyContent,
  onObjectSelect,
  selectionType = null,
  canSelect,
  cutaway = false,
  night = false,
  showOverheadLights = false,
  frontDirection = -1,
  modelDocument,
  whiteModel = false,
  liveDocument,
  liveSelection,
  focusRequest,
  liveEditable = false,
  onModelReady,
  onModelError,
  onSceneGesture,
  placement,
  onPlacementMove,
  onPlacementConfirm,
  sceneStatus = null,
  pendingDocument = null,
  managedLoading = false,
  movementFeedback = null,
  retainPrevious = false,
  loadRevision = 0,
  defaultGrid = true,
  snapshotRef,
}) {
  const host = useRef(null),
    runtime = useRef(null),
    callbacks = useRef({ onSelect, onInfo, onObjectSelect, onTransform });
  useImperativeHandle(snapshotRef, () => () => {
    const rt = runtime.current;
    if (!rt?.group.children.length) return null;
    rt.renderer.render(rt.scene, rt.camera);
    return rt.renderer.domElement.toDataURL("image/png");
  }, []);
  callbacks.current = {
    onSelect,
    onInfo,
    onObjectSelect,
    selectionType,
    canSelect,
    onTransform,
    onModelReady,
    onModelError,
    liveDocument,
    modelDocument,
    onSceneGesture,
    placement,
    onPlacementMove,
    onPlacementConfirm,
    liveSelection,
    liveEditable,
    cutaway,
  };
  const [error, setError] = useState(""),
    [loading, setLoading] = useState(false);
  const [hasContent, setHasContent] = useState(false);
  const contentOwner = useRef(null),
    pendingReady = useRef(null);
  const [transformMode, setTransformMode] = useState(
    modelDocument ? "direct" : null,
  );
  useEffect(() => {
    if (liveSelection?.type === "furniture" && transformMode === "rotate")
      setTransformMode("direct");
  }, [liveSelection?.type, transformMode]);
  callbacks.current.transformMode = transformMode;
  const [solo, setSolo] = useState(false),
    [gridVisible, setGridVisible] = useState(defaultGrid && !cutaway);
  const [view, setView] = useState("perspective"),
    [frame, setFrame] = useState(0),
    [version, setVersion] = useState(0);
  const viewRef = useRef(view);
  viewRef.current = view;
  useEffect(() => {
    const container = host.current;
    let disposed = false,
      renderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true });
    } catch {
      setError("当前设备无法打开三维预览，可继续编辑参数或下载 GLB。");
      callbacks.current.onModelError?.(
        "当前设备无法打开三维预览，可继续编辑参数或下载 GLB。",
      );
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
    let down;
    const pointerDown = (e) => {
      down = e.button === 0 && e.isPrimary ? [e.clientX, e.clientY] : null;
    };
    const rayAt = (e) => {
      const rect = renderer.domElement.getBoundingClientRect();
      const ray = new THREE.Raycaster();
      ray.setFromCamera(
        new THREE.Vector2(
          ((e.clientX - rect.left) / rect.width) * 2 - 1,
          (-(e.clientY - rect.top) / rect.height) * 2 + 1,
        ),
        camera,
      );
      return ray.ray;
    };
    const cycle = createPickCycle();
    const pickStack = (e, all = false) => {
      const ray = new THREE.Raycaster();
      ray.ray.copy(rayAt(e));
      const cb = callbacks.current;
      const hits = [];
      const origin = rt.modelDocument && planOrigin(rt.modelDocument);
      for (const hit of ray.intersectObjects(group.children.filter(c=>c.visible),true)) {
        let data = {}, object = hit.object;
        while (object && object !== group && object.visible) {
          data = {...object.userData,...data};
          object = object.parent;
        }
        if (object !== group) continue;
        if (!cb.onObjectSelect) {
          if (data.partId) return [{point:hit.point, data}];
          continue;
        }
        if (!origin || !cb.liveDocument) continue;
        // Hidden fixture proxies and cut-away openings must not cover visible objects.
        if (data.editor_proxy && data.fixture_id && cb.selectionType !== "lights") continue;
        if (data.editor_proxy && data.opening_index != null && cb.cutaway && hit.point.y > 1.2) continue;
        const p = group.children[0].worldToLocal(hit.point.clone());
        data.point = {x:p.x+origin.x,y:p.z+origin.y};
        const target = selectionFromHit(data,rt.modelDocument,cb.liveDocument);
        if (!target || (cb.canSelect && !cb.canSelect(target.type))) continue;
        hits.push({point:hit.point,data,target});
        if (!all || target.type === "rooms" || target.type === "walls") break;
      }
      return hits;
    };
    const pick = (e) => {
      const selected = callbacks.current.liveSelection;
      if (!cycle.preferSelected(e,selected)) return pickStack(e)[0];
      const hits = pickStack(e,true);
      return hits.find(h=>sameTarget(h.target,selected)) ?? hits[0];
    };
    const onTap = (e) => {
      const cb = callbacks.current;
      if (cb.placement) return;
      const hits = pickStack(e,!!cb.onObjectSelect);
      if (!cb.onObjectSelect) {
        if(hits.length) cb.onSelect?.(hits[0].data.partId);
        return;
      }
      const target = cycle(hits.map(h=>h.target),e,cb.liveSelection);
      const hit = hits.find(h=>sameTarget(h.target,target));
      cb.onObjectSelect(hit?.data ?? null,rt.modelDocument);
    };
    const hover = new THREE.Box3Helper(new THREE.Box3(),0x59b692);
    hover.visible = false;
    let hoverFrame;
    const clearHover = () => {
      cancelAnimationFrame(hoverFrame);
      if (hover.visible) {
        hover.visible=false;
        renderer.domElement.style.cursor="";
        render();
      }
    };
    const showHover = (e) => {
      if(down && (e.buttons === 0 || Math.hypot(e.clientX-down[0],e.clientY-down[1])>5)) down=null;
      if(!callbacks.current.onObjectSelect || e.pointerType === "touch") return;
      if(e.buttons || gizmo.axis || callbacks.current.placement) return clearHover();
      cancelAnimationFrame(hoverFrame);
      hoverFrame=requestAnimationFrame(()=>{
        const hit=pick(e);
        const bounds=hit && objectFocusBounds(callbacks.current.liveDocument,hit.target,rt.liveOrigin);
        if(!bounds) return clearHover();
        hover.box.copy(bounds);
        hover.visible=true;
        renderer.domElement.style.cursor="pointer";
        render();
      });
    };
    if(modelDocument){
      rt.structureSelection = new THREE.Box3Helper(new THREE.Box3(),0x17684a);
      rt.structureSelection.visible = false;
      scene.add(hover,rt.structureSelection);
      renderer.domElement.addEventListener("pointermove",showHover);
      renderer.domElement.addEventListener("pointerleave",clearHover);
      renderer.domElement.addEventListener("pointerdown",clearHover,true);
      controls.addEventListener("change",clearHover);
    }
    const pointerUp = (e) => {
      const start = down;
      down = null;
      if (
        gizmo.dragging ||
        gizmo.axis ||
        !start ||
        Math.hypot(e.clientX - start[0], e.clientY - start[1]) > 5
      )
        return;
      onTap(e);
    };
    const removePlacement = installFurniturePlacement({
      element: renderer.domElement,
      rt,
      callbacks,
      rayAt,
    });
    const removeDirectDrag = installDirectDrag({
      element: renderer.domElement,
      rt,
      callbacks,
      pick,
      onTap,
      rayAt,
    });
    renderer.domElement.addEventListener("pointerdown", pointerDown);
    renderer.domElement.addEventListener("pointerup", pointerUp);
    return () => {
      disposed = true;
      frames.close();
      cancelAnimationFrame(hoverFrame);
      renderer.domElement.removeEventListener("pointermove",showHover);
      renderer.domElement.removeEventListener("pointerleave",clearHover);
      renderer.domElement.removeEventListener("pointerdown",clearHover,true);
      controls.removeEventListener("change",clearHover);
      scene.remove(hover);
      hover.dispose();
      if (rt.structureSelection) {
        scene.remove(rt.structureSelection);
        rt.structureSelection.dispose();
      }
      rt.objectFeedback?.dispose();
      quality.close();
      window.removeEventListener("pointerup", quality.end);
      window.removeEventListener("pointercancel", quality.end);
      window.removeEventListener("blur", quality.restore);
      renderer.domElement.removeEventListener("pointerdown", quality.start);
      observer.disconnect();
      removePlacement();
      removeDirectDrag();
      window.removeEventListener("keydown", cancelGesture);
      clearLiveArchitecture(rt);
      clearRoomHighlight(rt);
      gizmo.dispose();
      controls.dispose();
      renderer.domElement.removeEventListener("pointerdown", pointerDown);
      renderer.domElement.removeEventListener("pointerup", pointerUp);
      lighting.dispose();
      dispose(scene);
      renderer.dispose();
      renderer.domElement.remove();
      runtime.current = null;
    };
  }, []);
  useEffect(() => {
    const rt = runtime.current;
    if (!rt) return;
    rt.frontDirection = frontDirection;
    rt.light.position.z = 4 * frontDirection;
    rt.needsFit = true;
  }, [frontDirection]);
  useEffect(() => {
    if (
      (cutaway || modelDocument || retainPrevious) &&
      runtime.current?.group.children.length
    )
      return;
    setSolo(false);
    setView("perspective");
    if (runtime.current) runtime.current.needsFit = true;
  }, [assetKey, modelUrl]);
  useEffect(() => {
    if (modelUrl) return;
    const rt = runtime.current;
    if (!rt) return;
    if (design && designIssues(design).length) {
      setError("参数尚未通过检查，暂时保留上次有效预览。");
      return;
    }
    rt.gizmo.detach();
    dispose(rt.group);
    rt.group.clear();
    setError("");
    if (design) {
      const { low, high } = designBounds(design);
      for (const p of design.parts) {
        if (p.edit_hidden) continue;
        const geometry =
          p.shape === "box"
            ? new THREE.BoxGeometry(p.width, p.height, p.depth)
            : p.shape === "rounded_box"
              ? new RoundedBoxGeometry(
                  p.width,
                  p.height,
                  p.depth,
                  4,
                  Math.min(p.width, p.height, p.depth) * 0.16,
                )
              : p.shape === "cone"
                ? new THREE.ConeGeometry(0.5, 1, 32)
                : p.shape === "cylinder"
                  ? new THREE.CylinderGeometry(0.5, 0.5, 1, 32)
                  : new THREE.SphereGeometry(0.5, 24, 16);
        if (!["box", "rounded_box"].includes(p.shape))
          geometry.scale(p.width, p.height, p.depth);
        const mesh = new THREE.Mesh(
          geometry,
          new THREE.MeshStandardMaterial({
            color: p.color,
            roughness: p.roughness,
            metalness: p.metallic,
          }),
        );
        mesh.position.set(
          p.x - (low[0] + high[0]) / 2,
          p.z + p.height / 2 - low[2],
          p.y - (low[1] + high[1]) / 2,
        );
        mesh.rotation.y = (-p.rotation * Math.PI) / 180;
        const finish = [...furnitureMaterials, ...materials].find(
          (m) => m.id === p.material_id,
        );
        if (finish?.opacity < 1) {
          mesh.material.transparent = true;
          mesh.material.opacity = finish.opacity;
          mesh.material.depthWrite = false;
          mesh.material.side = THREE.DoubleSide;
        }
        const surface =
          finish?.surface ||
          { wood: "planks", stone: "stone", linen: "linen" }[finish?.texture];
        if (surface) {
          const loader = new THREE.TextureLoader();
          mesh.material.map = loader.load(
            `/materials/${surface}_color.png`,
            () => rt.render(),
          );
          mesh.material.map.colorSpace = THREE.SRGBColorSpace;
          mesh.material.map.wrapS = mesh.material.map.wrapT =
            THREE.RepeatWrapping;
          const geom = mesh.geometry.index
            ? mesh.geometry.toNonIndexed()
            : mesh.geometry;
          if (geom !== mesh.geometry) {
            mesh.geometry.dispose();
            mesh.geometry = geom;
          }
          const points = geom.attributes.position,
            normals = geom.attributes.normal,
            uv = new Float32Array(points.count * 2);
          for (let i = 0; i < points.count; i++) {
            const values = [points.getX(i), points.getY(i), points.getZ(i)],
              ns = [
                Math.abs(normals.getX(i)),
                Math.abs(normals.getY(i)),
                Math.abs(normals.getZ(i)),
              ],
              axis = ns.indexOf(Math.max(...ns));
            const axes = [0, 1, 2].filter((a) => a !== axis);
            uv[i * 2] = values[axes[0]];
            uv[i * 2 + 1] = values[axes[1]];
          }
          geom.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
        }
        mesh.userData.partId = p.id;
        preparePreviewMesh(mesh, rt.renderer);
        mesh.userData.sourcePart = p;
        mesh.userData.designOffset = {
          x: (low[0] + high[0]) / 2,
          y: (low[1] + high[1]) / 2,
          z: low[2],
        };
        rt.group.add(mesh);
      }
      if (!rt.hadDesign) rt.needsFit = true;
    }
    rt.hadDesign = !!design;
    setVersion((n) => n + 1);
  }, [design, modelUrl]);
  useEffect(() => {
    if (!modelUrl || !runtime.current) {
      setLoading(false);
      pendingReady.current = null;
      return;
    }
    const rt = runtime.current,
      abort = new AbortController();
    const timeout = AbortSignal.timeout(180000);
    let alive = true;
    const owner = modelDocument ? "editable-scene" : assetKey || modelUrl;
    if (contentOwner.current !== owner && !modelDocument && !retainPrevious) {
      // 换素材时不能把上一件家具显示在新名称下；同一场景更新则保留当前画面。
      rt.gizmo.detach();
      dispose(rt.group);
      rt.group.clear();
      setHasContent(false);
      rt.render();
    }
    pendingReady.current = null;
    rt.selection.visible = false;
    setLoading(true);
    setError("");
    const manager = new THREE.LoadingManager();
    manager.setURLModifier((url) => {
      if (url.startsWith("blob:") || url.startsWith("data:")) return url;
      throw Error("此 GLB 引用了外部资源，请使用内嵌纹理的 GLB。");
    });
    const load = async () => {
      const response = await fetch(modelUrl, {
        signal: AbortSignal.any([abort.signal, timeout]),
      });
      if (!response.ok) throw Error("模型无法读取，请刷新素材库后重试。");
      const buffer = await response.arrayBuffer();
      if (!alive) return;
      const gltf = await new GLTFLoader(manager).parseAsync(buffer, "");
      if (alive && modelDocument) {
        await applyDesignFurniture(gltf.scene, {
          rooms: modelDocument.layout.rooms,
          furniture: modelDocument.furniture.items,
        }, abort.signal);
      }
      repairLegacyWallMaterials(gltf.scene);
      if (!alive) {
        dispose(gltf.scene);
        return;
      }
      // 背景精细模型到达时，不打断正在进行的鼠标手势。
      while (alive && (rt.directDragging || rt.gizmo.dragging))
        await new Promise((resolve) => setTimeout(resolve, 50));
      if (!alive) {
        dispose(gltf.scene);
        return;
      }
      const bounds = new THREE.Box3().setFromObject(gltf.scene),
        size = bounds.getSize(new THREE.Vector3()),
        center = bounds.getCenter(new THREE.Vector3());
      if (bounds.isEmpty() || ![...size].every(Number.isFinite)) {
        dispose(gltf.scene);
        throw Error("模型中没有可预览的有效几何体。");
      }
      if (modelDocument) {
        const origin = planOrigin(modelDocument);
        rt.liveOrigin ||= origin;
        gltf.scene.position.set(
          origin.x - rt.liveOrigin.x,
          0,
          origin.y - rt.liveOrigin.y,
        );
      } else
        gltf.scene.position.sub(
          new THREE.Vector3(center.x, bounds.min.y, center.z),
        );
      let meshes = 0,
        triangles = 0;
      gltf.scene.traverse((o) => {
        if (o.isMesh) {
          preparePreviewMesh(o, rt.renderer);
          meshes++;
          triangles +=
            (o.geometry.index?.count ||
              o.geometry.attributes.position?.count ||
              0) / 3;
        }
      });
      if (cutaway || modelDocument) {
        installFixtureLights(gltf.scene);
        installCutaway(gltf.scene);
        updateCutaway(gltf.scene, rt.camera, { enabled: cutaway });
      }
      if (modelDocument) installEditProxies(gltf.scene, modelDocument);
      const firstLoad = !rt.group.children.length;
      rt.cancelDirectDrag?.();
      if (rt.gizmo.dragging) callbacks.current.onSceneGesture?.("cancel");
      rt.gizmo.detach();
      clearLiveArchitecture(rt);
      rt.modelDocument = modelDocument;
      rt.liveLayers = modelDocument
        ? bindLiveLayers(gltf.scene, modelDocument)
        : new Map();
      rt.liveDoors = modelDocument
        ? bindLiveDoors(gltf.scene, modelDocument)
        : new Map();
      rt.liveLights = modelDocument
        ? bindLiveLights(gltf.scene, modelDocument)
        : new Map();
      rt.liveGroups = modelDocument
        ? bindLiveFurniture(gltf.scene, modelDocument)
        : null;
      if (rt.liveGroups && callbacks.current.liveDocument)
        syncLiveFurniture(rt.liveGroups, callbacks.current.liveDocument);
      const selection = callbacks.current.liveSelection;
      const selectedItem = selection?.type === "furniture"
        ? callbacks.current.liveDocument?.furniture.items[selection.index] : null;
      setCutawaySelection(gltf.scene, selectedItem && !selectedItem.edit_hidden
        ? rt.liveGroups?.get(liveKey(selectedItem, selection.index)) : null);
      if (modelDocument) updateCutaway(gltf.scene, rt.camera, { enabled: cutaway });
      dispose(rt.group);
      rt.group.clear();
      rt.group.add(gltf.scene);
      contentOwner.current = owner;
      rt.needsFit =
        firstLoad || (!cutaway && !modelDocument && !retainPrevious);
      callbacks.current.onInfo?.({
        dimensions: [size.x, size.z, size.y],
        meshes,
        triangles: Math.round(triangles),
        bytes: buffer.byteLength,
      });
      pendingReady.current = modelUrl;
      setVersion((n) => n + 1);
    };
    load()
      .catch((e) => {
        if (alive) {
          const message = timeout.aborted
            ? "模型加载等待超时，请重试。设计数据已保留。"
            : e.message || "模型预览失败";
          setError(message);
          callbacks.current.onModelError?.(message, modelUrl);
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
      abort.abort();
    };
  }, [modelUrl, loadRevision]);
  const placing = !!placement;
  useEffect(() => {
    const rt = runtime.current;
    if (!rt || !placing) return;
    const previous = { ...rt.controls.mouseButtons };
    rt.controls.mouseButtons.MIDDLE = THREE.MOUSE.ROTATE;
    return () => {
      rt.controls.mouseButtons = previous;
    };
  }, [placing]);
  useEffect(() => {
    const rt = runtime.current;
    if (!rt) return;
    if (placement) rt.gizmo.detach();
    if (!placement?.item || !rt.liveOrigin) return;
    const item = placement.item;
    const points = furnitureCorners(item).map(
      (p) =>
        new THREE.Vector3(p.x - rt.liveOrigin.x, 0.035, p.y - rt.liveOrigin.y),
    );
    points.push(points[0].clone());
    const geometry = new THREE.BufferGeometry().setFromPoints(points);
    const material = new THREE.LineBasicMaterial({
      color: placement.valid ? 0x059669 : 0xef4444,
      depthTest: false,
    });
    const marker = new THREE.Line(geometry, material);
    marker.renderOrder = 1000;
    rt.scene.add(marker);
    let volume;
    if (["architecture", "light"].includes(placement.kind)) {
      const box = new THREE.BoxGeometry(item.width, item.height, item.depth);
      volume = new THREE.LineSegments(new THREE.EdgesGeometry(box), material);
      box.dispose();
      volume.position.set(
        item.x - rt.liveOrigin.x,
        (item.elevation || 0) + item.height / 2,
        item.y - rt.liveOrigin.y,
      );
      volume.rotation.y = (-item.rotation * Math.PI) / 180;
      volume.renderOrder = 1000;
      rt.scene.add(volume);
    }
    rt.render();
    return () => {
      rt.scene.remove(marker);
      if (volume) {
        rt.scene.remove(volume);
        volume.geometry.dispose();
      }
      geometry.dispose();
      material.dispose();
      rt.render();
    };
  }, [placement, version]);
  useEffect(() => {
    const rt = runtime.current;
    if (!rt || !modelDocument) return;
    rt.group.children.forEach((model) =>
      updateCutaway(model, rt.camera, { enabled: cutaway }),
    );
    rt.render();
  }, [cutaway, version]);
  useEffect(() => {
    const rt = runtime.current;
    if (!rt) return;
    rt.lighting.apply(night);
    rt.lighting.fit(rt.group);
    rt.group.children.forEach((model) => updateFixtureLights(model, night));
    rt.render();
  }, [night, version]);
  useEffect(() => {
    const rt = runtime.current;
    if (!rt) return;
    let picked = null;
    if (rt.liveGroups && liveDocument && !rt.gizmo.dragging) {
      syncLiveFurniture(rt.liveGroups, liveDocument);
      if (liveSelection?.type === "furniture") {
        const item = liveDocument.furniture.items[liveSelection.index];
        if (item && !item.edit_hidden)
          picked = rt.liveGroups.get(liveKey(item, liveSelection.index));
      }
    }
    // 即使拖动的是结构手柄，家具位置也从同一草稿更新。
    if (rt.liveGroups && liveDocument && rt.gizmo.object === rt.editHandle)
      syncLiveFurniture(rt.liveGroups, liveDocument);
    if (liveDocument) {
      syncLiveLayers(rt.liveLayers, liveDocument);
      syncLiveLights(rt.liveLights, liveDocument);
      if (rt.liveDoors && rt.modelDocument)
        syncLiveDoors(rt.liveDoors, rt.modelDocument, liveDocument);
      updateLiveArchitecture(rt, liveDocument, cutaway, night);
      setOverheadLightsVisible(
        rt.architectureOverlay || rt.group.children[0],
        showOverheadLights,
      );
      if (rt.modelDocument && !rt.architectureOverlay) {
        const visual = liveSceneSnapshot(
          rt.modelDocument,
          liveDocument,
          liveCapabilities(rt),
        );
        syncFixtureParameters(rt.group.children[0], visual.layout.lights);
        updateFixtureLights(rt.group.children[0], night);
      }
    }
    if (modelDocument) {
      const model = rt.group.children[0];
      const selectedItem = liveSelection?.type === "furniture"
        ? liveDocument?.furniture.items[liveSelection.index] : null;
      // A drag temporarily skips gizmo rebinding; keep its selected appliance
      // revealed throughout the gesture instead of depending on `picked`.
      setCutawaySelection(model, selectedItem && !selectedItem.edit_hidden
        ? rt.liveGroups?.get(liveKey(selectedItem, liveSelection.index)) : null);
      updateCutaway(model, rt.camera, { enabled: cutaway, furnitureOnly: true });
      // 家具、灯具和剖切按草稿实时变化。纯镜头旋转继续复用已有阴影。
      rt.renderer.shadowMap.needsUpdate = rt.renderer.shadowMap.enabled;
      updateRoomHighlight(rt, liveDocument, liveSelection);
    }
    else clearRoomHighlight(rt);
    for (const mesh of rt.group.children) {
      mesh.visible = !solo || !selected || mesh.userData.partId === selected;
      if (mesh.userData.partId === selected && selected) picked = mesh;
    }
    if (
      picked &&
      transformMode &&
      callbacks.current.onTransform &&
      !picked.userData.sourcePart?.edit_locked &&
      !(
        picked.userData.liveFurniture &&
        liveDocument?.furniture.items[liveSelection?.index]?.edit_locked
      )
    ) {
      rt.gizmo.setMode(transformMode);
      rt.gizmo.showX = transformMode !== "rotate";
      rt.gizmo.showZ = transformMode !== "rotate";
      rt.gizmo.showY = true;
      rt.gizmo.attach(picked);
    } else if (
      modelDocument &&
      liveSelection &&
      onSceneGesture &&
      liveEditable &&
      (!loading || rt.group.children.length > 0)
    ) {
      const pose = scenePose(liveDocument, liveSelection);
      const object =
        liveSelection.type === "furniture"
          ? liveDocument.furniture.items[liveSelection.index]
          : liveDocument.layout[liveSelection.type]?.[liveSelection.index];
      if (
        pose &&
        !object?.edit_locked &&
        !object?.edit_hidden &&
        transformMode &&
        !(liveSelection.type === "furniture" && transformMode === "rotate") &&
        sceneModes(liveSelection.type).includes(transformMode)
      ) {
        if (!rt.gizmo.dragging) {
          rt.editHandle.position.set(
            pose.x - rt.liveOrigin.x,
            pose.elevation,
            pose.y - rt.liveOrigin.y,
          );
          rt.editHandle.rotation.set(
            0,
            -THREE.MathUtils.degToRad(pose.rotation),
            0,
          );
          rt.editHandle.scale.set(1, 1, 1);
        }
        rt.gizmo.setMode(transformMode);
        rt.gizmo.setSpace(
          ["walls", "openings"].includes(liveSelection.type) ||
            transformMode === "scale"
            ? "local"
            : "world",
        );
        rt.gizmo.showX = transformMode !== "rotate";
        rt.gizmo.showZ =
          transformMode !== "rotate" && liveSelection.type !== "openings";
        rt.gizmo.showY =
          liveSelection.type === "rooms"
            ? transformMode === "rotate"
            : liveSelection.type === "walls"
              ? transformMode !== "translate"
              : liveSelection.type === "openings"
                ? transformMode === "scale" || object.kind === "window"
                : true;
        if (rt.gizmo.object !== rt.editHandle) rt.gizmo.attach(rt.editHandle);
      } else rt.gizmo.detach();
    } else rt.gizmo.detach();
    if (rt.structureSelection) {
      const bounds = ["walls", "openings", "lights"].includes(liveSelection?.type)
        ? objectFocusBounds(liveDocument, liveSelection, rt.liveOrigin)
        : null;
      rt.structureSelection.visible = !!bounds;
      if (bounds) rt.structureSelection.box.copy(bounds);
    }
    rt.selection.visible = !!picked;
    rt.selection.material.color.set(
      movementFeedback?.warning ? 0xd97736 : 0x2d8b65,
    );
    if (picked) rt.selection.setFromObject(picked);
    rt.grid.visible = gridVisible;
    if (
      rt.needsFit ||
      rt.lastView !== view ||
      rt.lastFrame !== frame ||
      rt.lastSolo !== solo ||
      (solo && rt.lastSelected !== selected)
    ) {
      fit(rt, view);
      rt.needsFit = false;
    }
    rt.lastView = view;
    rt.lastFrame = frame;
    rt.lastSolo = solo;
    rt.lastSelected = selected;
    rt.render();
  }, [
    selected,
    movementFeedback,
    solo,
    gridVisible,
    view,
    frame,
    version,
    frontDirection,
    transformMode,
    liveDocument,
    liveSelection,
    liveEditable,
    loading,
    cutaway,
    night,
    showOverheadLights,
  ]);
  useEffect(() => {
    const rt = runtime.current;
    const target = pendingDocument || liveDocument;
    if (sceneStatus && rt?.modelDocument && target)
      rt.objectFeedback?.update(
        liveSceneSnapshot(rt.modelDocument, target, liveCapabilities(rt)),
        target,
        sceneStatus.phase,
        liveSelection,
      );
  }, [
    liveDocument,
    pendingDocument,
    version,
    sceneStatus?.phase,
    liveSelection,
  ]);
  useEffect(() => {
    const rt = runtime.current;
    const url = pendingReady.current;
    if (!rt || !url || url !== modelUrl) return;
    // 以首次真实渲染为完成标记，避免解析完成却还没出现画面，或出现后仍读条。
    rt.renderNow();
    pendingReady.current = null;
    setHasContent(true);
    setLoading(false);
    callbacks.current.onModelReady?.(url, liveCapabilities(rt));
  }, [version, modelUrl]);
  // 结构对象也有可见选框，完整墙体下仍可辨认定位目标。
  const objectOutline = useRef(null);
  useEffect(() => {
    const rt = runtime.current;
    if (!rt || !modelDocument) return;
    const helper = new THREE.Box3Helper(new THREE.Box3(), 0x168a68);
    helper.visible = false;
    helper.material.depthTest = false;
    helper.material.transparent = true;
    helper.material.opacity = 0.9;
    helper.renderOrder = 1000;
    helper.raycast = () => {};
    objectOutline.current = helper;
    rt.scene.add(helper);
    return () => {
      objectOutline.current = null;
      rt.scene.remove(helper);
      helper.geometry.dispose();
      helper.material.dispose();
    };
  }, [modelDocument, version]);
  useEffect(() => {
    const rt = runtime.current;
    const helper = objectOutline.current;
    if (!rt || !helper) return;
    const box =
      liveDocument && liveSelection && rt.group.children.length
        ? objectFocusBounds(liveDocument, liveSelection, rt.liveOrigin)
        : null;
    if (box && liveSelection.type === "lights" && !rt.architectureOverlay) {
      const light = liveDocument.layout.lights[liveSelection.index];
      const pivot = rt.liveLights?.get(light?.id);
      const bounds = new THREE.Box3();
      pivot?.traverseVisible((node) => {
        if (node.isMesh && !node.userData.editor_proxy)
          bounds.expandByObject(node);
      });
      if (!bounds.isEmpty()) box.copy(bounds).expandByScalar(0.025);
    }
    helper.visible = !!box;
    // 拖动只更新包围盒，避免每帧销毁并创建选框几何与材质。
    if (box) helper.box.copy(box);
    rt.render();
  }, [liveDocument, liveSelection, modelDocument, version, showOverheadLights]);
  const lastFocus = useRef(null);
  useEffect(() => {
    const rt = runtime.current;
    if (
      !rt ||
      !focusRequest ||
      loading ||
      !rt.group.children.length ||
      lastFocus.current === focusRequest.token
    )
      return;
    const box = objectFocusBounds(liveDocument, focusRequest, rt.liveOrigin);
    if (!box) return;
    lastFocus.current = focusRequest.token;
    return focusCamera(
      rt,
      box,
      window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    );
  }, [focusRequest, loading, version, liveDocument]);
  const liveObject =
    liveSelection &&
    liveDocument &&
    (liveSelection.type === "furniture"
      ? liveDocument.furniture.items
      : liveDocument.layout[liveSelection.type])?.[liveSelection.index];
  return (
    <div
      className="diy-preview-wrap"
      aria-busy={loading}
      data-selected-room={
        liveSelection?.type === "rooms" ? liveObject?.id : undefined
      }
    >
      <ContextRecovery
        target={() => runtime.current?.renderer.domElement}
        onLost={() => {
          runtime.current?.cancelDirectDrag?.();
          runtime.current?.gizmo.reset();
          callbacks.current.onSceneGesture?.("cancel");
          if (runtime.current) runtime.current.controls.enabled = true;
        }}
        onRestored={() => {
          runtime.current?.render();
          setVersion((n) => n + 1);
        }}
      />
      <div
        ref={host}
        className="diy-preview"
        aria-label={
          modelDocument
            ? "户型三维编辑画布"
            : modelUrl
              ? "GLB 模型三维预览"
              : "DIY 素材三维预览"
        }
      />
      {whiteModel && !loading && !error && <WhiteModelCaption />}
      <div className="diy-view-toolbar" aria-label="模型查看工具" hidden={!modelDocument && !design && !modelUrl}>
        {modelDocument ? (
          <>
            {!placement && (
              <label className="scene-toolbar-select">
                操作
                <select
                  aria-label="三维操作方式"
                  value={transformMode || "direct"}
                  onChange={(e) => setTransformMode(e.target.value)}
                >
                  <option value="direct">选中后拖动</option>
                  <option value="orbit">浏览视角</option>
                  {[
                    ["translate", "精确移动"],
                    ["rotate", "旋转结构"],
                    ["scale", "缩放对象"],
                  ]
                    .filter(
                      ([mode]) =>
                        !(
                          mode === "rotate" &&
                          liveSelection?.type === "furniture"
                        ),
                    )
                    .map(([mode, label]) => (
                      <option
                        key={mode}
                        value={mode}
                        disabled={
                          !liveEditable ||
                          !liveSelection ||
                          !liveObject ||
                          liveObject.edit_locked ||
                          liveObject.edit_hidden ||
                          !sceneModes(liveSelection.type).includes(mode)
                        }
                      >
                        {label}
                      </option>
                    ))}
                </select>
              </label>
            )}
            <label className="scene-toolbar-select">
              视角
              <select
                aria-label="三维观察视角"
                value={view}
                onChange={(e) => {
                  setView(e.target.value);
                  setFrame((n) => n + 1);
                }}
              >
                {Object.entries(views).map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <button onClick={() => setFrame((n) => n + 1)}>居中</button>
          </>
        ) : (
          <>
            {!placement &&
              ((design && onTransform) || (modelDocument && onSceneGesture)) &&
              [
                ...(modelDocument
                  ? [
                      ["direct", "选中后拖动"],
                      ["orbit", "浏览视角"],
                    ]
                  : []),
                ["translate", "移动部件"],
                ["rotate", "旋转部件"],
                ["scale", "缩放部件"],
              ]
                .filter(
                  ([id]) =>
                    !(
                      modelDocument &&
                      liveSelection?.type === "furniture" &&
                      id === "rotate"
                    ),
                )
                .map(([id, label]) => (
                  <button
                    key={id}
                    disabled={
                      modelDocument
                        ? !["direct", "orbit"].includes(id) &&
                          (!liveEditable ||
                            !liveSelection ||
                            !liveObject ||
                            liveObject.edit_locked ||
                            liveObject.edit_hidden ||
                            (id !== "direct" &&
                              !sceneModes(liveSelection.type).includes(id)))
                        : !selected
                    }
                    aria-pressed={transformMode === id}
                    onClick={() =>
                      setTransformMode(
                        transformMode === id
                          ? modelDocument
                            ? "direct"
                            : null
                          : id,
                      )
                    }
                  >
                    {modelDocument ? label.replace("部件", "对象") : label}
                  </button>
                ))}
            {Object.entries(views).map(([id, label]) => (
              <button
                key={id}
                aria-pressed={view === id}
                onClick={() => {
                  setView(id);
                  setFrame((n) => n + 1);
                }}
              >
                {label}
              </button>
            ))}
            <button onClick={() => setFrame((n) => n + 1)}>适配模型</button>
          </>
        )}
        <button
          type="button"
          aria-pressed={gridVisible}
          title={gridVisible ? "隐藏网格" : "显示网格"}
          onClick={() => setGridVisible(!gridVisible)}
        >
          网格
        </button>
        {!modelUrl && !modelDocument && (
          <button
            disabled={!selected}
            aria-pressed={solo}
            onClick={() => setSolo(!solo)}
          >
            只看选中
          </button>
        )}
      </div>
      <span className="diy-preview-hint" hidden={!modelDocument && !design && !modelUrl}>
        {placement
          ? placement.kind === "light"
            ? "点击放置灯具 · 绿色可放置 · Esc 取消"
            : placement.kind === "architecture" && placement.walls
              ? "点击墙面安装 · 绿色可放置 · 红色表示冲突 · Esc 取消"
              : "绿色可放置 · 红色表示冲突 · R 旋转 · Esc 取消"
          : modelDocument
            ? "点选后拖动 · 拖动空白处旋转视角 · 滚轮缩放"
            : "拖动旋转 · 滚轮缩放"}
        {!modelUrl && !modelDocument && " · 点选部件"}
      </span>
      {!modelDocument && (
        <OperationStatus
          active={!managedLoading && loading && !(retainPrevious && hasContent)}
          failed={!!error}
          cancelled={!modelUrl}
          operationKey={modelUrl}
          successLabel="模型已载入"
          className="diy-preview-message"
          label={hasContent ? "正在更新模型细节" : "正在加载精细模型"}
          detail="完成后将在当前预览区显示。"
          background={hasContent}
        />
      )}
      {!modelDocument && retainPrevious && hasContent && loading && !error && (
        <div className="model-transition-note" role="status">
          正在载入新款…
          <small>暂时显示上一款，载入后自动切换。</small>
          <i className="object-loading-rail" aria-hidden="true" />
        </div>
      )}
      {error && (
        <div className="diy-preview-message" role="alert">
          {error}
        </div>
      )}
      {!design && !modelUrl && !modelDocument && (
        <div className="diy-preview-empty">
          {emptyContent || (
            <>
              <strong>从一个想法开始</strong>
              <span>输入描述让 AI 设计，或从左侧选择已有素材。</span>
            </>
          )}
        </div>
      )}
    </div>
  );
}
