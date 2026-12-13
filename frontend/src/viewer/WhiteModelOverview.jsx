import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { frameBounds } from "./viewFraming.js";
import ContextRecovery from "./ContextRecovery.jsx";

export default function WhiteModelOverview({ project, onRoomChange }) {
  const host = useRef(null);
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
      setError("当前设备无法显示三维俯视图，请检查浏览器的图形加速设置。");
      return;
    }
    const { scene, model, bounds, dispose } = project.createOverviewScene();
    scene.background = new THREE.Color("#dae0dc");
    const floors = [];
    model.traverse((mesh) => {
      if (mesh.userData.structure_kind === "ceiling") mesh.visible = false;
      if (mesh.isMesh && mesh.visible && mesh.userData.structure_kind === "room")
        floors.push(mesh);
    });
    const center = bounds.getCenter(new THREE.Vector3());
    const size = bounds.getSize(new THREE.Vector3());
    const extent = Math.max(size.length(), 1);
    const birdEye = new THREE.Vector3(0.52, 1.35, 0.8).normalize();
    const vertical = new THREE.Vector3(0, 1, 0.001).normalize();
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, extent * 6);
    camera.position.copy(center).addScaledVector(birdEye, extent * 2);
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(extent * 4, extent * 4),
      new THREE.ShadowMaterial({ opacity: 0.23, depthWrite: false }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(center.x, bounds.min.y - 0.012, center.z);
    ground.receiveShadow = true;
    scene.add(ground);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = true;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    const canvas = renderer.domElement;
    const ray = new THREE.Raycaster();
    pickRoom.current = (event) => {
      const rect = canvas.getBoundingClientRect();
      ray.setFromCamera({
        x: ((event.clientX - rect.left) / rect.width) * 2 - 1,
        y: 1 - ((event.clientY - rect.top) / rect.height) * 2,
      }, camera);
      const hit = ray.intersectObjects(floors, false)[0];
      return hit && project.rooms.find((room) => room.id === hit.object.userData.room_id);
    };
    canvas.setAttribute("aria-label", "整屋白模，可拖动旋转和缩放");
    container.appendChild(canvas);
    const controls = new OrbitControls(camera, canvas);
    controls.target.copy(center);
    controls.maxPolarAngle = Math.PI * 0.48;
    controls.minZoom = 0.4;
    controls.maxZoom = 8;
    controls.update();
    controls.saveState();
    const draw = () => renderer.render(scene, camera);
    const resize = () => {
      const { clientWidth: w, clientHeight: h } = container;
      if (!w || !h) return;
      const aspect = w / h;
      const direction = camera.position
        .clone()
        .sub(controls.target)
        .normalize();
      const { halfHeight } = frameBounds(size, direction, aspect);
      camera.top = halfHeight;
      camera.bottom = -halfHeight;
      camera.left = -halfHeight * aspect;
      camera.right = halfHeight * aspect;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      draw();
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
      draw();
    };
    controls.addEventListener("change", draw);
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    resize();
    return () => {
      observer.disconnect();
      controls.dispose();
      resetView.current = null;
      pickRoom.current = null;
      redraw.current = null;
      ground.geometry.dispose();
      ground.material.dispose();
      dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    };
  }, [project]);

  function pointerMove(event) {
    if (!onRoomChange) return;
    if (press.current && Math.hypot(event.clientX - press.current.x, event.clientY - press.current.y) > 5)
      press.current = null;
    if (event.buttons || event.pointerType === "touch") return;
    setHovered(pickRoom.current?.(event)?.name || "");
  }

  function pointerUp(event) {
    const start = press.current;
    press.current = null;
    if (start?.id !== event.pointerId || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5) return;
    const room = pickRoom.current?.(event);
    if (room) onRoomChange?.(room.id);
  }

  return (
    <div className="roam-panorama" role="region" aria-label="整屋白模俯视">
      <div className="roam-canvas" ref={host} data-room-hover={!!hovered}
        onPointerDown={(event) => {
          setHovered("");
          press.current = onRoomChange && event.isPrimary && event.button === 0
            ? { id: event.pointerId, x: event.clientX, y: event.clientY }
            : null;
        }}
        onPointerMove={pointerMove}
        onPointerUp={pointerUp}
        onPointerCancel={() => { press.current = null; }}
        onPointerLeave={() => setHovered("")}
      />
      {hovered && <span className="roam-room-hint">点击进入 · {hovered}</span>}
      {error ? (
        <p role="alert" className="roam-view-message">
          {error}
        </p>
      ) : (
        <>
          <div
            className="roam-overview-angles"
            role="group"
            aria-label="整屋视角"
          >
            <button type="button" onClick={() => resetView.current?.()}>
              立体鸟瞰
            </button>
            <button type="button" onClick={() => resetView.current?.(true)}>
              垂直俯视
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
