import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { GTAOPass } from "three/addons/postprocessing/GTAOPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { SMAAPass } from "three/addons/postprocessing/SMAAPass.js";

export function usesSoftwareRenderer(renderer) {
  const gl = renderer.getContext();
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const name = gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
  return /SwiftShader|llvmpipe|softpipe|Microsoft Basic Render Driver|Software Rasterizer/i.test(name);
}

export function interiorComposer(renderer, scene, camera) {
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const ao = new GTAOPass(scene, camera);
  // GLB 允许省略顶点法线。AO 会覆盖原材质，需要独立从几何面求法线，
  // 否则无此属性的地板、门窗和家具会被整片判为遮蔽。
  ao.normalMaterial.flatShading = true;
  ao.blendIntensity = 0.78;
  ao.updateGtaoMaterial({
    radius: 0.44,
    thickness: 0.9,
    distanceExponent: 1.6,
    scale: 2.2,
  });
  // 限制降噪跨越的深度，保留桌腿、层板与墙角接触处的细节。
  ao.updatePdMaterial({ depthPhi: 0.13, radius: 5, normalPhi: 2 });
  composer.addPass(ao);
  composer.addPass(new OutputPass());
  composer.addPass(new SMAAPass());
  return { composer, ao };
}

export function disposeInteriorComposer({ composer, ao }) {
  for (const pass of composer.passes) pass.dispose?.();
  ao.gtaoMaterial.dispose();
  ao.blendMaterial.dispose();
  composer.dispose();
}
