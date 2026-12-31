import * as THREE from "three";
import { createPickCycle, sameTarget } from "../editor/objectPicking.js";
import { installFurniturePlacement } from "../editor/scenePlacement.js";
import { installDirectDrag } from "../editor/directSceneDrag.js";
import { planOrigin, selectionFromHit } from "../editor/liveModel.js";
import { objectFocusBounds } from "../editor/objectFocus.js";

export function installPreviewInput(rt, callbacks, editableScene) {
  const { renderer, camera, controls, group, scene, gizmo, render } = rt;
  let down;
  const pointerDown = (e) => {
    down = e.button === 0 && e.isPrimary ? [e.clientX, e.clientY] : null;
  };
  const resetPointer = () => {
    down = null;
    clearHover();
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
    for (const hit of ray.intersectObjects(
      group.children.filter((c) => c.visible),
      true,
    )) {
      let data = {},
        object = hit.object;
      while (object && object !== group && object.visible) {
        data = { ...object.userData, ...data };
        object = object.parent;
      }
      if (object !== group) continue;
      if (!cb.onObjectSelect) {
        if (data.partId) return [{ point: hit.point, data }];
        continue;
      }
      if (!origin || !cb.liveDocument) continue;
      // Hidden fixture proxies and cut-away openings must not cover visible objects.
      if (data.editor_proxy && data.fixture_id && cb.selectionType !== "lights")
        continue;
      if (
        data.editor_proxy &&
        data.opening_index != null &&
        cb.cutaway &&
        hit.point.y > 1.2
      )
        continue;
      const p = group.children[0].worldToLocal(hit.point.clone());
      data.point = { x: p.x + origin.x, y: p.z + origin.y };
      const target = selectionFromHit(data, rt.modelDocument, cb.liveDocument);
      if (!target || (cb.canSelect && !cb.canSelect(target.type))) continue;
      hits.push({ point: hit.point, data, target });
      if (!all || target.type === "rooms" || target.type === "walls") break;
    }
    return hits;
  };
  const pick = (e) => {
    const selected = callbacks.current.liveSelection;
    if (!cycle.preferSelected(e, selected)) return pickStack(e)[0];
    const hits = pickStack(e, true);
    return hits.find((h) => sameTarget(h.target, selected)) ?? hits[0];
  };
  const onTap = (e) => {
    const cb = callbacks.current;
    if (cb.placement) return;
    const hits = pickStack(e, !!cb.onObjectSelect);
    if (!cb.onObjectSelect) {
      if (hits.length) cb.onSelect?.(hits[0].data.partId);
      return;
    }
    const target = cycle(
      hits.map((h) => h.target),
      e,
      cb.liveSelection,
    );
    const hit = hits.find((h) => sameTarget(h.target, target));
    cb.onObjectSelect(hit?.data ?? null, rt.modelDocument);
  };
  const hover = new THREE.Box3Helper(new THREE.Box3(), 0x59b692);
  hover.visible = false;
  let hoverFrame;
  const clearHover = () => {
    cancelAnimationFrame(hoverFrame);
    if (hover.visible) {
      hover.visible = false;
      renderer.domElement.style.cursor = "";
      render();
    }
  };
  const showHover = (e) => {
    if (
      down &&
      (e.buttons === 0 ||
        Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5)
    )
      down = null;
    if (!callbacks.current.onObjectSelect || e.pointerType === "touch") return;
    if (e.buttons || gizmo.axis || callbacks.current.placement)
      return clearHover();
    cancelAnimationFrame(hoverFrame);
    hoverFrame = requestAnimationFrame(() => {
      const hit = pick(e);
      const bounds =
        hit &&
        objectFocusBounds(
          callbacks.current.liveDocument,
          hit.target,
          rt.liveOrigin,
        );
      if (!bounds) return clearHover();
      hover.box.copy(bounds);
      hover.visible = true;
      renderer.domElement.style.cursor = "pointer";
      render();
    });
  };
  if (editableScene) {
    rt.structureSelection = new THREE.Box3Helper(new THREE.Box3(), 0x17684a);
    rt.structureSelection.visible = false;
    scene.add(hover, rt.structureSelection);
    renderer.domElement.addEventListener("pointermove", showHover);
    renderer.domElement.addEventListener("pointerleave", clearHover);
    renderer.domElement.addEventListener("pointerdown", clearHover, true);
    controls.addEventListener("change", clearHover);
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
  renderer.domElement.addEventListener("pointercancel", resetPointer);
  window.addEventListener("blur", resetPointer);
  return () => {
    cancelAnimationFrame(hoverFrame);
    renderer.domElement.removeEventListener("pointermove", showHover);
    renderer.domElement.removeEventListener("pointerleave", clearHover);
    renderer.domElement.removeEventListener("pointerdown", clearHover, true);
    controls.removeEventListener("change", clearHover);
    scene.remove(hover);
    hover.dispose();
    if (rt.structureSelection) {
      scene.remove(rt.structureSelection);
      rt.structureSelection.dispose();
    }
    removePlacement();
    removeDirectDrag();
    renderer.domElement.removeEventListener("pointerdown", pointerDown);
    renderer.domElement.removeEventListener("pointerup", pointerUp);
    renderer.domElement.removeEventListener("pointercancel", resetPointer);
    window.removeEventListener("blur", resetPointer);
  };
}
