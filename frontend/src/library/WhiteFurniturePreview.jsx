import { useTranslation } from "react-i18next";
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { frameBounds } from "../viewer/viewFraming.js";
import { whiteFurnitureGeometry } from "../../../shared/white-model/geometry.js";

export default function WhiteFurniturePreview({ item, name }) {
  const { t } = useTranslation();
  const host = useRef(null);
  const [fallback, setFallback] = useState(false);
  useEffect(() => {
    if (fallback) return;
    const container = host.current;
    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true });
    } catch {
      setFallback(true);
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    const canvas = renderer.domElement;
    container.append(canvas);
    const showThumbnail = () => setFallback(true);
    canvas.addEventListener("webglcontextlost", showThumbnail);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#eeeee8");
    const geometry = whiteFurnitureGeometry(item.key, ...item.size);
    const material = new THREE.MeshStandardMaterial({
      color: "#e9e8e4",
      roughness: 1,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = mesh.receiveShadow = true;
    geometry.computeBoundingBox();
    const size = geometry.boundingBox.getSize(new THREE.Vector3());
    const center = geometry.boundingBox.getCenter(new THREE.Vector3());
    const extent = size.length();
    const plane = new THREE.Mesh(
      new THREE.PlaneGeometry(extent * 10, extent * 10),
      new THREE.ShadowMaterial({ opacity: 0.14 }),
    );
    plane.position.y = -0.006;
    plane.rotation.x = -Math.PI / 2;
    plane.receiveShadow = true;
    const sun = new THREE.DirectionalLight(0xfffaf0, 2);
    sun.position.set(-0.85, 1.6, 1.2).multiplyScalar(extent);
    sun.target.position.copy(center);
    scene.add(sun.target);
    const shadow = sun.shadow;
    shadow.mapSize.set(1024, 1024);
    Object.assign(shadow.camera, {
      left: -extent,
      right: extent,
      bottom: -extent,
      top: extent,
      near: extent * 0.1,
      far: extent * 4,
    });
    shadow.camera.updateProjectionMatrix();
    sun.castShadow = true;
    sun.shadow.normalBias = extent * 0.0018;
    scene.add(
      mesh,
      plane,
      sun,
      new THREE.HemisphereLight(0xffffff, 0x96938a, 1.6),
    );
    const camera = new THREE.OrthographicCamera(
      -1,
      1,
      1,
      -1,
      0.01,
      extent * 12,
    );
    const direction = new THREE.Vector3(
      size.y > size.x ? 0.48 : 0.65,
      size.y > size.x ? 0.38 : 0.63,
      1,
    ).normalize();
    camera.position.copy(center).addScaledVector(direction, extent * 3);
    const controls = new OrbitControls(camera, canvas);
    controls.target.copy(center);
    controls.enablePan = false;
    controls.minZoom = 0.5;
    controls.maxZoom = 4;
    controls.maxPolarAngle = Math.PI / 2;
    controls.update();
    const draw = () => renderer.render(scene, camera);
    const resize = () => {
      const { clientWidth: w, clientHeight: h } = container;
      if (!w || !h) return;
      const aspect = w / h;
      const { halfHeight } = frameBounds(size, direction, aspect, 35, 1.1);
      camera.top = halfHeight;
      camera.bottom = -halfHeight;
      camera.left = -halfHeight * aspect;
      camera.right = halfHeight * aspect;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      draw();
    };
    controls.addEventListener("change", draw);
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    resize();
    return () => {
      observer.disconnect();
      controls.dispose();
      canvas.removeEventListener("webglcontextlost", showThumbnail);
      geometry.dispose();
      material.dispose();
      plane.geometry.dispose();
      plane.material.dispose();
      sun.shadow.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    };
  }, [item, fallback]);
  return (
    <>
      <div
        className="white-furniture-stage"
        ref={host}
        role="img"
        aria-label={t("library.whitePreview", { name })}
      >
        {fallback && <img src={item.thumbnail} alt="" />}
      </div>
      <p>{fallback ? t("library.static") : t("library.drag")}</p>
    </>
  );
}
