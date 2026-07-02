// Post-processing: v1 — subtle bloom + vignette via EffectComposer.
// The post agent can add SSAO/GTAO, depth-of-field, color grading, and
// filmic grain — keeping it subtle; over-processing reads as fake.

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

export function setupPost(world) {
  const { renderer, scene, camera } = world;
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));

  // Bloom runs on a half-resolution chain: UnrealBloomPass starts its mip
  // pyramid at resolution/2 anyway, and at 0.18 strength / 0.92 threshold the
  // soft glow is indistinguishable from the full-res version (verified by
  // screenshot) while costing 1/4 the fill — a big save on retina displays.
  // The setSize wrapper keeps the halving in place when the composer resizes.
  const bloom = new UnrealBloomPass(
    new THREE.Vector2(
      Math.ceil(window.innerWidth / 2),
      Math.ceil(window.innerHeight / 2)
    ),
    0.18, 0.6, 0.92
  );
  const bloomSetSize = bloom.setSize.bind(bloom);
  bloom.setSize = (w, h) => bloomSetSize(Math.ceil(w / 2), Math.ceil(h / 2));
  composer.addPass(bloom);

  const vignette = new ShaderPass({
    uniforms: { tDiffuse: { value: null }, strength: { value: 0.32 } },
    vertexShader: `varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform sampler2D tDiffuse; uniform float strength; varying vec2 vUv;
      void main() {
        vec4 c = texture2D(tDiffuse, vUv);
        float d = distance(vUv, vec2(0.5));
        c.rgb *= 1.0 - strength * smoothstep(0.35, 0.85, d);
        gl_FragColor = c;
      }`,
  });
  composer.addPass(vignette);
  composer.addPass(new OutputPass());

  // main.js drives adaptive resolution: it calls renderer.setPixelRatio(...)
  // then dispatches 'forest-resize'. Re-read the ratio so the whole post
  // chain (render targets, bloom mips, vignette) follows the renderer.
  window.addEventListener('forest-resize', () => {
    composer.setPixelRatio(renderer.getPixelRatio());
    composer.setSize(window.innerWidth, window.innerHeight);
  });

  return composer;
}
