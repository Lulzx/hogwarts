// fog.js — the ONE place that performs global fog shader surgery.
//
// The forest's atmospheric fog (height fog + sun in-scatter + aerial
// perspective) works by overriding THREE.ShaderChunk fog chunks. That
// override is global: once installed, EVERY fog-enabled material in EVERY
// scene compiles against it. With two worlds sharing a renderer, the stadium
// would inherit forest air.
//
// Resolution: the override branches at COMPILE TIME on a per-material
// `FOREST_FOG` define, so each path is byte-identical to its original:
//   FOREST_FOG defined — the forest's atmospheric fog, the exact chunk text
//                        that shipped in Forest/js/atmosphere.js.
//   otherwise          — three r160's stock fog chunks, verbatim, down to the
//                        vFogDepth varying. Untagged (stadium, and any future
//                        world) materials compile to the same instructions as
//                        a stock three build → true pixel parity.
// (A runtime uniform branch was tried first; LSB-level codegen differences
// got amplified by SMAA + bloom into visible speckle on the stadium. Verified
// by the P0 parity harness — don't regress this to a uniform.)
//
// The forest's extra uniforms are injected into UniformsLib/ShaderLib and are
// cloned per material at compile (initMaterial) time; applyPreset() makes the
// right values current before a world's materials compile. Only FOREST_FOG
// materials reference them.
//
// installFog() must run before ANY material compiles — the shell calls it
// before constructing either world. World modules that want forest air call
// tagForestFog(root) after building their objects (and before first render).

import * as THREE from 'three';

const shared = {
  uFogSunDir: { value: new THREE.Vector3(0, 1, 0) },
  uFogWarmColor: { value: new THREE.Color(0xe8cf9e) },   // sunward glow
  uFogCoolColor: { value: new THREE.Color(0xa7b1b2) },   // shaded-air haze
  uFogHeightFalloff: { value: 0.072 },                   // 1/m
  uFogHeightRef: { value: 0 },
};

const presets = {
  classic: {}, // stock path needs no extra values
  forest: {},  // filled by worlds/forest/atmosphere.js via configurePreset
};

let installed = false;

