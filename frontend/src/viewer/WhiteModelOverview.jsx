import { displayApiError } from "../apiErrors.js";
import { useTranslation } from "react-i18next";
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { frameBounds } from "./viewFraming.js";
import { installCutaway, updateCutaway } from "./cutaway.js";
import { createFrameRenderer } from "./frameRenderer.js";
import { interactionQuality } from "./interactionQuality.js";
import {
  disposeInteriorComposer,
  interiorComposer,
  usesSoftwareRenderer,
} from "./interiorRendering.js";
import ContextRecovery from "./ContextRecovery.jsx";
import WhiteModelCaption from "../components/WhiteModelCaption.jsx";

export default function WhiteModelOverview({ project, onRoomChange }) {
  const { t } = useTranslation();
  const host = useRef(null);
  const angles = useRef(null);
  const pickRoom = useRef(null);
  const press = useRef(null);
  const [hovered, setHovered] = useState("");
  const resetView = useRef(null);
  const redraw = useRef(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const container = host.current;
    setError("");
    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true });
    } catch {
      setError({ localKey: "tours.cannotDisplay3DTopView" });
      return;
    }
    const { scene, model, bounds, dispose, primaryLight, hemi } =
      project.createOverviewScene();
    scene.background = new THREE.Color("#d4dedc");
    // 只剖切鸟瞰副本。室内取景和区域图仍使用完整墙体。
    const previews = installCutaway(model);
    updateCutaway(model, null);
    const floors = [];
    model.traverse((mesh) => {
      if (mesh.userData.structure_kind === "ceiling") mesh.visible = false;
      if (
        mesh.isMesh &&
        mesh.visible &&
        mesh.userData.structure_kind === "room"
      )
        floors.push(mesh);
    });
    const center = bounds.getCenter(new THREE.Vector3());
    const size = bounds.getSize(new THREE.Vector3());
    const extent = Math.max(size.length(), 1);
    const birdEye = new THREE.Vector3(0.42, 1.52, 1).normalize();
    const vertical = new THREE.Vector3(0, 1, 0.001).normalize();
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, extent * 6);
    camera.position.copy(center).addScaledVector(birdEye, extent * 2);
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(extent * 4, extent * 4),
      new THREE.ShadowMaterial({ opacity: 0.15, depthWrite: false }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(center.x, bounds.min.y - 0.012, center.z);
    ground.receiveShadow = true;
    scene.add(ground);
    const enhanced =
      !usesSoftwareRenderer(renderer) &&
      renderer.extensions.has("EXT_color_buffer_float");
    hemi.color.set("#f1f6ff");
    hemi.intensity = 2.06;
    primaryLight.color.set("#fff8ec");
    primaryLight.position
      .set(-0.65, 1.7, -0.35)
      .multiplyScalar(Math.max(1, extent * 0.58))
      .add(center);
    primaryLight.shadow.intensity = 0.78;
    if (enhanced) {
      primaryLight.shadow.mapSize.set(2048, 2048);
      primaryLight.shadow.radius = 3;
    }
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = true;
    const pipeline = enhanced
      ? interiorComposer(renderer, scene, camera)
      : null;
    const canvas = renderer.domElement;
    const ray = new THREE.Raycaster();
    pickRoom.current = (event) => {
      const rect = canvas.getBoundingClientRect();
      ray.setFromCamera(
        {
          x: ((event.clientX - rect.left) / rect.width) * 2 - 1,
          y: 1 - ((event.clientY - rect.top) / rect.height) * 2,
        },
        camera,
      );
      const hit = ray.intersectObjects(floors, false)[0];
      return (
        hit &&
        project.rooms.find((room) => room.id === hit.object.userData.room_id)
      );
    };
    canvas.setAttribute("aria-label", t("tours.wholeHomeWhiteModelDragTo"));
    container.appendChild(canvas);
    const controls = new OrbitControls(camera, canvas);
    controls.target.copy(center);
    controls.maxPolarAngle = Math.PI * 0.48;
    controls.minZoom = 0.4;
    controls.maxZoom = 8;
    controls.update();
    controls.saveState();
    const frames = createFrameRenderer(() => {
      if (pipeline) pipeline.composer.render();
      else renderer.render(scene, camera);
    });
    // 低密度屏在静止时提高采样。限制合成缓冲总面积，避免大屏多次分配。
    const ratio = enhanced ? Math.max(1.5, window.devicePixelRatio) : 1;
    let requestedRatio = Math.min(ratio, 2);
    const resizeBuffers = (w, h) => {
      const scale = Math.min(requestedRatio, Math.sqrt(2400000 / (w * h)));
      renderer.setSize(Math.floor(w * scale), Math.floor(h * scale), false);
      pipeline?.composer.setSize(canvas.width, canvas.height);
    };
    const quality = interactionQuality({
      ratio,
      apply(value) {
        requestedRatio = value;
        if (!container.clientWidth || !container.clientHeight) return;
        resizeBuffers(container.clientWidth, container.clientHeight);
        frames.request();
      },
    });
    const resize = () => {
      const { clientWidth: w, clientHeight: h } = container;
      if (!w || !h) return;
      const aspect = w / h;
      const direction = camera.position
        .clone()
        .sub(controls.target)
        .normalize();
      // 俯视时右上角常有门窗。窄屏已有足够留白时仍以画布居中。
      let inset = 0;
      if (direction.y > 0.999 && angles.current) {
        const bar = angles.current;
        const top = bar.offsetTop + bar.offsetHeight + 6;
        const planHeight = (w * size.z) / (size.x * 1.07);
        inset = THREE.MathUtils.clamp(
          2 * top + planHeight - h,
          0,
          Math.min(top, h / 3),
        );
      }
      const usableHeight = h - inset;
      const frame = frameBounds(size, direction, w / usableHeight, 35, 1.07);
      const halfHeight = (frame.halfHeight * h) / usableHeight;
      const shift = (halfHeight * inset) / h;
      camera.top = halfHeight + shift;
      camera.bottom = -halfHeight + shift;
      camera.left = -halfHeight * aspect;
      camera.right = halfHeight * aspect;
      camera.updateProjectionMatrix();
      resizeBuffers(w, h);
      frames.request();
    };
    resetView.current = (top = false) => {
      controls.reset();
      camera.position
        .copy(center)
        .addScaledVector(top ? vertical : birdEye, extent * 2);
      controls.update();
      resize();
    };
    redraw.current = () => {
      renderer.shadowMap.needsUpdate = true;
      pipeline?.composer.reset();
      frames.request();
    };
    controls.addEventListener("change", frames.request);
    controls.addEventListener("start", quality.start);
    controls.addEventListener("end", quality.end);
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    resize();
    return () => {
      observer.disconnect();
      quality.close();
      frames.close();
      controls.dispose();
      resetView.current = null;
      pickRoom.current = null;
      redraw.current = null;
      ground.geometry.dispose();
      ground.material.dispose();
      for (const preview of previews) preview.geometry.dispose();
      if (pipeline) disposeInteriorComposer(pipeline);
      dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    };
  }, [project]);

  function pointerMove(event) {
    if (!onRoomChange) return;
    if (
      press.current &&
      Math.hypot(
        event.clientX - press.current.x,
        event.clientY - press.current.y,
      ) > 5
    )
      press.current = null;
    if (event.buttons || event.pointerType === "touch") return;
    setHovered(pickRoom.current?.(event)?.name || "");
  }

  function pointerUp(event) {
    const start = press.current;
    press.current = null;
    if (
      start?.id !== event.pointerId ||
      Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5
    )
      return;
    const room = pickRoom.current?.(event);
    if (room) onRoomChange?.(room.id);
  }

  return (
    <div
      className="roam-panorama"
      role="region"
      aria-label={t("tours.wholeHomeWhiteModelOverview")}
    >
      <div
        className="roam-canvas"
        ref={host}
        data-room-hover={!!hovered}
        onPointerDown={(event) => {
          setHovered("");
          press.current =
            onRoomChange && event.isPrimary && event.button === 0
              ? { id: event.pointerId, x: event.clientX, y: event.clientY }
              : null;
        }}
        onPointerMove={pointerMove}
        onPointerUp={pointerUp}
        onPointerCancel={() => {
          press.current = null;
        }}
        onPointerLeave={() => setHovered("")}
      />
      {hovered && (
        <span className="roam-room-hint">
          {t("tours.enter")} {hovered}
        </span>
      )}
      {error ? (
        <p role="alert" className="roam-view-message">
          {displayApiError(error, t)}
        </p>
      ) : (
        <>
          <WhiteModelCaption />
          <div
            ref={angles}
            className="roam-overview-angles"
            role="group"
            aria-label={t("tours.wholeHomeLabel")}
          >
            <button type="button" onClick={() => resetView.current?.()}>
              {t("tours.aerial3D")}
            </button>
            <button type="button" onClick={() => resetView.current?.(true)}>
              {t("tours.topView")}
            </button>
          </div>
          <ContextRecovery
            target={() => host.current?.querySelector("canvas")}
            onRestored={() => redraw.current?.()}
          />
        </>
      )}
    </div>
  );
}
