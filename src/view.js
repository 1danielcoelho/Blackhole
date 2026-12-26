// Everything three.js: textures, uniforms and the passes that make up a frame.

import * as THREE from 'three';
import { hoverRate, lookBack } from './physics.js';
import { LOOKS, MAX_FALLING, ORBITERS, SAMPLES, lapAt } from './props.js';
import { Resolution } from './resolution.js';
import {
  SWIRL_TIME, finishFragment, fullscreenVertex, growFragment, shrinkFragment, traceFragment,
} from './shader.js';
import { brightness, buildLookup } from './spectrum.js';
import { CLOUD_SIZE, LOOK_HEIGHT, LOOK_WIDTH, buildClouds, buildLooks } from './textures.js';

const GLARE_LEVELS = 7;
const GLARE_SHARE = 0.14; // of all light, spread out by the lens
const FIELD_OF_VIEW = 60; // degrees, along the longer side of the screen
const BALLS = ORBITERS.length + MAX_FALLING;
const TRAIL_FADE = [20, 60]; // T after going through the horizon
const vectors = (count, Type) => Array.from({ length: count }, () => new Type());

export class View {
  /** `check` draws where rays end up instead of colours, see test/check. */
  constructor(canvas, { check = false, fineness = 1 } = {}) {
    this.fov = FIELD_OF_VIEW;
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

    this.paths = new THREE.DataTexture(null, SAMPLES, 3 * BALLS, THREE.RGBAFormat, THREE.FloatType);

    const { Vector2, Vector3, Vector4, Matrix3 } = THREE;
    const uniforms = {
      uSize: new Vector2(), uCamera: new Vector3(), uView: new Matrix3(), uZoom: 1, uFineness: fineness,
      uBend: true, uDelay: true, uDilation: true, uShift: true, uBeaming: true,
      uDisk: true, uStars: true, uGrid: false, uSkyGrid: false, uHorizon: false,
      uSpectra: spectra, uClouds: clouds, uLooks: looks, uMilkyWay: milkyWay, uPaths: this.paths,
      uSkyShift: 1, uHottest: 4500, uDiskGain: 1, uSwirl: new Vector2(), uSwirlSeed: new Vector4(),
      uBall: vectors(BALLS, Vector4), uStart: vectors(BALLS, Vector4), uAhead: vectors(BALLS, Vector4),
      uPole: vectors(BALLS, Vector3),
      uLap: vectors(BALLS, Vector4), uTrail: new Array(BALLS).fill(0),
      uCrossing: vectors(MAX_FALLING, Vector4), uCrossingSpeed: vectors(MAX_FALLING, Vector4),
      uOrbiting: 0, uFalling: 0, uPageTime: 0,
    };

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
      uInput: null, uTexel: new Vector2(), uSize: new Vector2(), uGlare: null, uGlareShare: 0,
    });

    // Light is far brighter in places than a screen can show, so 8 bits per colour won't do
    const target = (type) => new THREE.WebGLRenderTarget(1, 1, { type, depthBuffer: false });
    this.light = target(check ? THREE.FloatType : THREE.HalfFloatType);
    this.glare = Array.from({ length: GLARE_LEVELS }, () => target(THREE.HalfFloatType));
  }

  resize() {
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

  /** `T` is the time at the camera. */
  setScene(camera, props, T, settings) {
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
    set('uPageTime', T % 43200);

    // Two generations of clouds, half a life apart. Each new one looks elsewhere in the noise.
    [0, 0.5].forEach((offset, i) => {
      const age = T / SWIRL_TIME + offset;
      uniforms.uSwirl.value.setComponent(i, age - Math.floor(age + 0.5));
      uniforms.uSwirlSeed.value.setComponent(i, 0.37 + 3.1 * i);
    });

    const setPath = (i, { x, z, path }, since) => {
      const start = uniforms.uStart.value[i].set(...x, since);
      const ahead = uniforms.uAhead.value[i].set(...z, path.duration);
      uniforms.uPole.value[i].crossVectors(start, ahead);
    };
    ORBITERS.forEach((o, i) => {
      const { since, angle, tau } = lapAt(o, T);
      uniforms.uBall.value[i].set(o.look, o.size, o.farthest, tau % 43200);
      setPath(i, o, since);
      uniforms.uLap.value[i].set(o.path.end.angle, o.path.end.tau, angle, o.nearest);
      uniforms.uTrail.value[i] = show.orbiters && show.trails ? 1 : 0;
    });
    set('uOrbiting', show.orbiters ? ORBITERS.length : 0);
    set('uFalling', props.falling.length);
    const seen = T - lookBack(camera.distance, effects);
    props.falling.forEach((f, i) => {
      const { position, velocity, rate, angle, tau, T: when } = f.crossing;
      const at = ORBITERS.length + i;
      uniforms.uBall.value[at].set(f.look, f.size, f.reach, 0);
      setPath(at, f, T - f.start);
      uniforms.uLap.value[at].set(angle, tau, 0, 0);
      const fade = (seen - f.start - when - TRAIL_FADE[0]) / (TRAIL_FADE[1] - TRAIL_FADE[0]);
      uniforms.uTrail.value[at] = show.trails && f.path.outline ? 1 - Math.max(0, Math.min(1, fade)) : 0;
      uniforms.uCrossing.value[i].set(...position, f.start + when - T);
      uniforms.uCrossingSpeed.value[i].set(...velocity, rate);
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
