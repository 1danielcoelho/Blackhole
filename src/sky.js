// The real stars that can be seen by eye, and a few times fainter ones, as points. All fainter
// ones are in the picture of the Milky Way. Both are made by tools/make-sky.py.

import * as THREE from 'three';
import { SKY_CELLS } from './cells.js';

const WIDTH = 1024; // of the texture with the list

const floats = (width, height, format) => {
  const channels = format === THREE.RGFormat ? 2 : 4;
  const texture = new THREE.DataTexture(new Float32Array(channels * width * height), width, height, format, THREE.FloatType);
  texture.needsUpdate = true;
  return texture;
};

/** `list` has for each star its place on the face, brightness and temperature, and `cells` where each square starts in it and how many it has. */
export function loadStars(url) {
  const list = floats(WIDTH, 48, THREE.RGBAFormat);
  const cells = floats(SKY_CELLS, 6 * SKY_CELLS, THREE.RGFormat);
  const load = async () => {
    const data = new DataView(await (await fetch(url)).arrayBuffer());
    const cellOf = (v) => Math.min(Math.floor((v * 0.5 + 0.5) * SKY_CELLS), SKY_CELLS - 1);
    for (let i = 0; i < data.byteLength / 8; i++) {
      const [u, v] = [0, 2].map((at) => (data.getUint16(8 * i + at, true) / 65535) * 2 - 1);
      const magnitude = data.getUint8(8 * i + 5) / 25 - 2;
      list.image.data.set([u, v, 10 ** (-0.4 * magnitude), data.getUint16(8 * i + 6, true)], 4 * i);
      const cell = 2 * (SKY_CELLS * (SKY_CELLS * data.getUint8(8 * i + 4) + cellOf(v)) + cellOf(u));
      // They are sorted by cell. One that is exactly on an edge could be off, which doesn't matter.
      if (!cells.image.data[cell + 1]++) cells.image.data[cell] = i;
    }
    list.needsUpdate = cells.needsUpdate = true;
  };
  return { list, cells, loaded: load() };
}

/** The Milky Way. Starts with a small version, and gets a better one if that is worth it. */
export function loadMilkyWay(folder, sharp) {
  const texture = new THREE.Texture();
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  const show = async (name) => {
    const image = await new THREE.ImageLoader().loadAsync(new URL(name, folder).href);
    texture.dispose(); // its size changes
    texture.image = image;
    texture.needsUpdate = true;
  };
  const loaded = show('milkyway-small.webp');
  return { texture, loaded, sharper: loaded.then(() => sharp && show('milkyway.webp')) };
}

const LOOKS = ['jupiter.jpg', 'earth.jpg', 'neptune.jpg', 'phobos.jpg', 'manhattan.webp']; // in the order of props.js

/** Maps of planets and moons, and a picture of Manhattan from above. One layer for each. */
export function loadLooks(folder, width) {
  const height = width / 2;
  const size = 4 * width * height;
  const texture = new THREE.DataArrayTexture(new Uint8Array(size * LOOKS.length).fill(90), width, height, LOOKS.length);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  const loaded = Promise.all(LOOKS.map(async (name, layer) => {
    const image = await new THREE.ImageLoader().loadAsync(new URL(name, folder).href);
    const context = Object.assign(document.createElement('canvas'), { width, height }).getContext('2d', { willReadFrequently: true });
    context.drawImage(image, 0, 0, width, height);
    texture.image.data.set(context.getImageData(0, 0, width, height).data, size * layer);
  })).then(() => (texture.needsUpdate = true));
  return { texture, loaded };
}
