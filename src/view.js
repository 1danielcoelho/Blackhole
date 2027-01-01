// Everything three.js: textures, uniforms and the passes that make up a frame.

import * as THREE from 'three';
import { COLLAPSE_SAMPLES } from './bodies.js';
import { CELLS } from './cells.js';
import { Hole } from './physics.js';
import { BALLS, LOOKS, MAX_FALLING, ORBITING, ROWS, SAMPLES, TRAILS } from './props.js';
import { Resolution } from './resolution.js';
import {
  DISK_OUTER, HEAT_SAMPLES, SWIRL_LEVELS, SWIRL_TIME, finishFragment, fullscreenVertex, growFragment, shrinkFragment, traceFragment,
} from './shader.js';
import { brightness, buildLookup } from './spectrum.js';
import { CLOUD_SIZE, LOOK_HEIGHT, LOOK_WIDTH, buildClouds, buildLooks } from './textures.js';

const GLARE_LEVELS = 7;
const GLARE_SHARE = 0.14; // of all light, spread out by the lens
const FIELD_OF_VIEW = 60; // degrees, along the longer side of the screen
const TRAIL_FADE = [4, 12]; // s of ours after something is gone
const DISK_GAIN = 5; // how bright the hottest part of the disk is without spin
const ADAPTING = 0.25; // how much the camera adapts if spin makes it hotter: 1 is completely
const STAR_GAIN = 10; // how bright the hottest parts of a star are
const BEAMS = 6;
const FIELD_SHELLS = [1.5, 2.3, 4, 30]; // how far out magnetic field lines go, in radii of the star
const MOST_ADAPTED = 7000; // K. The camera adjusts to disks up to this, hotter ones are too bright.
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

    this.paths = new THREE.DataTexture(null, SAMPLES, ROWS * BALLS, THREE.RGBAFormat, THREE.FloatType);
    const integers = (width, height, depth, format, internalFormat) => {
      const texture = new THREE.Data3DTexture(null, width, height, depth);
      return Object.assign(texture, { format, type: THREE.UnsignedIntType, internalFormat });
    };
    this.cells = integers(CELLS, CELLS, CELLS, THREE.RGIntegerFormat, 'RG32UI');
    // The cells of 4 x 4 lines side by side, as a texture can't be very deep
    this.pieces = integers(4 * CELLS, Math.ceil(TRAILS / 4) * CELLS, CELLS, THREE.RedIntegerFormat, 'R32UI');
    this.pieces.image.data = new Uint32Array(4 * Math.ceil(TRAILS / 4) * CELLS ** 3);
    this.heat = new THREE.DataTexture(new Float32Array(HEAT_SAMPLES), HEAT_SAMPLES, 1, THREE.RedFormat, THREE.FloatType);
    const still = new Hole(0);
    this.mostHeat = Math.max(...Array.from({ length: 1000 }, (_, i) => still.friction(3 + 0.005 * i)));

    const { Vector2, Vector3, Vector4, Matrix3 } = THREE;
    const uniforms = {
      uSize: new Vector2(), uCamera: new Vector3(), uView: new Matrix3(), uZoom: 1, uFineness: fineness,
      uBend: true, uDelay: true, uDilation: true, uShift: true, uBeaming: true,
      uDisk: true, uStars: true, uGrid: false, uSkyGrid: false, uHorizon: false,
      uSpectra: spectra, uClouds: clouds, uLooks: looks, uMilkyWay: milkyWay, uHeat: this.heat,
      uPaths: this.paths, uCells: this.cells, uPieces: this.pieces,
      uSkyShift: 1, uHottest: 4500, uDiskGain: 1, uLamp: 1, uSwirl: vectors(SWIRL_LEVELS, Vector2),
      uSpin: 0, uHorizons: new Vector2(1, 0), uTurned: 0, uInnermost: 3,
      uBall: vectors(BALLS, Vector4), uTrail: vectors(TRAILS, Vector4), uWanted: 0, uFalling: 0, uPageTime: 0,
      uCrossing: vectors(MAX_FALLING, Vector4), uCrossingSpeed: vectors(MAX_FALLING, Vector4),
      uCrossingClock: new Array(MAX_FALLING).fill(0), uAhead: 0.5, uTurning: 0,
      uStar: new Vector4(3, 1e9, 1, 1e9), uRadii: new Float32Array(COLLAPSE_SAMPLES), uMagnet: new Vector3(0, 1, 0),
      uStarGain: 1, uBlur: 0, uField: false, uShells: new Vector4(), uBeams: 0,
    };

    this.quad = new THREE.Mesh(new THREE.BufferGeometry());
    this.quad.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.quad.frustumCulled = false;
    this.camera = new THREE.Camera();
    const defines = check ? { CHECK: 1 } : {};
    this.trace = this.traceHole = pass(traceFragment, uniforms, { defines });
    this.traceStar = pass(traceFragment, {}, { defines: { ...defines, STAR: 1 } });
    this.traceStar.uniforms = this.trace.uniforms;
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

  /** Compiling the shader for stars takes seconds, so do it in the background. */
  async prepareStar() {
    await this.renderer.compileAsync(new THREE.Mesh(this.quad.geometry, this.traceStar), this.camera);
    this.starReady = true;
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

  setHole(hole) {
    const { uniforms } = this.trace;
    uniforms.uSpin.value = hole.a;
    uniforms.uHorizons.value.set(hole.outer, hole.inner);
    uniforms.uInnermost.value = hole.innermost;
    // Closer together near the inner edge, where more happens. 1 is the most without spin.
    const { data } = this.heat.image;
    for (let i = 0; i < HEAT_SAMPLES; i++) {
      const r = hole.innermost + (DISK_OUTER - hole.innermost) * (i / (HEAT_SAMPLES - 1)) ** 2;
      data[i] = Math.max(0, hole.friction(r)) / this.mostHeat;
    }
    this.heat.needsUpdate = true;
    this.gain = DISK_GAIN * Math.max(...data) ** -ADAPTING;
    this.hole = hole;
  }

  setPaths({ paths, cells, pieces }) {
    this.paths.image.data = paths;
    this.cells.image.data = cells;
    const { data, width, height } = this.pieces.image;
    const size = CELLS ** 3;
    for (let trail = 0; trail < TRAILS; trail++) {
      const corner = CELLS * (trail % 4) + width * CELLS * Math.floor(trail / 4);
      for (let row = 0; row < CELLS ** 2; row++) {
        const from = trail * size + CELLS * row;
        const to = corner + width * ((row % CELLS) + height * Math.floor(row / CELLS));
        data.set(pieces.subarray(from, from + CELLS), to);
      }
    }
    for (const texture of [this.paths, this.cells, this.pieces]) texture.needsUpdate = true;
  }

  setStar({ body: { star, tilt }, shrink, hole, T, passed }, { show }) {
    this.trace = star ? this.traceStar : this.traceHole;
    if (!star) return;
    const { uniforms } = this.trace;
    const size = hole.star?.radius ?? shrink.from;
    if (shrink) {
      const start = shrink.start - T;
      uniforms.uStar.value.set(size, start, shrink.step, start + shrink.crossing);
      uniforms.uRadii.value = shrink.radii;
    } else uniforms.uStar.value.set(size, 1e9, 1, 1e9);
    uniforms.uMagnet.value.set(Math.sin(tilt), Math.cos(tilt), 0);
    uniforms.uStarGain.value = STAR_GAIN / this.exposedFor;
    uniforms.uField.value = show.field && !shrink;
    uniforms.uBeams.value = show.beams && !shrink ? BEAMS : 0;
    uniforms.uShells.value.fromArray(FIELD_SHELLS.map((v) => v * size));
    // What turns too far during one frame gets blurred, as in a real camera
    const blur = Math.min(Math.abs(hole.turning * passed), 2 * Math.PI);
    uniforms.uBlur.value = blur > 0.5 ? blur : 0;
  }

  /** The time is that of `props`. */
  setScene(camera, props, settings) {
    const { uniforms } = this.trace;
    const set = (name, value) => (uniforms[name].value = value);
    const { effects, show } = settings;
    const { hole, T, seen } = props;
    if (this.hole !== hole) this.setHole(hole);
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
    set('uSkyShift', 1 / hole.hoverRate(camera.position()));
    set('uHottest', settings.temperature);
    const exposedFor = (this.exposedFor = brightness(Math.min(settings.temperature, MOST_ADAPTED)));
    set('uDiskGain', this.gain / exposedFor);
    // Things near a disk that is too bright are lit by it too
    const excess = brightness(settings.temperature) / exposedFor;
    set('uLamp', show.disk || hole.star ? 1 + 0.1 * (excess - 1) : 1);
    set('uPageTime', T % 43200);
    set('uTurning', hole.turning);
    set('uTurned', (props.turned + (T - seen) * hole.turning) % (2 * Math.PI));

    this.setStar(props, settings);

    // Two generations of clouds, half a life apart
    uniforms.uSwirl.value.forEach((ages, level) => {
      const age = ((props.flowed + T - seen) * 2 ** level) / SWIRL_TIME;
      ages.set(age - Math.floor(age + 0.5), age - Math.floor(age));
      ages.y -= 0.5;
    });

    const trail = (i, body, brightness, side, length) =>
      uniforms.uTrail.value[i].set(ROWS * body + 2, show.trails ? brightness : 0, side, length);
    props.orbiting.forEach((o, i) => {
      uniforms.uBall.value[i].set(o.look, o.size, T - o.first, 1);
      trail(2 * i, i, show.orbiters ? 1 : 0, -1, o.half);
      trail(2 * i + 1, i, show.orbiters ? 1 : 0, 1, o.half);
    });
    // If they rush around too fast to see, their orbits are all there is
    set('uAhead', props.rushing ? 1 : 0.5);
    set('uWanted', show.orbiters && !props.rushing ? 2 ** BALLS - 1 : 2 ** BALLS - 2 ** ORBITING);
    set('uFalling', props.falling.length);
    props.falling.forEach((f, i) => {
      const { x, v, rate, tau, T: when } = f.crossing;
      uniforms.uBall.value[ORBITING + i].set(f.look, f.size, T - f.start, f.duration / (SAMPLES - 1));
      uniforms.uCrossing.value[i].set(...x, f.start + when - T);
      uniforms.uCrossingSpeed.value[i].set(...v, rate);
      uniforms.uCrossingClock.value[i] = tau;
      const fade = (f.gone - TRAIL_FADE[0]) / (TRAIL_FADE[1] - TRAIL_FADE[0]);
      trail(2 * ORBITING + i, ORBITING + i, 1 - Math.max(0, Math.min(1, fade)), 0, 1);
    });
    if (props.changed) {
      this.setPaths(props);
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
