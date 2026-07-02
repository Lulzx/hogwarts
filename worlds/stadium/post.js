// post.js — post-processing chain for Pioneer Field.
//
// Chain: RenderPass -> UnrealBloomPass (gentle, threshold-gated so only the
// floodlight lamp panels, videoboard, and foul poles — emissive >= 2 — glow)
// -> SMAA (the composer bypasses the canvas MSAA, so we anti-alias here;
// falls back to FXAA if SMAA fails to construct) -> OutputPass LAST so the
// renderer's ACESFilmic tone mapping + sRGB conversion are applied correctly
// in r160.
//
// Defensive: everything is built inside try/catch. If any import or pass
// construction throws, world.renderOverride is left unset and main.js keeps
// rendering plain — the park never goes black because of post.

import * as THREE from 'three';

export async function createPost(world) {
  const { scene, camera, renderer } = world;

  let composer;
  let aaInfo = 'none';

  try {
    const [
      { EffectComposer },
      { RenderPass },
      { UnrealBloomPass },
      { OutputPass },
    ] = await Promise.all([
      import('three/addons/postprocessing/EffectComposer.js'),
      import('three/addons/postprocessing/RenderPass.js'),
      import('three/addons/postprocessing/UnrealBloomPass.js'),
      import('three/addons/postprocessing/OutputPass.js'),
    ]);

    const pr = renderer.getPixelRatio();
    const w = window.innerWidth;
    const h = window.innerHeight;

    composer = new EffectComposer(renderer);
    composer.setPixelRatio(pr);
    composer.setSize(w, h);

    composer.addPass(new RenderPass(scene, camera));

    // Bloom: high threshold so ordinary golden-hour surfaces (tone-mapped
    // later, but bloom sees linear HDR values) stay clean; only emissive >= 2
    // materials (lamp panels, videoboard, foul poles) cross 0.9 and glow.
    const bloom = new UnrealBloomPass(
      new THREE.Vector2(w, h),
      0.35, // strength — gentle halo, not a fog
      0.4,  // radius
      0.9   // threshold
    );
    composer.addPass(bloom);

    // Anti-aliasing: prefer SMAA; fall back to FXAA if SMAA misbehaves.
    let aaPass = null;
    try {
      const { SMAAPass } = await import('three/addons/postprocessing/SMAAPass.js');
      aaPass = new SMAAPass(w * pr, h * pr);
      aaInfo = 'SMAA';
    } catch (smaaErr) {
      console.warn('[post] SMAA unavailable, falling back to FXAA:', smaaErr.message);
      const [{ ShaderPass }, { FXAAShader }] = await Promise.all([
        import('three/addons/postprocessing/ShaderPass.js'),
        import('three/addons/shaders/FXAAShader.js'),
      ]);
      aaPass = new ShaderPass(FXAAShader);
      aaPass.material.uniforms.resolution.value.set(1 / (w * pr), 1 / (h * pr));
      aaInfo = 'FXAA';
    }
    composer.addPass(aaPass);

    // --- Extension point: later polish (e.g. SSAO/GTAO) goes here, between
    // --- the AA pass and the OutputPass. Keep OutputPass last.

    // OutputPass last: applies renderer.toneMapping (ACESFilmic) and the
    // linear -> sRGB conversion at the end of the chain (r160 behavior).
    composer.addPass(new OutputPass());

    // Wire into the orchestrator only once the full chain built cleanly.
    world.renderOverride = () => composer.render();
    world.onResize = () => {
      const pr2 = renderer.getPixelRatio();
      const w2 = window.innerWidth;
      const h2 = window.innerHeight;
      composer.setPixelRatio(pr2);
      composer.setSize(w2, h2); // also calls setSize on every pass (incl. SMAA)
      if (aaInfo === 'FXAA') {
        aaPass.material.uniforms.resolution.value.set(1 / (w2 * pr2), 1 / (h2 * pr2));
      }
    };

    console.log(`[post] composer ready (bloom 0.35/0.4/0.9, AA: ${aaInfo}, OutputPass)`);
  } catch (err) {
    // Leave world.renderOverride unset — main.js renders plain.
    console.warn('[post] post-processing disabled:', err.message);
    return {};
  }

  return {
    update() {
      // Passes are static; nothing animated here yet.
    },
  };
}
