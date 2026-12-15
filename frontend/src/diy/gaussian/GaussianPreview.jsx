import { useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import {
  WebGPURenderer,
  Scene,
  PerspectiveCamera,
  Color,
  GridHelper,
  Vector3,
} from "three/webgpu";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GaussianSplat } from "three/addons/objects/GaussianSplat.js";
import { SPLATLoader } from "three/addons/loaders/SPLATLoader.js";
import { RotateCcw } from "lucide-react";
import { createFrameRenderer } from "../../viewer/frameRenderer.js";
import { assetPose } from "./asset.js";

export default function GaussianPreview({ asset, settings, snapshotRef }) {
  const host = useRef(null),
    runtime = useRef(null),
    current = useRef(settings);
  useImperativeHandle(snapshotRef, () => () => {
    const rt = runtime.current;
    if (!rt) return null;
    rt.frames.flush();
    return rt.canvas.toDataURL("image/png");
  }, []);
  current.current = settings;
  const [message, setMessage] = useState("正在打开三维预览…");
  const [retry, setRetry] = useState(0);
  const apply = useCallback(
    (reset) => {
      const rt = runtime.current;
      if (!rt) return;
      const s = current.current,
        { scale, rotation, offset } = assetPose(asset, s);
      rt.model.position.copy(offset);
      rt.model.quaternion.copy(rotation);
      rt.model.scale.setScalar(scale);
      const extent =
        Math.max(...asset.max.map((v, i) => v - asset.min[i])) * scale;
      rt.grid.scale.setScalar(extent / 2);
      rt.camera.near = Math.max(0.0001, extent / 1000);
      rt.camera.far = extent * 100;
      rt.controls.minDistance = extent * 0.08;
      rt.controls.maxDistance = extent * 12;
      if (reset) {
        rt.controls.target.set(0, s.height * 0.5, 0);
        const distance = (extent * 2.1) / Math.min(1, rt.camera.aspect);
        rt.camera.position
          .copy(rt.controls.target)
          .addScaledVector(new Vector3(1, 0.48, 1.45).normalize(), distance);
      }
      rt.camera.updateProjectionMatrix();
      rt.controls.update();
      rt.frames.request();
    },
    [asset],
  );
  useEffect(() => {
    let dead = false,
      cleanup = () => {};
    const element = host.current;
    setMessage("正在打开三维预览…");
    async function start() {
      const renderer = new WebGPURenderer({
        antialias: true,
        forceWebGL: true,
      });
      let geometry, model, controls, grid, observer, frames;
      const lost = (event) => {
        event.preventDefault();
        if (!dead) setMessage("显卡上下文已中断，请重新打开预览。");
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
        grid?.geometry.dispose();
        grid?.material.dispose();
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
      scene.background = new Color("#eeefea");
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
      grid = new GridHelper(6, 30, 0xc0c7bc, 0xd6dbd1);
      grid.position.y = -0.002;
      scene.add(grid);
      const camera = new PerspectiveCamera(38, 1, 0.005, 200);
      const canvas = renderer.domElement;
      canvas.setAttribute("aria-label", "可拖动旋转和缩放的高斯家具");
      canvas.tabIndex = 0;
      canvas.addEventListener("webglcontextlost", lost);
      element.appendChild(canvas);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
      controls = new OrbitControls(camera, canvas);
      controls.enablePan = true;
      frames = createFrameRenderer(() => renderer.render(scene, camera));
      runtime.current = { camera, model, grid, controls, frames, canvas };
      let width = 0, height = 0;
      const resize = () => {
        const w = element.clientWidth,
          h = element.clientHeight;
        if (!w || !h || (w === width && h === height)) return;
        width = w;
        height = h;
        camera.aspect = w / h;
        renderer.setSize(w, h, false);
        apply(true);
      };
      controls.addEventListener("change", frames.request);
      resize();
      frames.flush();
      observer = new ResizeObserver(resize);
      observer.observe(element);
      setMessage("");
    }
    start().catch(() => {
      if (!dead) setMessage("三维预览未能启动，请检查浏览器图形加速后重试。");
    });
    return () => {
      dead = true;
      cleanup();
    };
  }, [asset, apply, retry]);
  useEffect(() => {
    apply(true);
  }, [apply, settings.tilt, settings.turn, settings.height]);
  return (
    <div className="gs-stage" data-rendered={!message}>
      <div className="gs-canvas" ref={host} />
      {message ? (
        <div className="gs-preview-status" role="status">
          {message}
          {!message.startsWith("正在") && (
            <button type="button" onClick={() => setRetry((n) => n + 1)}>
              重试预览
            </button>
          )}
        </div>
      ) : (
        <button
          type="button"
          className="gs-reset"
          onClick={() => apply(true)}
          aria-label="复位家具视角"
          title="复位视角"
        >
          <RotateCcw size={17} />
        </button>
      )}
    </div>
  );
}
