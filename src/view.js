// Everything three.js: textures, uniforms and the passes that make up a frame.

import * as THREE from 'three';
import { hoverRate } from './physics.js';
import { LOOKS, MAX_FALLING, ORBITERS, SAMPLES } from './props.js';
import { Resolution } from './resolution.js';
import {
  SWIRL_TIME, finishFragment, fullscreenVertex, growFragment, shrinkFragment, traceFragment,
} from './shader.js';
import { brightness, buildLookup } from './spectrum.js';
import { CLOUD_SIZE, LOOK_HEIGHT, LOOK_WIDTH, buildClouds, buildLooks } from './textures.js';

const GLARE_LEVELS = 7;
const GLARE_SHARE = 0.14; // of all light, spread out by the lens
const vectors = (count, Type) => Array.from({ length: count }, () => new Type());

export class View {
  /** `check` draws where rays end up instead of colours, see test/check. */
  constructor(canvas, { check = false, fineness = 1 } = {}) {
    this.fov = 60;
    this.resolution = new Resolution(Math.min(devicePixelRatio, 2));
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, depth: false, powerPreference: 'high-performance' });
    this.renderer.autoClear = false;

    const lookup = buildLookup();
    const spectra = new THREE.DataTexture(lookup.data, lookup.width, lookup.height, THREE.RGBAFormat, THREE.FloatType);
    spectra.needsUpdate = true;

    const clouds = new THREE.Data3DTexture(buildClouds(), CLOUD_SIZE, CLOUD_SIZE, CLOUD_SIZE);
    clouds.format = THREE.RGFormat;
    clouds.wrapS = clouds.wrapT = clouds.wrapR = THREE.RepeatWrapping;
    clouds.minFilter = clouds.magFilter = THREE.LinearFilter;
    clouds.unpackAlignment = 1;
    clouds.needsUpdate = true;

    const looks = new THREE.DataArrayTexture(buildLooks(), LOOK_WIDTH, LOOK_HEIGHT, LOOKS);
    looks.colorSpace = THREE.SRGBColorSpace;
    looks.wrapS = THREE.RepeatWrapping;
    looks.minFilter = THREE.LinearMipmapLinearFilter;
    looks.magFilter = THREE.LinearFilter;
    looks.generateMipmaps = true;
    looks.needsUpdate = true;

    const milkyWay = new THREE.TextureLoader().load(new URL('../assets/milkyway.jpg', import.meta.url).href);
    milkyWay.colorSpace = THREE.SRGBColorSpace;
    milkyWay.wrapS = THREE.RepeatWrapping;
    milkyWay.minFilter = THREE.LinearMipmapLinearFilter;

    this.paths = new THREE.DataTexture(null, SAMPLES, 2 * MAX_FALLING, THREE.RGBAFormat, THREE.FloatType);

    const { Vector2, Vector3, Vector4, Matrix3 } = THREE;
    const uniforms = {
      uSize: new Vector2(), uCamera: new Vector3(), uView: new Matrix3(), uZoom: 1, uFineness: fineness,
      uBend: true, uDelay: true, uDilation: true, uShift: true, uBeaming: true,
      uDisk: true, uStars: true, uGrid: false, uSkyGrid: false, uHorizon: false,
      uSpectra: spectra, uClouds: clouds, uLooks: looks, uMilkyWay: milkyWay, uPaths: this.paths,
      uSkyShift: 1, uHottest: 4500, uDiskGain: 1, uSwirl: new Vector2(), uSwirlSeed: new Vector4(),
      uBall: vectors(ORBITERS.length + MAX_FALLING, Vector4),
      uOrbitX: vectors(ORBITERS.length, Vector4), uOrbitZ: vectors(ORBITERS.length, Vector4),
      uCrossing: vectors(MAX_FALLING, Vector4), uCrossingSpeed: vectors(MAX_FALLING, Vector4),
      uFall: vectors(MAX_FALLING, Vector2), uOrbiting: 0, uFalling: 0, uPageTime: 0,
    };
    ORBITERS.forEach((o, i) => {
      uniforms.uOrbitX[i].set(...o.x, 0);
      uniforms.uOrbitZ[i].set(...o.z, o.speed);
    });

    this.quad = new THREE.Mesh(new THREE.BufferGeometry());
    this.quad.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.quad.frustumCulled = false;
    this.camera = new THREE.Camera();
    this.trace = pass(traceFragment, uniforms, check ? { defines: { CHECK: 1 } } : {});
    this.shrink = pass(shrinkFragment, { uInput: null, uTexel: new Vector2(), uSize: new Vector2() });
    this.grow = pass(
      growFragment, { uInput: null, uTexel: new Vector2(), uSize: new Vector2(), uShare: 0.5 },
      { transparent: true, blending: THREE.NormalBlending },
    );
    this.finish = pass(finishFragment, {
      uInput: null, uTexel: new Vector2(), uSize: new Vector2(), uGlare: null, uGlareShare: 0, uExposure: 1,
    });

    // Light is far brighter in places than a screen can show, so 8 bits per colour won't do
    const target = (type) => new THREE.WebGLRenderTarget(1, 1, { type, depthBuffer: false });
    this.light = target(check ? THREE.FloatType : THREE.HalfFloatType);
    this.glare = Array.from({ length: GLARE_LEVELS }, () => target(THREE.HalfFloatType));
  }

  /** `fov` is the angle along the longer side of the screen. */
  resize(fov = this.fov) {
    this.fov = fov;
    this.renderer.setPixelRatio(this.resolution.ratio);
    this.renderer.setSize(innerWidth, innerHeight, false);
    const { width, height } = this.renderer.domElement;
    this.setSize(width, height);
  }

  setSize(width, height) {
    this.light.setSize(width, height);
    this.glare.forEach((t, i) => t.setSize(Math.max(1, width >> (i + 1)), Math.max(1, height >> (i + 1))));
    const half = Math.tan((this.fov * Math.PI) / 360);
    this.trace.uniforms.uZoom.value = half / Math.max(1, width / height);
  }

  keepPace(elapsed) {
    if (this.resolution.update(elapsed)) this.resize();
  }

  run(material, target, input) {
    const { uniforms } = material;
    const canvas = this.renderer.domElement;
    uniforms.uSize.value.set(target?.width ?? canvas.width, target?.height ?? canvas.height);
    if (input) {
      uniforms.uInput.value = input.texture;
      uniforms.uTexel.value.set(1 / input.width, 1 / input.height);
    }
    this.quad.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.quad, this.camera);
  }

  /** `T` is the time at the camera and `clock` what a clock started with the page says there. */
  setScene(camera, props, T, clock, settings) {
    const { uniforms } = this.trace;
    const set = (name, value) => (uniforms[name].value = value);
    const { effects, show } = settings;
    const { right, up, back } = camera.axes();
    uniforms.uCamera.value.set(...camera.position());
    uniforms.uView.value.fromArray([...right, ...up, ...back]);
    set('uBend', effects.bend);
    set('uDelay', effects.delay);
    set('uDilation', effects.dilation);
    set('uShift', effects.shift);
    set('uBeaming', effects.beaming);
    set('uDisk', show.disk);
    set('uStars', show.stars);
    set('uGrid', show.grid);
    set('uSkyGrid', show.skyGrid);
    set('uHorizon', show.horizon);
    set('uSkyShift', 1 / hoverRate(camera.distance));
    set('uHottest', settings.temperature);
    set('uDiskGain', 1.5 / brightness(settings.temperature)); // as if the exposure were set for it
    set('uPageTime', clock % 43200);

    // Two generations of clouds, half a life apart. Each new one looks elsewhere in the noise.
    [0, 0.5].forEach((offset, i) => {
      const age = T / SWIRL_TIME + offset;
      uniforms.uSwirl.value.setComponent(i, age - Math.floor(age + 0.5));
      uniforms.uSwirlSeed.value.setComponent(i, 0.37 + 3.1 * i);
    });

    ORBITERS.forEach((o, i) => {
      uniforms.uBall.value[i].set(o.look, o.size, o.r, o.tau % 43200);
      uniforms.uOrbitX.value[i].w = o.phase;
    });
    set('uOrbiting', show.orbiters ? ORBITERS.length : 0);
    set('uFalling', props.falling.length);
    props.falling.forEach((f, i) => {
      const { position, velocity, rate, tau, T: when } = f.crossing;
      uniforms.uBall.value[ORBITERS.length + i].set(f.look, f.size, f.reach, T - f.start);
      uniforms.uCrossing.value[i].set(...position, f.start + when - T);
      uniforms.uCrossingSpeed.value[i].set(...velocity, rate);
      uniforms.uFall.value[i].set(f.duration, tau);
    });
    if (props.changed) {
      this.paths.image.data = props.paths;
      this.paths.needsUpdate = true;
      props.changed = false;
    }
  }

  draw(settings) {
    this.run(this.trace, this.light);
    const { glare } = this;
    if (settings.show.glare) {
      glare.forEach((target, i) => this.run(this.shrink, target, i ? glare[i - 1] : this.light));
      for (let i = GLARE_LEVELS - 1; i > 0; i--) this.run(this.grow, glare[i - 1], glare[i]);
    }
    this.finish.uniforms.uGlare.value = glare[0].texture;
    this.finish.uniforms.uGlareShare.value = settings.show.glare ? GLARE_SHARE : 0;
    this.finish.uniforms.uExposure.value = 2 ** settings.exposure;
    this.run(this.finish, null, this.light);
  }
}

function pass(fragmentShader, values, options = {}) {
  return new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: fullscreenVertex,
    fragmentShader,
    uniforms: Object.fromEntries(Object.entries(values).map(([name, value]) => [name, { value }])),
    depthTest: false,
    depthWrite: false,
    ...options,
  });
}
