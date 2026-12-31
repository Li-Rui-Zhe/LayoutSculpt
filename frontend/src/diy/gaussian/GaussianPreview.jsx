import { useTranslation } from "react-i18next";
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import {
  WebGPURenderer,
  Scene,
  PerspectiveCamera,
  Color,
  CanvasTexture,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  SRGBColorSpace,
  Vector3,
} from "three/webgpu";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GaussianSplat } from "three/addons/objects/GaussianSplat.js";
import { SPLATLoader } from "three/addons/loaders/SPLATLoader.js";
import { Maximize, Minimize, RotateCcw, Rotate3D } from "lucide-react";
import { createFrameRenderer } from "../../viewer/frameRenderer.js";
import { assetPose } from "./asset.js";

function studioBackdrop() {
  const canvas = document.createElement("canvas");
  canvas.width = 2;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  const gradient = ctx.createLinearGradient(0, 0, 0, canvas.height);
  gradient.addColorStop(0, "#f2f0ea");
  gradient.addColorStop(0.52, "#faf9f5");
  gradient.addColorStop(1, "#e7e5de");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

// Project the lower splats into a small texture once per orientation.
function updateShadow(shadow, asset, pose, extent, settings) {
  shadow.scale.setScalar(extent * 2);
  const angle = settings.tilt * 4 + settings.turn;
  if (shadow.userData.angle === angle) return;
  shadow.userData.angle = angle;
  const texture = shadow.material.map;
  const canvas = texture.image;
  const ctx = canvas.getContext("2d");
  if (!("filter" in ctx)) return;
  const mask = document.createElement("canvas");
  mask.width = mask.height = canvas.width;
  const brush = mask.getContext("2d");
  const point = new Vector3();
  const data = new Float32Array(asset.buffer);
  const bytes = new Uint8Array(asset.buffer);
  const half = canvas.width / 2;
  const stride = Math.ceil(asset.count / 50000);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  for (const [level, blur, alpha] of [
    [1, 16, 0.23],
    [0.12, 4, 0.4],
  ]) {
    brush.clearRect(0, 0, mask.width, mask.height);
    for (let i = 0; i < asset.count; i += stride) {
      if (!bytes[i * 32 + 27]) continue;
      point
        .fromArray(data, i * 8)
        .applyQuaternion(pose.rotation)
        .multiplyScalar(pose.scale)
        .add(pose.offset);
      if (point.y > settings.height * level) continue;
      brush.fillRect(
        half + (point.x * half) / extent - 2,
        half + (point.z * half) / extent - 2,
        4,
        4,
      );
    }
    ctx.globalAlpha = alpha;
    ctx.filter = `blur(${blur}px)`;
    ctx.drawImage(mask, 0, 0);
  }
  texture.needsUpdate = true;
}

export default function GaussianPreview({
  asset,
  settings,
  snapshotRef,
  frontView,
}) {
  const { t } = useTranslation();
  const host = useRef(null),
    runtime = useRef(null);
  const { tilt, turn } = settings;
  useImperativeHandle(
    snapshotRef,
    () => () => {
      const rt = runtime.current;
      if (!rt) return null;
      rt.frames.flush();
      return rt.canvas.toDataURL("image/png");
    },
    [],
  );
  const [message, setMessage] = useState("gaussian.opening3DPreview");
  const [fullscreen, setFullscreen] = useState(false);
  const [fullscreenError, setFullscreenError] = useState(false);
  useEffect(() => {
    const sync = () =>
      setFullscreen(document.fullscreenElement === host.current?.parentElement);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);
  const [retry, setRetry] = useState(0);
  const resetView = useCallback(() => {
    const rt = runtime.current;
    if (!rt) return;
    // Normalize the isolated preview so editing placement height keeps the user's view.
    const s = { height: 1, tilt, turn };
    const pose = assetPose(asset, s);
    const { scale, rotation, offset } = pose;
    rt.model.position.copy(offset);
    rt.model.quaternion.copy(rotation);
    rt.model.scale.setScalar(scale);
    const extent =
      Math.max(...asset.max.map((v, i) => v - asset.min[i])) * scale;
    updateShadow(rt.shadow, asset, pose, extent, s);
    rt.camera.near = Math.max(0.0001, extent / 1000);
    rt.camera.far = extent * 100;
    rt.controls.minDistance = extent * 0.08;
    rt.controls.maxDistance = extent * 12;
    rt.controls.target.set(0, frontView ? 0.435 : 0.48, 0);
    const distance = (extent * 2.15) / Math.min(1, rt.camera.aspect);
    const view = frontView
      ? new Vector3(0, 0.19, 1)
      : new Vector3(1, 0.48, 1.45);
    rt.camera.position
      .copy(rt.controls.target)
      .addScaledVector(view.normalize(), distance);
    rt.camera.updateProjectionMatrix();
    rt.controls.update();
    rt.frames.request();
  }, [asset, frontView, tilt, turn]);
  useEffect(() => {
    let dead = false,
      cleanup = () => {};
    const element = host.current;
    setMessage("gaussian.opening3DPreview");
    async function start() {
      const renderer = new WebGPURenderer({
        antialias: true,
        forceWebGL: true,
      });
      let geometry, model, controls, shadow, backdrop, observer, frames;
      const lost = (event) => {
        event.preventDefault();
        if (!dead) setMessage("gaussian.graphicsContextLostReopenThePreview");
      };
      cleanup = () => {
        runtime.current = null;
        observer?.disconnect();
        frames?.close();
        if (controls && frames)
          controls.removeEventListener("change", frames.request);
        controls?.dispose();
        model?.material.dispose();
        model?.geometry.dispose();
        geometry?.dispose();
        shadow?.geometry.dispose();
        shadow?.material.map.dispose();
        shadow?.material.dispose();
        backdrop?.dispose();
        renderer.domElement.removeEventListener("webglcontextlost", lost);
        renderer.domElement.remove();
        if (renderer.hasInitialized()) renderer.dispose();
      };
      await renderer.init();
      if (dead) {
        renderer.dispose();
        return;
      }
      const scene = new Scene();
      backdrop = studioBackdrop();
      scene.background = backdrop;
      geometry = new SPLATLoader().parse(asset.buffer);
      // The file stores display RGB; the Three.js material shades in linear RGB.
      const colors = geometry.getAttribute("color");
      const rgb = new Color();
      for (let i = 0; i < colors.count; i++) {
        rgb.fromBufferAttribute(colors, i);
        rgb.convertSRGBToLinear();
        colors.setXYZ(i, rgb.r, rgb.g, rgb.b);
      }
      model = new GaussianSplat(geometry);
      scene.add(model);
      const map = document.createElement("canvas");
      map.width = map.height = 256;
      shadow = new Mesh(
        new PlaneGeometry(),
        new MeshBasicMaterial({
          map: new CanvasTexture(map),
          transparent: true,
          depthWrite: false,
        }),
      );
      shadow.rotation.x = -Math.PI / 2;
      shadow.renderOrder = -1;
      scene.add(shadow);
      const camera = new PerspectiveCamera(38, 1, 0.005, 200);
      const canvas = renderer.domElement;
      canvas.setAttribute(
        "aria-label",
        t("gaussian.gaussianFurnitureDragToRotateAnd"),
      );
      canvas.tabIndex = 0;
      canvas.addEventListener("webglcontextlost", lost);
      element.appendChild(canvas);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
      controls = new OrbitControls(camera, canvas);
      controls.enablePan = true;
      frames = createFrameRenderer(() => renderer.render(scene, camera));
      runtime.current = { camera, model, shadow, controls, frames, canvas };
      let width = 0,
        height = 0;
      const resize = () => {
        const w = element.clientWidth,
          h = element.clientHeight;
        if (!w || !h || (w === width && h === height)) return;
        width = w;
        height = h;
        camera.aspect = w / h;
        renderer.setSize(w, h, false);
        resetView();
      };
      controls.addEventListener("change", frames.request);
      resize();
      frames.flush();
      observer = new ResizeObserver(resize);
      observer.observe(element);
      setMessage("");
    }
    start().catch(() => {
      if (!dead) setMessage("gaussian.cannotStart3DPreviewCheck");
    });
    return () => {
      dead = true;
      cleanup();
    };
  }, [asset, resetView, retry]);
  return (
    <div className="gs-stage" data-rendered={!message}>
      <div className="gs-canvas" ref={host} />
      {message ? (
        <div className="gs-preview-status" role="status">
          {t(message)}
          {message !== "gaussian.opening3DPreview" && (
            <button type="button" onClick={() => setRetry((n) => n + 1)}>
              {t("surfaces.retryPreview")}
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="gs-view-actions">
            <button
              type="button"
              onClick={resetView}
              aria-label={t("gaussian.resetFurnitureView")}
              title={t("gaussian.resetView")}
            >
              <RotateCcw size={17} />
            </button>
            {document.fullscreenEnabled && (
              <button
                type="button"
                title={
                  fullscreen
                    ? t("gaussian.exitFullScreen")
                    : t("gaussian.fullScreen")
                }
                aria-label={
                  fullscreen
                    ? t("gaussian.exitFullScreen")
                    : t("gaussian.fullScreen")
                }
                onClick={async () => {
                  try {
                    setFullscreenError(false);
                    if (fullscreen) await document.exitFullscreen();
                    else await host.current.parentElement.requestFullscreen();
                  } catch {
                    setFullscreenError(true);
                  }
                }}
              >
                {fullscreen ? <Minimize size={17} /> : <Maximize size={17} />}
              </button>
            )}
          </div>
          <span className="gs-hint">
            <Rotate3D size={16} />
            {fullscreenError
              ? t("gaussian.fullScreenUnavailable")
              : t("gaussian.dragToRotateScrollOrPinch")}
          </span>
        </>
      )}
    </div>
  );
}
