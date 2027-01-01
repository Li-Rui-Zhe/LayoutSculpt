import { fit, mountPreview } from "./previewRuntime.js";
import { buildDesignParts } from "./designParts.js";
import { disposeModel } from "../viewer/modelResources.js";
import { displayApiError, localError } from "../apiErrors.js";
import { useTranslation } from "react-i18next";
import OperationStatus from "../components/OperationStatus.jsx";
import WhiteModelCaption from "../components/WhiteModelCaption.jsx";
import ContextRecovery from "../viewer/ContextRecovery.jsx";
import { useEffect, useImperativeHandle, useRef, useState } from "react";
import * as THREE from "three";
import {
  preparePreviewMesh,
} from "../viewer/previewLighting.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import {
  installFixtureLights,
  setOverheadLightsVisible,
  updateFixtureLights,
} from "../viewer/fixtureLights.js";
import {
  installCutaway,
  updateCutaway,
  setCutawaySelection,
} from "../viewer/cutaway.js";
import { applyDesignFurniture } from "../viewer/designFurniture.js";
import { designIssues } from "./design.js";
import "./diy.css";
import {
  bindLiveFurniture,
  syncLiveFurniture,
  liveKey,
  planOrigin,
  installEditProxies,
} from "../editor/liveModel.js";
import { furnitureCorners } from "../editor/geometry.js";
import {
  clearRoomHighlight,
  updateRoomHighlight,
} from "../editor/roomSelection.js";
import { scenePose, sceneModes } from "../editor/sceneEdits.js";
import { objectFocusBounds, focusCamera } from "../editor/objectFocus.js";
import "../editor/sceneObjectFeedback.css";
import { bindLiveDoors, syncLiveDoors } from "../editor/liveDoors.js";
import {
  liveSceneSnapshot,
  liveCapabilities,
} from "../editor/liveSceneUpdates.js";
import { syncFixtureParameters } from "../viewer/fixtureLights.js";
import { bindLiveLights, syncLiveLights } from "../editor/liveLights.js";
import { bindLiveLayers, syncLiveLayers } from "../editor/liveLayers.js";
import {
  updateLiveArchitecture,
  clearLiveArchitecture,
} from "../editor/liveArchitecture.js";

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
  const { t } = useTranslation();
  const views = {
    perspective: t("modelView.perspective"),
    front: t("modelView.front"),
    side: t("modelView.side"),
    top: t("modelView.top"),
  };
  const host = useRef(null),
    runtime = useRef(null),
    callbacks = useRef({ onSelect, onInfo, onObjectSelect, onTransform });
  useImperativeHandle(
    snapshotRef,
    () => () => {
      const rt = runtime.current;
      if (!rt?.group.children.length) return null;
      rt.renderer.render(rt.scene, rt.camera);
      return rt.renderer.domElement.toDataURL("image/png");
    },
    [],
  );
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
    return mountPreview({
      container: host.current,
      callbacks,
      runtime,
      viewRef,
      frontDirection,
      modelDocument,
      cutaway,
      onUnavailable() {
        const failure = localError("diy.value3DPreviewIsUnavailableOn");
        setError(failure);
        callbacks.current.onModelError?.(failure);
      },
    });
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
      setError({ localKey: "diy.invalidParametersShowingTheLastValid" });
      return;
    }
    rt.gizmo.detach();
    disposeModel(rt.group);
    rt.group.clear();
    setError("");
    if (design) {
      buildDesignParts(rt, design);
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
      disposeModel(rt.group);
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
      throw localError("diy.thisGlbLinksToExternalResources");
    });
    const load = async () => {
      const response = await fetch(modelUrl, {
        signal: AbortSignal.any([abort.signal, timeout]),
      });
      if (!response.ok) throw localError("diy.cannotReadTheModelRefreshThe");
      const buffer = await response.arrayBuffer();
      if (!alive) return;
      const gltf = await new GLTFLoader(manager).parseAsync(buffer, "");
      if (alive && modelDocument) {
        await applyDesignFurniture(gltf.scene, modelDocument, abort.signal);
      }
      if (!alive) {
        disposeModel(gltf.scene);
        return;
      }
      // 背景精细模型到达时，不打断正在进行的鼠标手势。
      while (alive && (rt.directDragging || rt.gizmo.dragging))
        await new Promise((resolve) => setTimeout(resolve, 50));
      if (!alive) {
        disposeModel(gltf.scene);
        return;
      }
      const bounds = new THREE.Box3().setFromObject(gltf.scene),
        size = bounds.getSize(new THREE.Vector3()),
        center = bounds.getCenter(new THREE.Vector3());
      if (bounds.isEmpty() || ![...size].every(Number.isFinite)) {
        disposeModel(gltf.scene);
        throw localError("diy.noValidGeometryToPreview");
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
      const selectedItem =
        selection?.type === "furniture"
          ? callbacks.current.liveDocument?.furniture.items[selection.index]
          : null;
      setCutawaySelection(
        gltf.scene,
        selectedItem && !selectedItem.edit_hidden
          ? rt.liveGroups?.get(liveKey(selectedItem, selection.index))
          : null,
      );
      if (modelDocument)
        updateCutaway(gltf.scene, rt.camera, { enabled: cutaway });
      disposeModel(rt.group);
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
            ? localError("diy.loadingTimedOutTryAgainYour")
            : e.message ? e : localError("diy.modelPreviewFailed");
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
      const selectedItem =
        liveSelection?.type === "furniture"
          ? liveDocument?.furniture.items[liveSelection.index]
          : null;
      // A drag temporarily skips gizmo rebinding; keep its selected appliance
      // revealed throughout the gesture instead of depending on `picked`.
      setCutawaySelection(
        model,
        selectedItem && !selectedItem.edit_hidden
          ? rt.liveGroups?.get(liveKey(selectedItem, liveSelection.index))
          : null,
      );
      updateCutaway(model, rt.camera, {
        enabled: cutaway,
        furnitureOnly: true,
      });
      // 家具、灯具和剖切按草稿实时变化。纯镜头旋转继续复用已有阴影。
      rt.renderer.shadowMap.needsUpdate = rt.renderer.shadowMap.enabled;
      updateRoomHighlight(rt, liveDocument, liveSelection);
    } else clearRoomHighlight(rt);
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
      const bounds = ["walls", "openings", "lights"].includes(
        liveSelection?.type,
      )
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
            ? t("modelView.edit")
            : modelUrl
              ? t("modelView.glb")
              : t("modelView.diy")
        }
      />
      {whiteModel && !loading && !error && <WhiteModelCaption />}
      <div
        className="diy-view-toolbar"
        aria-label={t("modelView.tools")}
        hidden={!modelDocument && !design && !modelUrl}
      >
        {modelDocument ? (
          <>
            {!placement && (
              <label className="scene-toolbar-select">
                {t("modelView.mode")}
                <select
                  aria-label={t("modelView.interaction")}
                  value={transformMode || "direct"}
                  onChange={(e) => setTransformMode(e.target.value)}
                >
                  <option value="direct">{t("modelView.direct")}</option>
                  <option value="orbit">{t("modelView.orbit")}</option>
                  {[
                    ["translate", t("modelView.move")],
                    ["rotate", t("modelView.rotate")],
                    ["scale", t("modelView.scale")],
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
              {t("modelView.view")}
              <select
                aria-label={t("modelView.viewpoint")}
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
            <button onClick={() => setFrame((n) => n + 1)}>
              {t("modelView.center")}
            </button>
          </>
        ) : (
          <>
            {!placement &&
              ((design && onTransform) || (modelDocument && onSceneGesture)) &&
              [
                ...(modelDocument
                  ? [
                      ["direct", t("modelView.direct")],
                      ["orbit", t("modelView.orbit")],
                    ]
                  : []),
                [
                  "translate",
                  modelDocument
                    ? t("modelView.moveObject")
                    : t("modelView.movePart"),
                ],
                [
                  "rotate",
                  modelDocument
                    ? t("modelView.rotateObject")
                    : t("modelView.rotatePart"),
                ],
                [
                  "scale",
                  modelDocument
                    ? t("modelView.scale")
                    : t("modelView.scalePart"),
                ],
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
                    {label}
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
            <button onClick={() => setFrame((n) => n + 1)}>
              {t("modelView.fit")}
            </button>
          </>
        )}
        <button
          type="button"
          aria-pressed={gridVisible}
          title={
            gridVisible ? t("modelView.hideGrid") : t("modelView.showGrid")
          }
          onClick={() => setGridVisible(!gridVisible)}
        >
          {t("modelView.grid")}
        </button>
        {!modelUrl && !modelDocument && (
          <button
            disabled={!selected}
            aria-pressed={solo}
            onClick={() => setSolo(!solo)}
          >
            {t("modelView.isolate")}
          </button>
        )}
      </div>
      <span
        className="diy-preview-hint"
        hidden={!modelDocument && !design && !modelUrl}
      >
        {placement
          ? placement.kind === "light"
            ? t("modelView.placeLight")
            : placement.kind === "architecture" && placement.walls
              ? t("modelView.mount")
              : t("modelView.place")
          : modelDocument
            ? t("modelView.drag")
            : t("modelView.rotateView")}
        {!modelUrl && !modelDocument && t("modelView.pick")}
      </span>
      {!modelDocument && (
        <OperationStatus
          active={!managedLoading && loading && !(retainPrevious && hasContent)}
          failed={!!error}
          cancelled={!modelUrl}
          operationKey={modelUrl}
          successLabel={t("modelView.loaded")}
          className="diy-preview-message"
          label={hasContent ? t("modelView.updating") : t("modelView.loading")}
          detail={t("modelView.here")}
          background={hasContent}
        />
      )}
      {!modelDocument && retainPrevious && hasContent && loading && !error && (
        <div className="model-transition-note" role="status">
          {t("modelView.next")}
          <small>{t("modelView.switch")}</small>
          <i className="object-loading-rail" aria-hidden="true" />
        </div>
      )}
      {error && (
        <div className="diy-preview-message" role="alert">
          {displayApiError(error, t)}
        </div>
      )}
      {!design && !modelUrl && !modelDocument && (
        <div className="diy-preview-empty">
          {emptyContent || (
            <>
              <strong>{t("modelView.start")}</strong>
              <span>{t("modelView.describe")}</span>
            </>
          )}
        </div>
      )}
    </div>
  );
}
