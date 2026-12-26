// Turns gravitational and Doppler shifts into colours, with real spectra instead of tinting.
//
// `g` is the frequency seen divided by the frequency sent. A shift by g moves the whole
// spectrum, so what we see may have been sent out as ultraviolet or infrared. The results go
// into a small texture. Same approach as in Lightspeed, with simpler materials.

export const PER_OCTAVE = 32; // columns per doubling
export const OCTAVES = 11; // from 2^-11 to 2^11
const WIDTH = 2 * OCTAVES * PER_OCTAVE + 1;
export const WHITE = 6500; // K, a black body this hot looks white

/** Black body radiance, up to a constant. Wavelength in nm. */
export const planck = (w, temperature) => 1e18 / w ** 5 / Math.expm1(1.438777e7 / (w * temperature));

/** CIE 1931 colour matching functions, as fitted by Wyman, Sloan and Shirley (2013). */
function observer(w) {
  const g = (mean, left, right) => Math.exp(-0.5 * ((w - mean) * (w < mean ? left : right)) ** 2);
  return [
    0.362 * g(442, 0.0624, 0.0374) + 1.056 * g(599.8, 0.0264, 0.0323) - 0.065 * g(501.1, 0.049, 0.0382),
    0.821 * g(568.8, 0.0213, 0.0247) + 0.286 * g(530.9, 0.0613, 0.0322),
    1.217 * g(437, 0.0845, 0.0278) + 0.681 * g(459, 0.0385, 0.0725),
  ];
}
const TO_RGB = [[3.2406, -1.5372, -0.4986], [-0.9689, 1.8758, 0.0415], [0.0557, -0.204, 1.057]];
const VISIBLE = Array.from({ length: 80 }, (_, i) => 382.5 + 5 * i);
const WEIGHTS = VISIBLE.map((w) => {
  const xyz = observer(w);
  return TO_RGB.map((row) => row[0] * xyz[0] + row[1] * xyz[1] + row[2] * xyz[2]);
});

/** Linear sRGB of a radiance (a function of wavelength). May be outside of what screens show. */
export function toRGB(radiance) {
  const rgb = [0, 0, 0];
  VISIBLE.forEach((w, i) => {
    const l = radiance(w);
    for (let k = 0; k < 3; k++) rgb[k] += WEIGHTS[i][k] * l;
  });
  return rgb;
}

const luminance = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const UNIT = luminance(toRGB((w) => planck(w, WHITE)));

/** Colour of a black body, relative to the brightness of one at 6500 K. */
export const blackbody = (temperature) => toRGB((w) => planck(w, temperature)).map((v) => v / UNIT);
export const brightness = (temperature) => luminance(blackbody(temperature));

// The spheres' colours are mixed from three paints that together reflect everything. Beyond the
// visible range, the red one goes on into the infrared and the blue one into the ultraviolet.
const step = (w, edge) => 1 / (1 + Math.exp((edge - w) / 8));
const PAINTS = [
  (w) => step(w, 590),
  (w) => step(w, 490) - step(w, 590),
  (w) => 1 - step(w, 490),
];

/** Rows: the three paints under white light for each g, then black bodies at g * 6500 K. */
export function buildLookup() {
  const data = new Float32Array(4 * WIDTH * 4);
  for (let column = 0; column < WIDTH; column++) {
    const g = 2 ** ((column - OCTAVES * PER_OCTAVE) / PER_OCTAVE);
    // Total power is kept here. Beaming, another factor g^4, is applied in the shader.
    PAINTS.forEach((paint, row) => {
      const rgb = toRGB((w) => paint(g * w) * planck(g * w, WHITE) * g);
      data.set([...rgb.map((v) => v / UNIT), 1], 4 * (row * WIDTH + column));
    });
    data.set([...blackbody(g * WHITE), 1], 4 * (3 * WIDTH + column));
  }
  return { width: WIDTH, height: 4, data };
}