export function installFog() {
  if (installed) return;
  installed = true;

  THREE.ShaderChunk.fog_pars_vertex = /* glsl */`
#ifdef USE_FOG
	#ifdef FOREST_FOG
	varying vec3 vFogWorldPos;
	#else
	varying float vFogDepth;
	#endif
#endif`;

  // FOREST_FOG path runs at the end of each vertex main(), after any
  // wind-bend injections into `transformed`; it replicates the instancing
  // transform (nearly every forest mesh is an InstancedMesh). The stock path
  // is three r160's fog_vertex, verbatim.
  THREE.ShaderChunk.fog_vertex = /* glsl */`
#ifdef USE_FOG
	#ifdef FOREST_FOG
	vec4 fogWP = vec4( transformed, 1.0 );
	#ifdef USE_INSTANCING
		fogWP = instanceMatrix * fogWP;
	#endif
	vFogWorldPos = ( modelMatrix * fogWP ).xyz;
	#else
	vFogDepth = - mvPosition.z;
	#endif
#endif`;

  THREE.ShaderChunk.fog_pars_fragment = /* glsl */`
#ifdef USE_FOG
	uniform vec3 fogColor;
	#ifdef FOREST_FOG
	varying vec3 vFogWorldPos;
	#else
	varying float vFogDepth;
	#endif
	#ifdef FOG_EXP2
		uniform float fogDensity;
	#else
		uniform float fogNear;
		uniform float fogFar;
	#endif
	#ifdef FOREST_FOG
	uniform vec3 uFogSunDir;
	uniform vec3 uFogWarmColor;
	uniform vec3 uFogCoolColor;
	uniform float uFogHeightFalloff;
	uniform float uFogHeightRef;
	#endif
#endif`;

  THREE.ShaderChunk.fog_fragment = /* glsl */`
#ifdef USE_FOG
	#ifdef FOREST_FOG
	{
		vec3 fogRay = vFogWorldPos - cameraPosition;
		float fogDist = length( fogRay );
		vec3 fogDir = fogRay / max( fogDist, 1e-4 );

		// base extinction at reference height (reinterpret FogExp2 density)
		#ifdef FOG_EXP2
			float fogSigma = fogDensity * 0.8;
		#else
			float fogSigma = 1.6 / max( fogFar, 1.0 );
		#endif

		// 1. height fog — analytic integral of sigma*exp(-(y-ref)*b) along ray
		float fogB = uFogHeightFalloff;
		float fogCamH = cameraPosition.y - uFogHeightRef;
		float fogDy = fogDir.y;
		float fogAmount;
		if ( abs( fogDy ) > 1e-3 ) {
			fogAmount = ( fogSigma / fogB ) * exp( - fogCamH * fogB )
				* ( 1.0 - exp( - fogDist * fogDy * fogB ) ) / fogDy;
		} else {
			fogAmount = fogSigma * exp( - fogCamH * fogB ) * fogDist;
		}
		float fogFactor = clamp( 1.0 - exp( - max( fogAmount, 0.0 ) ), 0.0, 1.0 );

		// 2. sun in-scatter — warm bright haze toward the sun, cool away.
		// Broad lobe colors the sunward sky-air; a tighter core brightens
		// the haze right around the sun (ACES rolls off the peak).
		float fogAlign = max( dot( fogDir, uFogSunDir ), 0.0 );
		float fogSun = pow( fogAlign, 7.0 );
		vec3 fogCol = mix( uFogCoolColor, uFogWarmColor, fogSun );
		fogCol += uFogWarmColor * ( 0.35 * pow( fogAlign, 28.0 ) );

		// 3. aerial perspective — distance desaturation + slight cooling
		float fogAerial = 1.0 - exp( - max( fogDist - 40.0, 0.0 ) * 0.011 );
		float fogLum = dot( gl_FragColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
		vec3 fogDesat = mix( gl_FragColor.rgb,
			vec3( fogLum ) * vec3( 0.93, 0.99, 1.07 ), 0.55 * fogAerial );

		gl_FragColor.rgb = mix( fogDesat, fogCol, fogFactor );
	}
	#else
	#ifdef FOG_EXP2
		float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
	#else
		float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
	#endif
	gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
	#endif
#endif`;

  // Inject the forest's extra uniforms into every built-in shader that fogs.
  // The SAME value objects are shared everywhere pre-compile;
  // UniformsUtils.clone() at initMaterial time hands each compiled material
  // its own copy. Materials without FOREST_FOG never reference them.
  Object.assign(THREE.UniformsLib.fog, shared);
  for (const name of Object.keys(THREE.ShaderLib)) {
    const u = THREE.ShaderLib[name].uniforms;
    if (u && u.fogColor) Object.assign(u, shared);
  }
}

// Tag every material under `root` to compile with the forest fog path.
// Call after building objects and before their first render. New objects
// added to the forest scene later (props, P2 systems) must be tagged too.
export function tagForestFog(root) {
  root.traverse((obj) => {
    const mats = Array.isArray(obj.material) ? obj.material : (obj.material ? [obj.material] : []);
    for (const m of mats) {
      if (m.fog === false) continue; // unlit/custom shaders keep their own air
      m.defines = m.defines || {};
      if (!m.defines.FOREST_FOG) {
        m.defines.FOREST_FOG = 1;
        m.needsUpdate = true;
      }
    }
  });
}

// World modules call this during creation to define their preset's values
// (e.g. the forest's atmosphere supplies its sun direction + height ref).
export function configurePreset(name, values) {
  presets[name] = { ...(presets[name] || {}), ...values };
}

// The shell calls this whenever a world becomes active, BEFORE that world
// renders, so any not-yet-compiled FOREST_FOG material bakes right values.
export function applyPreset(name) {
  const p = presets[name] || presets.classic;
  for (const [key, value] of Object.entries(p)) {
    const u = shared[key];
    if (!u) continue;
    if (u.value && u.value.copy && value && value.isVector3) u.value.copy(value);
    else if (u.value && u.value.set && typeof value !== 'number') u.value.set(value);
    else u.value = value;
  }
}
