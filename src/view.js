// Everything three.js: textures, uniforms and the passes that make up a frame.

import * as THREE from 'three';
import { COLLAPSE_SAMPLES } from './bodies.js';
import { CELLS } from './cells.js';
import { CLOUD_SIZE, buildClouds } from './clouds.js';
import { Hole } from './physics.js';
import { BALLS, CLOCK, MAX_FALLING, ORBITING, ROWS, SAMPLES, TRAILS } from './props.js';
import { Resolution } from './resolution.js';
import {
  DISK_OUTER, HEAT_SAMPLES, SHELLS, SWIRL_LEVELS, SWIRL_TIME, blendFragment, finishFragment, fullscreenVertex, growFragment, shrinkFragment, traceFragment,
} from './shader.js';
import { loadLooks, loadMilkyWay, loadStars } from './sky.js';
import { blackbody, brightness, buildLookup } from './spectrum.js';

const GLARE_LEVELS = 7;
const GLARE_SHARE = 0.14; // of all light, spread out by the lens
const FIELD_OF_VIEW = 60; // degrees, along the longer side of the screen
const TRAIL_FADE = [4, 12]; // s of ours after something is gone
const DISK_LAMP = 12; // how much light the disk gives to things around it
const DISK_GAIN = 5; // how bright the hottest part of the disk is without spin
const ADAPTING = 0.25; // how much the camera adapts if spin makes it hotter: 1 is completely
const STAR_GAIN = 4; // how bright a star is
const BEAMS = 70;
const FIELD_SHELLS = [1.25, 1.55, 1.95, 2.5, 3.4, 5.5, 14]; // how far out the magnetic field is drawn, in radii of the star
const KEEP = 0.88; // share of the earlier frames in each one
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

    const assets = new URL('../assets/', import.meta.url);
    const sharp = fineness === 1 && this.renderer.capabilities.maxTextureSize >= 8192;
    const looks = loadLooks(assets, sharp ? 2048 : 1024);
    const milkyWay = loadMilkyWay(assets, sharp);
    const stars = loadStars(new URL('stars.bin', assets));
    this.loaded = Promise.all([looks.loaded, milkyWay.sharper, stars.loaded]);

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
    this.radii = new THREE.DataTexture(new Float32Array(COLLAPSE_SAMPLES), COLLAPSE_SAMPLES, 1, THREE.RedFormat, THREE.FloatType);
    const still = new Hole(0);
    this.mostHeat = Math.max(...Array.from({ length: 1000 }, (_, i) => still.friction(3 + 0.005 * i)));

    const { Vector2, Vector3, Vector4, Matrix3 } = THREE;
    const uniforms = {
      uSize: new Vector2(), uShift_: new Vector3(), uCamera: new Vector3(), uView: new Matrix3(), uZoom: 1, uFineness: fineness,
      uBend: true, uDelay: true, uDilation: true, uShift: true, uBeaming: true,
      uDisk: true, uStars: true, uGrid: false, uSkyGrid: false, uHorizon: false,
      uSpectra: spectra, uClouds: clouds, uLooks: looks.texture, uMilkyWay: milkyWay.texture, uHeat: this.heat,
      uStarList: stars.list, uStarCells: stars.cells,
      uPaths: this.paths, uCells: this.cells, uPieces: this.pieces,
      uSkyShift: 1, uHottest: 4500, uDiskGain: 1, uLamp: new Vector3(), uSwirl: vectors(SWIRL_LEVELS, Vector2),
      uSpin: 0, uHorizons: new Vector2(1, 0), uTurned: 0, uInnermost: 3,
      uBall: vectors(BALLS, Vector4), uTrail: vectors(TRAILS, Vector4), uWanted: 0, uFalling: 0, uPageTime: 0,
      uCrossing: vectors(MAX_FALLING, Vector4), uCrossingSpeed: vectors(MAX_FALLING, Vector4),
      uCrossingClock: new Array(MAX_FALLING).fill(0), uAhead: 0.5, uTurning: 0,
      uStar: new Vector4(3, 1e9, 1, 1e9), uRadii: this.radii, uMagnet: new Vector3(0, 1, 0),
      uStarLight: new Vector2(10000, 1), uChurn: 0, uBlur: 0, uField: false, uPlasma: 0, uShells: new Float32Array(SHELLS), uBeams: 0,
    };

    this.quad = new THREE.Mesh(new THREE.BufferGeometry());
    this.quad.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.quad.frustumCulled = false;
    this.camera = new THREE.Camera();
    const defines = check ? { CHECK: 1 } : {};
    this.trace = this.traceHole = pass(traceFragment, uniforms, { defines });
    this.traceStar = pass(traceFragment, {}, { defines: { ...defines, STAR: 1 } });
    this.traceStar.uniforms = this.trace.uniforms;
    this.blend = pass(blendFragment, { uInput: null, uTexel: new Vector2(), uSize: new Vector2(), uBefore: null, uKeep: 0 });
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
    this.history = [this.light, target(THREE.HalfFloatType), target(THREE.HalfFloatType)]; // the newest picture is in the second
    this.frame = 0;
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
    for (const picture of this.history) picture.setSize(width, height);
    this.keep = 0;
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

  setStar({ body: { star, tilt, tint, plasma }, shrink, hole, T, passed, watched }, { show }) {
    this.trace = star ? this.traceStar : this.traceHole;
    if (!star) return;
    const { uniforms } = this.trace;
    const size = hole.star?.radius ?? shrink.from;
    if (shrink) {
      const start = shrink.start - T;
      uniforms.uStar.value.set(size, start, shrink.step, start + shrink.crossing);
      if (this.radii.image.data !== shrink.radii) Object.assign(this.radii, { needsUpdate: true }).image.data = shrink.radii;
    } else uniforms.uStar.value.set(size, 1e9, 1, 1e9);
    uniforms.uMagnet.value.set(Math.sin(tilt), Math.cos(tilt), 0);
    uniforms.uStarLight.value.set(tint, STAR_GAIN / brightness(tint));
    uniforms.uChurn.value = watched;
    uniforms.uField.value = show.field && !shrink;
    uniforms.uPlasma.value = shrink ? 0 : plasma;
    uniforms.uBeams.value = show.beams && !shrink ? BEAMS : 0;
    uniforms.uShells.value = FIELD_SHELLS.map((v) => v * size);
    if (!shrink) this.light_(uniforms.uLamp.value, tint, (0.3 * STAR_GAIN * size ** 2) / brightness(tint));
    // What turns too far during one frame gets blurred, as in a real camera
    const blur = Math.min(Math.abs(hole.turning * passed), 2 * Math.PI);
    uniforms.uBlur.value = blur > 0.5 ? blur : 0;
  }

  /** Adds the light of something hot. */
  light_(sum, temperature, strength) {
    blackbody(temperature).forEach((v, i) => sum.setComponent(i, sum.getComponent(i) + strength * Math.max(v, 0)));
  }

  /** The time is that of `props`. */
  setScene(camera, props, settings) {
    const { uniforms } = this.trace;
    const set = (name, value) => (uniforms[name].value = value);
    const { effects, show } = settings;
    const { hole, T, seen } = props;
    if (this.hole !== hole) this.setHole(hole);
    const { right, up, back } = camera.axes();
    // How many pixels the sky moves since the last frame
    const moved = this.back ? Math.hypot(...back.map((v, i) => v - this.back[i])) + Math.abs(Math.log(camera.distance / this.away)) : 1;
    this.keep = KEEP / (1 + (moved * this.light.height) / uniforms.uZoom.value / 2);
    [this.back, this.away] = [back, camera.distance];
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
    uniforms.uLamp.value.set(0, 0, 0);
    if (show.disk) this.light_(uniforms.uLamp.value, 0.75 * settings.temperature, (DISK_LAMP * this.gain) / exposedFor);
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
    let wanted = 2 ** BALLS - 2 ** ORBITING;
    props.orbiting.forEach((o, i) => {
      uniforms.uBall.value[i].set(o.look, o.size, T - o.first, 1);
      const shown = o.look === CLOCK ? show.clock : show.orbiters;
      if (shown && !props.rushing) wanted |= 1 << i;
      trail(2 * i, i, shown ? 1 : 0, -1, o.half);
      trail(2 * i + 1, i, shown ? 1 : 0, 1, o.half);
    });
    // If they rush around too fast to see, their orbits are all there is
    set('uAhead', props.rushing ? 1 : 0.5);
    set('uWanted', wanted);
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
    // Points spread evenly over a pixel, and over the distance between samples (Roberts' sequence)
    const spread = (step) => (this.frame * step) % 1;
    this.frame = (this.frame + 1) % 1024;
    this.trace.uniforms.uShift_.value.set(spread(0.7548776662) - 0.5, spread(0.5698402909) - 0.5, spread(0.6180339887));
    this.run(this.trace, this.light);
    this.history.push(...this.history.splice(1, 1)); // the older one gets overwritten
    const [, now, before] = this.history;
    this.blend.uniforms.uBefore.value = before.texture;
    this.blend.uniforms.uKeep.value = this.keep;
    this.run(this.blend, now, this.light);
    const { glare } = this;
    if (settings.show.glare) {
      glare.forEach((target, i) => this.run(this.shrink, target, i ? glare[i - 1] : now));
      for (let i = GLARE_LEVELS - 1; i > 0; i--) this.run(this.grow, glare[i - 1], glare[i]);
    }
    this.finish.uniforms.uGlare.value = glare[0].texture;
    this.finish.uniforms.uGlareShare.value = settings.show.glare ? GLARE_SHARE : 0;
    this.run(this.finish, null, now);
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
