// All GLSL lives here. The black hole is drawn by following one light ray per pixel backwards
// in time, from the camera through curved spacetime to whatever sent the light. With STAR
// defined, there is a star in the center instead.
//
// Units, coordinates and equations are those of physics.js. In uniforms, T counts from now.

import { COLLAPSE_SAMPLES } from './bodies.js';
import { CELLS, FAR, NEAR } from './cells.js';
import { BALLS, MAX_FALLING, ORBITING, ROWS, SAMPLES, TRAILS } from './props.js';
import { OCTAVES, PER_OCTAVE } from './spectrum.js';

const GONE = 1.4; // T after the middle of a sphere went through the horizon

export const DISK_OUTER = 14;
export const SWIRL_TIME = 60; // how long a pattern in the gas lasts, where it isn't fast
export const SWIRL_LEVELS = 4; // each of these halves that
export const HEAT_SAMPLES = 256;
const float = (x) => (Number.isInteger(x) ? `${x}.0` : `${x}`);

export const fullscreenVertex = /* glsl */ `
in vec3 position;
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

// --- Spacetime -----------------------------------------------------------------------------
const spacetime = /* glsl */ `
uniform float uSpin; // a, from 0 to 0.5
uniform vec2 uHorizons; // radius of the outer and the inner one
uniform bool uBend;
uniform bool uDelay;

const float CLOSE = 0.003; // rays that get this close to the horizon are treated as falling in
const float FAR = ${float(FAR)}; // everything but the sky is closer

vec3 aside(vec3 v) { return vec3(v.z, 0.0, -v.x); } // by 90 degrees around the axis, flattened

vec3 turn(vec3 v, float angle) {
  float c = cos(angle), s = sin(angle);
  return vec3(c * v.x + s * v.z, v.y, c * v.z - s * v.x);
}

float radius(vec3 x) {
  float b = dot(x, x) - uSpin * uSpin;
  return sqrt(0.5 * (b + sqrt(b * b + 4.0 * uSpin * uSpin * x.y * x.y)));
}
vec3 place(float r, vec3 n) { return r * n + uSpin * aside(n); }
vec3 direction(vec3 x, float r) { // the n that belongs to a place
  vec3 n = (r * x - uSpin * aside(x)) / (r * r + uSpin * uSpin);
  n.y = x.y / r;
  return n;
}
float area(float r, vec3 n) { return r * r + uSpin * uSpin * n.y * n.y; }
float pull(float r, vec3 n) { return r / area(r, n); } // f of the metric

// Speeds of r and n that belong to a velocity
void split(vec3 x, float r, vec3 n, vec3 v, out float dr, out vec3 dn) {
  float w = r * r + uSpin * uSpin;
  dr = (r * (v.x * x.x + v.z * x.z) + n.y * w * v.y) / area(r, n);
  vec3 rest = v - dr * n;
  dn = (r * rest - uSpin * aside(rest)) / w;
  dn.y = rest.y / r;
}

// A light ray, followed backwards
struct Ray {
  vec3 x;
  float T;
  // The motion as in physics.js. Without bending, only x and dn are used, and dn is the direction.
  float u, du;
  vec3 n, dn;
  float psi;
};

// These never change along a ray. The camera sees frequency 1.
float E, L, K; // L and E are those of the light, not of the ray that goes back in time
vec3 gBend; // factors in the acceleration of u

float speedUp(float u) { return u * (gBend.x + u * (gBend.y - u * gBend.z)); }
vec3 speedUp(vec3 n) {
  float slant = uSpin * uSpin * E * E;
  vec3 a = -(K + 2.0 * slant * n.y * n.y) * n;
  a.y += slant * n.y;
  return a;
}

// Speed of psi
float dragging(float r, float du) {
  return uSpin * (-du * r * r + uSpin * L - r * E) / (r * r - r + uSpin * uSpin);
}

// Starts at a camera that hovers in place, looking in direction d
Ray startRay(vec3 x, vec3 d) {
  Ray ray = Ray(x, 0.0, 0.0, 0.0, vec3(0), d, 0.0);
  float r = radius(x);
  ray.n = direction(x, r);
  float f = pull(r, ray.n);
  E = sqrt(1.0 - f);
  if (!uBend) return ray;
  vec3 v = d + ray.n * dot(d, ray.n) * (E - 1.0);
  float down = dot(ray.n, v);
  vec3 lowered = v + f * (down - (E - f * down) / (1.0 - f)) * ray.n;
  L = x.x * lowered.z - x.z * lowered.x;
  float dr;
  split(x, r, ray.n, v, dr, ray.dn);
  float w = area(r, ray.n);
  ray.u = 1.0 / r;
  ray.du = -dr * w * ray.u * ray.u;
  ray.dn = w * ray.dn - dragging(r, ray.du) * aside(ray.n);
  float slant = uSpin * uSpin * E * E;
  K = dot(ray.dn, ray.dn) - slant * ray.n.y * ray.n.y;
  float Q = K - L * L;
  gBend = vec3(slant - K, 1.5 * ((L - uSpin * E) * (L - uSpin * E) + Q), 2.0 * uSpin * uSpin * Q);
  return ray;
}

// Moves only u and n on, with Nystrom's method, which is made for equations like these. Also
// tells where they are after half of the step.
Ray fly(Ray ray, float ds, out float half_, out vec3 middle) {
  Ray next = ray;
  float a = speedUp(ray.u);
  half_ = ray.u + ds * (0.5 * ray.du + 0.125 * ds * a);
  float b = speedUp(half_);
  float c = speedUp(ray.u + ds * (ray.du + 0.5 * ds * b));
  next.u = ray.u + ds * (ray.du + ds * (a + 2.0 * b) / 6.0);
  next.du = ray.du + ds * (a + 4.0 * b + c) / 6.0;
  vec3 A = speedUp(ray.n);
  middle = ray.n + ds * (0.5 * ray.dn + 0.125 * ds * A);
  vec3 B = speedUp(middle);
  vec3 C = speedUp(ray.n + ds * (ray.dn + 0.5 * ds * B));
  next.n = ray.n + ds * (ray.dn + ds * (A + 2.0 * B) / 6.0);
  next.dn = ray.dn + ds * (A + 4.0 * B + C) / 6.0;
  return next;
}

// All the way out, from a place where little happens on the way
Ray flyAway(Ray ray) {
  float a;
  vec3 b;
  ray.psi += uSpin * ray.u;
  ray = fly(ray, -ray.u / ray.du, a, b);
  return fly(ray, -ray.u / ray.du, a, b); // the first attempt isn't exactly at infinity
}

// dl is the length of the step, more or less
Ray stepBent(Ray ray, float ds, out float dl) {
  float half_;
  vec3 middle;
  Ray next = fly(ray, ds, half_, middle);

  // T and psi change by things divided by the distances to both horizons. These parts are exact
  // for a radius that changes evenly during the step.
  float r0 = 1.0 / ray.u, r1 = 1.0 / next.u, r = 1.0 / half_;
  float gap = uHorizons.x - uHorizons.y;
  vec2 h0 = max(r0 - uHorizons, 1e-5), h1 = max(r1 - uHorizons, 1e-5);
  vec2 rise = log(h1 / h0);
  vec2 slope = h1 - h0;
  vec2 mean = mix(2.0 / (h0 + h1), rise / slope, greaterThan(abs(slope), 1e-3 * h0)) * ds;
  mean.y = -mean.y;
  float w = r * r + uSpin * uSpin * middle.y * middle.y;
  dl = ds * (area(r0, ray.n) + 4.0 * w + area(r1, next.n)) / 6.0;
  next.psi = ray.psi + uSpin / gap * (rise.x - rise.y + dot(mean, uSpin * L - E * uHorizons));
  if (uDelay) {
    float outward = (uHorizons.x * rise.x - uHorizons.y * rise.y) / gap;
    next.T = ray.T - E * (dl + ds * (1.0 + (r0 + 4.0 * r + r1) / 6.0)) + outward
      - dot(mean, (E - uSpin * L) * uHorizons - uSpin * uSpin * E) / gap;
  }
  next.x = place(r1, turn(next.n, next.psi));
  return next;
}

Ray stepRay(Ray ray, float ds, out float dl) {
  Ray next = ray;
  if (uBend) next = stepBent(ray, ds, dl);
  else {
    dl = ds;
    next.x += ds * ray.dn;
    if (uDelay) next.T -= ds;
  }
  return next;
}

float stepSize(Ray ray, float r, float size) {
  if (r > FAR) { // nothing to miss out here
    if (!uBend) return max(r - FAR, 0.1);
    float ds = 0.15 / sqrt(K + 1e-6);
    if (ray.du > 0.0) ds = min(ds, min(1.02 / FAR - ray.u, 0.25 * ray.u) / ray.du);
    return ds;
  }
  float dl = size * r * mix(0.3, 1.0, smoothstep(1.0, 4.0, r));
  // Don't jump over the horizon
  if (!uBend) return min(dl, 0.5 * (r - uHorizons.x) + 0.0005);
  float ds = min(dl * ray.u * ray.u, (0.3 * (r - uHorizons.x) + 0.0005) / (abs(ray.du) * r * r + 1e-6));
  return min(ds, 0.3 / (abs(dragging(r, ray.du)) + 1e-6));
}

// Without bending, light gets the energy that it has when it really goes this way
float frequencyStraight(Ray ray, vec3 v, float vT) {
  float r = radius(ray.x);
  vec3 n = direction(ray.x, r);
  float f = pull(r, n), c = -dot(ray.dn, n);
  float S = sqrt(max(1.0 - f + f * c * c, 1e-4));
  float lowered = c > 0.0 ? (c + S) / max(1.0 - f, 1e-3) : (1.0 - c * c) / (S - c);
  return E * vT - E / S * dot(f * lowered * n - ray.dn, v);
}

float frequencyBent(Ray ray, float height, vec3 v, float vT) {
  float r = uHorizons.x + height;
  vec3 n = turn(ray.n, ray.psi);
  float dr;
  vec3 dn;
  split(place(r, n), r, n, v, dr, dn);
  float outward = (ray.du / (ray.u * ray.u) + r * E - uSpin * L) / (height * (r - uHorizons.y));
  return E * vT + dot(turn(ray.dn, ray.psi), dn) - outward * dr;
}

// Frequency for something with velocity v per unit of its own time, which uses up vT of T.
// height is the distance from the horizon, which may be far too small to get from the ray.
float frequencyAt(Ray ray, float height, vec3 v, float vT) {
  return uBend ? frequencyBent(ray, height, v, vT) : frequencyStraight(ray, v, vT);
}

// Offsets from a small moving object, at one moment of T, turned into what somebody riding on
// it would measure. That covers both the curvature of space and length contraction.
struct Rider { vec3 up; float stretch; vec3 push; };

Rider rider(vec3 center, vec3 v, float vT) {
  float r = max(radius(center), 0.1);
  Rider o;
  o.up = direction(center, r);
  float f = uBend ? pull(r, o.up) : 0.0;
  o.stretch = sqrt(1.0 + f) - 1.0;
  vec3 p = v + vT * f / (1.0 + f) * o.up;
  p += o.stretch * dot(p, o.up) * o.up;
  o.push = p / sqrt(1.0 + sqrt(1.0 + dot(p, p)));
  return o;
}

vec3 measure(Rider o, vec3 d) {
  d += o.stretch * dot(d, o.up) * o.up;
  return d + dot(d, o.push) * o.push;
}

float diskSpeed(float r) { return 0.70710678 / (r * sqrt(r) + uSpin * 0.70710678); }
`;

// --- Colours -------------------------------------------------------------------------------
const colours = /* glsl */ `
uniform sampler2D uSpectra;
uniform bool uShift;
uniform bool uBeaming;

vec3 lookup(int row, float x) { // x = log2 of a shift
  x = clamp((x + ${float(OCTAVES)}) * ${float(PER_OCTAVE)}, 0.0, ${float(2 * OCTAVES * PER_OCTAVE)} - 0.01);
  int i = int(x);
  return mix(texelFetch(uSpectra, ivec2(i, row), 0).rgb, texelFetch(uSpectra, ivec2(i + 1, row), 0).rgb, x - float(i));
}

vec3 blackbody(float temperature) { return lookup(3, log2(temperature / 6500.0)); }

// Radiance seen from a black body when frequencies arrive multiplied by g
vec3 glow(float temperature, float g) {
  float power = uShift == uBeaming ? 1.0 : pow(g, uShift ? -4.0 : 4.0);
  return blackbody(uShift ? temperature * g : temperature) * (uShift || uBeaming ? power : 1.0);
}

// Same for a surface of some colour under white light
vec3 lit(vec3 colour, float g) {
  float x = uShift ? log2(g) : 0.0;
  vec3 light = colour.r * lookup(0, x) + colour.g * lookup(1, x) + colour.b * lookup(2, x);
  return light * (uBeaming ? pow(g, 4.0) : 1.0);
}
`;

// --- Sky -----------------------------------------------------------------------------------
const sky = /* glsl */ `
uniform sampler2D uMilkyWay;
uniform float uSkyShift; // how much bluer light gets on its way down to the camera
uniform bool uSkyGrid;
uniform bool uStars;

uvec3 scramble(uvec3 v) { // pcg3d
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}
vec3 random3(ivec3 p) { return vec3(scramble(uvec3(p + 1000)) >> 8u) / 16777216.0; }

vec3 fromFace(int face, vec2 p) {
  float s = face < 3 ? 1.0 : -1.0;
  int axis = face % 3;
  return normalize(axis == 0 ? vec3(s, p) : axis == 1 ? vec3(p.y, s, p.x) : vec3(p, s));
}

// Stars are blurred to the size of a pixel, keeping their total light. Where lensing squeezes
// the sky they get dimmer, and where it magnifies they get brighter, as they really would.
vec3 stars(vec3 d, float pixel) {
  vec3 a = abs(d);
  int axis = a.x > a.y && a.x > a.z ? 0 : a.y > a.z ? 1 : 2;
  int face = d[axis] > 0.0 ? axis : axis + 3;
  vec2 p = (axis == 0 ? d.yz : axis == 1 ? d.zx : d.xy) / a[axis];
  const float SIZE = 0.0005;
  float spread = SIZE * SIZE + 0.4 * pixel * pixel;
  vec3 sum = vec3(0);
  for (int layer = 0; layer < 3; layer++) {
    float cells = layer == 0 ? 11.0 : layer == 1 ? 36.0 : 100.0;
    ivec2 corner = ivec2(floor((p * 0.5 + 0.5) * cells - 0.5));
    for (int i = 0; i < 4; i++) {
      ivec2 cell = corner + ivec2(i & 1, i >> 1);
      vec3 h = random3(ivec3(cell, face + 6 * layer));
      vec2 at = (vec2(cell) + 0.1 + 0.8 * h.xy) / cells * 2.0 - 1.0;
      if (any(greaterThan(abs(at), vec2(1)))) continue;
      vec3 offset = fromFace(face, at) - d;
      vec3 more = random3(ivec3(cell, 50 + face + 6 * layer));
      float flux = pow(more.x + 0.02, -1.2) * (layer == 0 ? 5.0 : layer == 1 ? 0.5 : 0.1);
      float temperature = 3000.0 + 11000.0 * more.y * more.y;
      vec3 colour = glow(temperature, uSkyShift);
      sum += colour / blackbody(temperature).g * flux * exp(-dot(offset, offset) / spread);
    }
  }
  return 0.5 * sum * SIZE * SIZE / spread;
}

float gridLine(float value, float width) { // distance to the nearest whole number, softened
  return 1.0 - smoothstep(0.5 * width, 1.5 * width, abs(fract(value + 0.5) - 0.5));
}

vec3 background(vec3 d, float pixel) {
  vec3 colour = vec3(0);
  if (uStars) {
    // The galaxy crosses the picture at an angle, with its bright centre near the hole
    const vec3 POLE = normalize(vec3(0.42, 0.85, 0.32));
    const vec3 CENTRE = normalize(cross(POLE, vec3(-1.0, 0.1, 0.35)));
    vec3 q = vec3(dot(d, CENTRE), dot(d, POLE), dot(d, cross(POLE, CENTRE)));
    vec2 uv = vec2(0.5 + atan(q.z, q.x) / 6.2831853, 0.5 + asin(clamp(q.y, -1.0, 1.0)) / 3.14159265);
    vec3 milkyWay = textureLod(uMilkyWay, uv, log2(max(pixel * 4096.0 / 6.2831853, 1.0))).rgb;
    colour = 0.55 * milkyWay * glow(5500.0, uSkyShift) / blackbody(5500.0).g + stars(d, pixel);
  }
  if (uSkyGrid) {
    float around = atan(d.z, d.x), up = asin(clamp(d.y, -1.0, 1.0));
    const float PER = 12.0 / 3.14159265; // every 15 degrees
    float across = max(length(d.xz), 1e-3);
    float width = 0.6 * pixel * PER;
    float line = max(gridLine(around * PER, width / across), gridLine(up * PER, width));
    colour = mix(colour, vec3(0.35, 0.16, 0.5), line);
  }
  return colour;
}
`;

// --- Disk ----------------------------------------------------------------------------------
const disk = /* glsl */ `
uniform bool uDisk;
uniform highp sampler3D uClouds;
uniform float uHottest; // K
uniform float uDiskGain;
uniform vec2 uSwirl[${SWIRL_LEVELS}]; // age of the two generations of clouds, from -0.5 to 0.5 of their life
uniform float uInnermost; // orbit that is stable
uniform highp sampler2D uHeat; // from friction, see View
const float OUTER = ${float(DISK_OUTER)};

float halfThickness(float r) { return 0.02 + 0.075 * r; }

// The gas turns faster further in, which would wind any pattern up forever. Real turbulence
// keeps making new ones, so two generations take turns. Each fades in once it has been drawn out
// into streaks a little, and out again before the streaks get too thin.
vec2 clouds(vec3 x, float speed, float T, int level) {
  vec2 sum = vec2(0);
  float life = ${float(SWIRL_TIME)} / float(1 << level);
  for (int i = 0; i < 2; i++) {
    float age = uSwirl[level][i] + T / life;
    age -= floor(age + 0.5);
    vec3 q = turn(x, -speed * life * (age + 0.8));
    q.y = x.y;
    q += (0.37 + 3.1 * float(i) + 1.7 * float(level)) * vec3(1, 3, 7);
    float large = textureLod(uClouds, q * vec3(0.09, 0.14, 0.09), 0.0).r;
    vec2 small = textureLod(uClouds, q * vec3(0.31, 0.5, 0.31) + 0.37, 0.0).rg;
    vec2 wisps = textureLod(uClouds, q * vec3(0.8, 1.4, 0.8) + 0.71, 0.0).rg;
    sum += (1.0 - 2.0 * abs(age)) * vec2(0.45 * large + 0.33 * small.x + 0.22 * wisps.x, 0.6 * small.y + 0.4 * wisps.y);
  }
  return sum;
}

float friction(float r) {
  float s = sqrt((r - uInnermost) / (OUTER - uInnermost)) * ${float(HEAT_SAMPLES - 1)};
  int i = int(s);
  return mix(texelFetch(uHeat, ivec2(i, 0), 0).r, texelFetch(uHeat, ivec2(min(i + 1, ${HEAT_SAMPLES - 1}), 0), 0).r, s - float(i));
}

// Frequency that gas circling at some speed would measure
float frequencyInDisk(Ray ray, vec3 x, float speed) {
  float r = radius(x);
  vec3 n = direction(x, r);
  vec3 v = speed * aside(x);
  float along = 1.0 + dot(n, v);
  float rate = inversesqrt(max(1.0 - dot(v, v) - pull(r, n) * along * along, 0.004));
  if (uBend) return rate * (E - speed * L);
  ray.x = x;
  return frequencyAt(ray, 0.0, rate * v, rate);
}

// Distance from the axis, in terms of radius
float diskRadius(vec3 x) { return sqrt(max(dot(x.xz, x.xz) - uSpin * uSpin, 0.0)); }

// Adds the light of a piece of the ray to colour, and takes away what it hides from clear
void crossDisk(Ray from, Ray to, float dl, float start, inout vec3 colour, inout float clear) {
  float r0 = diskRadius(from.x), r1 = diskRadius(to.x);
  float nearest = min(r0, r1), farthest = max(r0, r1);
  float top = 3.0 * halfThickness(farthest);
  if (min(from.x.y, to.x.y) > top || max(from.x.y, to.x.y) < -top) return;
  if (nearest > OUTER || farthest < uInnermost) return;
  int count = clamp(int(ceil(distance(from.x, to.x) / (uFineness * (0.03 + 0.04 * nearest)))), 1, 10);
  float part = 1.0 / float(count);
  for (int i = 0; i < count; i++) {
    float z = (float(i) + start) * part;
    vec3 x = mix(from.x, to.x, z);
    float r = diskRadius(x);
    if (r < uInnermost || r > OUTER) continue;
    float h = x.y / halfThickness(r);
    float profile = exp(-0.5 * h * h) * smoothstep(uInnermost, 1.2 * uInnermost, r) * smoothstep(OUTER, 8.0, r);
    if (profile < 0.01) continue;
    float T = mix(from.T, to.T, z);
    float speed = diskSpeed(r);
    // Close in, where everything is faster, clouds must not live as long
    float level = clamp(log2(speed / 0.14), 0.0, ${float(SWIRL_LEVELS - 1)});
    float blend = smoothstep(0.3, 0.7, fract(level));
    vec2 n = vec2(0);
    if (blend < 1.0) n += (1.0 - blend) * clouds(x, speed, T, int(level));
    if (blend > 0.0) n += blend * clouds(x, speed, T, int(level) + 1);
    // Dense in the middle, broken up into clouds towards the edges
    float density = smoothstep(0.0, 0.9, 1.1 * profile + 2.2 * (n.x - 0.6)) * profile;
    if (density < 0.002) continue;
    float g = 1.0 / max(frequencyInDisk(from, x, speed), 0.05);
    // Heated by friction, and in the outer parts also by light from further in
    float far = 4.08 / max(r, 3.0);
    float temperature = uHottest * pow((friction(r) + 0.1 * far * far) / 1.1, 0.25) * (0.65 + 0.7 * n.y);
    // Length as the gas measures it, so that what it hides doesn't depend on who is looking
    float opacity = 1.0 - exp(-7.0 * density * dl * part / g);
    colour += clear * opacity * uDiskGain * max(glow(temperature, g), 0.0);
    clear *= 1.0 - opacity;
  }
}
`;

// --- Spheres -------------------------------------------------------------------------------
const spheres = /* glsl */ `
const int ORBITING = ${ORBITING}; // these come first, then the falling ones
uniform vec4 uBall[${BALLS}]; // look, radius, time since the first sample of its path, time between samples
uniform vec4 uCrossing[${MAX_FALLING}]; // where it goes through the horizon, and when
uniform vec4 uCrossingSpeed[${MAX_FALLING}]; // per T, and own time per T
uniform float uCrossingClock[${MAX_FALLING}]; // own time then
uniform uint uWanted; // which spheres to show, one bit each
uniform int uFalling;
uniform bool uDilation;
uniform float uLamp; // brightness of the light on the spheres from the direction of the hole
uniform float uPageTime; // T since the page was opened, up to whole hours
uniform highp sampler2D uPaths; // these three are explained in Props
uniform highp usampler3D uCells;
uniform highp usampler3D uPieces;
uniform mediump sampler2DArray uLooks;

ivec3 cellAt(vec3 x) {
  float r = length(x);
  return ivec3((x * max(log(r / ${float(NEAR)}) / ${Math.log(FAR / NEAR)}, 0.0) / r * 0.5 + 0.5) * ${CELLS - 0.001});
}

struct Ball { vec3 x; vec3 velocity; float rate; float tau; };

// Where a sphere is at a time. Returns false if it doesn't exist then.
bool ballAt(int i, float T, bool full, inout Ball ball) {
  float s = (uBall[i].z + T) / uBall[i].w;
  bool exists = s >= 0.0 && s < ${float(SAMPLES - 1)};
  if (exists) {
    int c = int(s), row = ${ROWS} * i;
    s -= float(c);
    vec4 p = mix(texelFetch(uPaths, ivec2(c, row), 0), texelFetch(uPaths, ivec2(c + 1, row), 0), s);
    ball.x = p.xyz;
    ball.tau = p.w;
    if (full) {
      vec4 v = mix(texelFetch(uPaths, ivec2(c, row + 1), 0), texelFetch(uPaths, ivec2(c + 1, row + 1), 0), s);
      ball.velocity = v.xyz;
      ball.rate = v.w;
    }
  }
  return exists;
}

// toCamera is the way the light went, for somebody riding on the sphere
struct Hit { int ball; float z; vec3 normal; float g; float tau; vec3 center; vec3 toCamera; };

float hand(vec2 p, float turns, float reach, float width, float blur) {
  float a = 6.2831853 * fract(turns);
  vec2 along = vec2(sin(a), cos(a));
  float t = clamp(dot(p, along), -0.12, reach);
  return 1.0 - smoothstep(width - blur, width + blur, length(p - t * along));
}

// A dial that is turned towards the camera. The red hand takes a minute, the other an hour.
vec3 dial(vec2 p, float tau, float blur) {
  float r = length(p);
  vec3 colour = vec3(0.93, 0.92, 0.88);
  float around = atan(p.x, p.y) / 6.2831853;
  float tick = (abs(fract(around * 12.0 + 0.5) - 0.5)) / 12.0 * 6.2831853 * r;
  float long_ = abs(fract(around * 4.0 + 0.5) - 0.5) < 0.1 ? 0.55 : 0.64;
  colour *= 1.0 - (1.0 - smoothstep(0.035 - blur, 0.035 + blur, tick)) * smoothstep(long_ - blur, long_ + blur, r);
  colour = mix(colour, vec3(0.02), hand(p, tau / 3600.0, 0.42, 0.055, blur));
  colour = mix(colour, vec3(0.85, 0.02, 0.01), hand(p, tau / 60.0, 0.7, 0.035, blur));
  float rim = smoothstep(0.82 - blur, 0.82 + blur, r);
  return mix(colour, vec3(0.05, 0.12, 0.35), rim);
}

vec3 paint(Hit hit, float T, float pixel) {
  vec4 ball = uBall[hit.ball];
  float start = hit.ball < ORBITING ? uPageTime : uBall[hit.ball].z;
  float tau = uDilation ? hit.tau : start + T;
  vec3 n = hit.normal;
  pixel /= ball.y;
  vec3 colour;
  if (ball.x < 0.5) {
    vec3 axis = normalize(uCamera - hit.center);
    vec3 right = normalize(cross(vec3(0, 1, 0), axis));
    vec2 p = vec2(dot(n, right) * sign(dot(n, axis)), dot(n, cross(axis, right)));
    colour = dial(p, tau, clamp(pixel, 0.01, 0.3));
  } else {
    vec2 uv = vec2(fract(atan(n.z, n.x) / 6.2831853 + tau / 40.0), acos(clamp(n.y, -1.0, 1.0)) / 3.14159265);
    colour = textureLod(uLooks, vec3(uv, ball.x - 1.0), log2(max(pixel * 512.0 / 6.2831853, 1.0))).rgb;
  }
  // Mostly the light of the disk, plus some from our side so that nothing is ever just black
  float fromHole = max(0.0, 0.3 + 0.7 * dot(n, -normalize(hit.center)));
  float fromUs = max(0.0, dot(n, hit.toCamera));
  return max(lit(colour, hit.g), 0.0) * (0.15 + 0.8 * uLamp * fromHole + 0.8 * fromUs);
}

// Things don't really fall in as one solid piece. So the frequency for the last bits can come out
// negative, but those are always almost black.
float shiftFrom(float frequency) { return frequency > 0.02 ? 1.0 / frequency : 1e-30; }

// Spheres go straight on inside, which is only right until all of them is in there. Later they'd
// come out again on the other side of the hole. The first number is the time since the middle went in.
bool isGone(float since, vec3 velocity, vec3 x) {
  return since > 0.0 && (since > ${float(GONE)} || dot(velocity, x) > 0.0);
}

// The first of the near spheres on a piece of the ray, if any is closer than hit.z
void findBall(Ray from, Ray to, uint near, inout Hit hit) {
  for (int i = 0; i < ORBITING + uFalling; i++) {
    if ((near >> i & 1u) == 0u) continue;
    float size = uBall[i].y;
    Ball a = Ball(vec3(0), vec3(0), 1.0, 0.0), b = a;
    if (!ballAt(i, to.T, false, b)) continue;
    if (!ballAt(i, from.T, false, a)) continue;
    vec3 p = from.x - a.x, q = to.x - b.x;
    // No measure shrinks distances, so this is a safe way to skip most
    vec3 along = q - p;
    float closest = clamp(-dot(p, along) / max(dot(along, along), 1e-12), 0.0, 1.0);
    vec3 miss = p + closest * along;
    if (dot(miss, miss) > size * size) continue;

    ballAt(i, mix(from.T, to.T, closest), true, a);
    vec3 v = a.velocity / a.rate;
    // Inside, its shape stays as it was at the horizon, like in findFallen
    bool inside = i >= ORBITING && mix(from.T, to.T, closest) > uCrossing[i - ORBITING].w;
    Rider o = rider(inside ? uCrossing[i - ORBITING].xyz : a.x, v, 1.0 / a.rate);
    p = measure(o, p);
    q = measure(o, q) - p;
    float A = dot(q, q), B = dot(p, q), C = dot(p, p) - size * size;
    float D = B * B - A * C;
    if (D < 0.0) continue;
    float z = C < 0.0 ? 0.0 : (-B - sqrt(D)) / A;
    if (z < 0.0 || z > hit.z) continue;
    ballAt(i, mix(from.T, to.T, z), true, a); // that is when the light left
    v = a.velocity / a.rate;
    Ray at = from;
    at.x = mix(from.x, to.x, z);
    if (i >= ORBITING && isGone(mix(from.T, to.T, z) - uCrossing[i - ORBITING].w, v, at.x)) continue;
    at.u = mix(from.u, to.u, z);
    at.du = mix(from.du, to.du, z);
    at.n = mix(from.n, to.n, z);
    at.dn = mix(from.dn, to.dn, z);
    at.psi = mix(from.psi, to.psi, z);
    float height = max((uBend ? 1.0 / at.u : radius(at.x)) - uHorizons.x, 1e-5);
    hit = Hit(i, z, normalize(p + z * q), shiftFrom(frequencyAt(at, height, v, 1.0 / a.rate)), a.tau, a.x, -normalize(q));
  }
}

// A ray that ends at the horizon still has all of the past ahead of it: the closer it gets, the
// further back it reaches, while it only moves around the hole together with the horizon. So it
// can meet whatever went through the horizon at this spot. This is what keeps things that fell
// in visible, in principle forever.
float findFallen(Ray ray, inout Hit hit) {
  float latest = -1e9;
  if (!uBend || !uDelay) return latest;
  float turning = uSpin / uHorizons.x, closing = 0.5 * (uHorizons.x - uHorizons.y) / uHorizons.x;
  float height = 1.0 / ray.u - uHorizons.x;
  for (int slot = 0; slot < uFalling; slot++) {
    float size = uBall[ORBITING + slot].y;
    vec4 where = uCrossing[slot], speed = uCrossingSpeed[slot];
    vec3 v = speed.xyz / speed.w;
    Rider o = rider(where.xyz, v, 1.0 / speed.w);
    // The spot goes around in a circle, so treating it as a straight line takes a few attempts
    float T = where.w, since, D;
    vec3 p, q;
    for (int i = 0; i < (uSpin > 0.0 ? 4 : 1); i++) {
      vec3 x = turn(ray.x, turning * (T - ray.T));
      p = measure(o, x - where.xyz - (T - where.w) * speed.xyz);
      q = measure(o, turning * aside(x) - speed.xyz);
      float A = dot(q, q), B = dot(p, q);
      D = B * B - A * (dot(p, p) - size * size);
      since = (-B + sqrt(max(D, 0.0))) / A;
      T += since;
    }
    if (D < 0.0 || T > ray.T + 0.05 || T < latest) continue;
    if (isGone(T - where.w, v, turn(ray.x, turning * (T - ray.T)))) continue;
    vec3 center = where.xyz + (T - where.w) * speed.xyz;
    latest = T;
    Ray spot = ray;
    spot.psi += turning * (T - ray.T);
    float up = max(height * exp(closing * (T - ray.T)), 1e-30);
    float g = shiftFrom(frequencyAt(spot, up, v, 1.0 / speed.w));
    float tau = uCrossingClock[slot] + (T - where.w) * speed.w;
    hit = Hit(ORBITING + slot, 0.0, normalize(p + since * q), g, tau, center, normalize(q));
  }
  return latest;
}
`;

// --- Star ----------------------------------------------------------------------------------
const star = /* glsl */ `
uniform vec4 uStar; // radius, time when it began to collapse, time between uRadii, time when it was past its horizon
uniform float uRadii[${COLLAPSE_SAMPLES}]; // while it collapses
uniform vec3 uMagnet; // direction of a magnetic pole, turning along
uniform float uStarGain;
uniform float uBlur; // angle by which it turns in one frame, if that is a lot
uniform bool uField;
uniform vec4 uShells; // how far out the magnetic field lines go
uniform float uBeams; // brightness

float starRadius(float T) {
  float s = (T - uStar.y) / uStar.z;
  if (s <= 0.0) return uStar.x;
  int i = int(min(s, ${float(COLLAPSE_SAMPLES - 2)}));
  return max(mix(uRadii[i], uRadii[i + 1], s - float(i)), 0.0);
}

// A direction as seen from the turning star
vec3 alongStar(vec3 n, float T) { return turn(n, -uTurned - uTurning * T); }

// The patches around the magnetic poles are hottest
float warmth(vec3 n) {
  vec3 q = n * 0.4 + 0.45;
  vec2 rough = textureLod(uClouds, q, 0.0).rg, fine = textureLod(uClouds, 2.7 * q + 0.3, 0.0).rg;
  float pole = smoothstep(0.86, 0.985, abs(dot(n, uMagnet)) + 0.06 * (rough.y + fine.x - 1.0));
  // Veins, where the noise is halfway
  float vein = 1.0 - smoothstep(0.0, 0.5, abs(fine.y - 0.5));
  return mix(0.74 + 0.04 * vein * vein + 0.07 * rough.x, 1.0, pole);
}

// The light of the surface. height is the distance from the horizon, and sink the speed of the surface.
vec3 surface(Ray ray, float T, float height, float sink) {
  float r = uHorizons.x + height;
  vec3 n = uBend ? turn(ray.n, ray.psi) : direction(ray.x, r);
  vec3 v = sink * n + uTurning * aside(place(r, n));
  float along = 1.0 + dot(n, v);
  float rate = inversesqrt(max(1.0 - dot(v, v) - pull(r, n) * along * along, 1e-3));
  float g = shiftFrom(frequencyAt(ray, height, rate * v, rate));
#ifdef CHECK
  return vec3(g, n.xy);
#endif
  // How steeply the light leaves. Like on the sun, the edge looks darker.
  float steep = uBend ? ray.du * r * r / area(r, n) / sqrt(max(1.0 - pull(r, n), 0.02)) * g : -dot(ray.dn, n);
  float shade = 0.3 + 0.7 * clamp(steep, 0.0, 1.0);
  float cooler = pow(shade, 0.25);

  vec3 sum = vec3(0);
  int count = uBlur > 0.05 ? 16 : 1;
  for (int i = 0; i < count; i++) {
    vec3 at = alongStar(n, T);
    if (count > 1) at = turn(at, uBlur * (float(i) + 0.5) / float(count));
    if (uHorizon) {
      sum += 2.5 * shade * max(lit(horizonPaint(at), g), 0.0);
      continue;
    }
    sum += uStarGain * max(glow(uHottest * cooler * warmth(at), g), 0.0);
  }
  sum /= float(count);

  // Whatever falls on it at half the speed of light leaves a mark. It flashes, and stays warm.
  for (int i = 0; i < uFalling; i++) {
    float age = T - uCrossing[i].w;
    if (age < 0.0 || uCrossing[i].w > uStar.y) continue;
    float size = uBall[ORBITING + i].y / r;
    vec3 spot = turn(normalize(uCrossing[i].xyz), uTurning * age);
    float off = acos(clamp(dot(n, spot), -1.0, 1.0));
    float wide = size * (1.0 + 1.5 * (1.0 - exp(-0.3 * age)));
    float wave = exp(-pow((off - 0.25 * age) / (0.5 * size + 0.05 * age), 2.0));
    float flash = 3.0 * exp(-0.25 * age) * exp(-pow(off / wide, 2.0)) + 0.04 * exp(-0.08 * age) * wave;
    float warm = 0.5 * exp(-age / 50000.0) * exp(-pow(off / (0.8 * wide), 2.0));
    sum += uStarGain * (flash * glow(1.6 * uHottest, g) + warm * glow(1.15 * uHottest, g));
  }
  return max(sum, 0.0);
}

// Lines of a magnet, drawn on a few shells that they lie on. They turn with the star.
void crossField(Ray from, Ray to, float pixel, inout vec3 colour, inout float clear) {
  float r0 = radius(from.x), r1 = radius(to.x);
  vec3 p = alongStar(direction(from.x, r0), from.T), q = alongStar(direction(to.x, r1), to.T);
  float a = dot(p, uMagnet), b = dot(q, uMagnet);
  float before = (1.0 - a * a) / r0, after = (1.0 - b * b) / r1;
  vec3 east = normalize(cross(uMagnet, vec3(0.3, 0.1, 1.0))), north = cross(uMagnet, east);
  for (int i = 0; i < 4; i++) {
    float shell = 1.0 / uShells[i];
    if ((before - shell) * (after - shell) >= 0.0) continue;
    float t = (shell - before) / (after - before);
    float r = mix(r0, r1, t);
    vec3 n = normalize(mix(p, q, t));
    vec3 outward = n - dot(n, uMagnet) * uMagnet;
    float across = length(outward) * r;
    // A line is round, so it must not get thinner where we look along the shell that it's on
    vec3 along = normalize(q * r1 - p * r0), slope = 2.0 * dot(n, uMagnet) * uMagnet + (1.0 - 3.0 * dot(n, uMagnet) * dot(n, uMagnet)) * n;
    float slant = dot(along, cross(uMagnet, normalize(outward))) / max(abs(dot(along, normalize(slope))), 0.02);
    const float PER = 12.0 / 6.2831853; // every 30 degrees
    float miss = abs(fract(atan(dot(n, north), dot(n, east)) * PER + 0.5) - 0.5) / PER * across / sqrt(1.0 + min(slant * slant, 100.0));
    float thickness = 0.03, width = thickness + 0.5 * pixel;
    float line = (1.0 - smoothstep(0.5 * width, 1.5 * width, miss)) * thickness / width;
    line = mix(line, 0.06, smoothstep(0.05, 0.4, uBlur)); // turning too fast to see single lines
    line *= 0.8 * smoothstep(FAR, 0.6 * FAR, r);
    colour += clear * line * vec3(0.75, 0.45, 1.6);
    clear *= 1.0 - 0.7 * line;
  }
}

// Two cones of light from the magnetic poles. What we'd see from the side is made up: in empty
// space, a beam is invisible until it hits you. But they bend like real ones, as their light needs
// time to get out while the star turns.
vec3 crossBeams(Ray from, Ray to, float dl, float start) {
  vec3 sum = vec3(0);
  float facing = 0.0;
  for (int i = 0; i < 3; i++) {
    float z = (float(i) + start) / 3.0;
    vec3 x = mix(from.x, to.x, z);
    float r = radius(x);
    if (r > FAR) continue;
    vec3 n = direction(x, r);
    float late = uDelay ? r - uStar.x + (uBend ? 2.0 * log((r - 1.0) / max(uStar.x - 1.0, 0.1)) : 0.0) : 0.0;
    vec3 at = alongStar(n, mix(from.T, to.T, z) - late);
    if (uBlur > 0.05) at = turn(at, uBlur * fract(start * 7.0 + 0.618 * float(i) + 3.3 * r));
    float off = acos(min(abs(dot(at, uMagnet)), 1.0)) / 0.11;
    if (off > 2.5) continue;
    float towards = max(dot(normalize(from.x - to.x), n), 0.0);
    float strength = exp(-off * off) * (1.0 + 60.0 * pow(towards, 60.0)) / (r * r) * smoothstep(FAR, 0.3 * FAR, r);
    sum += strength * vec3(0.55, 0.75, 1.3);
  }
  return uBeams * sum * dl / 3.0;
}
`;

// --- Trails --------------------------------------------------------------------------------
// The paths of the spheres, drawn as thin tubes that glow
const trails = /* glsl */ `
uniform vec4 uTrail[${TRAILS}]; // row in uPaths, brightness, side (1 ahead, -1 behind, 0 both), length

uniform float uAhead; // brightness of the parts that are still ahead

// Closest points of from + t * along and a + s * piece, the second only up to its ends
float missBy(vec3 from, vec3 along, vec3 a, vec3 piece, out float t, out float s) {
  vec3 d = from - a;
  float A = dot(along, along), B = dot(along, piece), C = dot(piece, piece);
  float D = dot(along, d), F = dot(piece, d);
  s = clamp((A * F - B * D) / max(A * C - B * B, 1e-6 * A * C), 0.0, 1.0);
  t = (B * s - D) / A;
  return length(d + t * along - s * piece);
}

void crossTrails(Ray from, Ray to, uint near, ivec3 cell, float pixel, inout vec3 colour, inout float clear) {
  float thickness = min(0.025, 3.0 * pixel); // or they'd be in the way up close
  float width = thickness + 0.5 * pixel;
  vec3 along = to.x - from.x;
  for (int i = 0; i < ${TRAILS}; i++) {
    if ((near >> i & 1u) == 0u || uTrail[i].y == 0.0) continue;
    int row = int(uTrail[i].x);
    float now = uBall[row / ${ROWS}].z;
    // The texture of pieces has 4 x 4 lines side by side
    uint pieces = texelFetch(uPieces, ivec3(cell.xy + ${CELLS} * ivec2(i & 3, i >> 2), cell.z), 0).r;
    int first = int(pieces >> 16), end = first + int(pieces & 65535u);
    vec4 b = texelFetch(uPaths, ivec2(first, row), 0);
    float t, s;
    if (end - first < 20) {
      // Most rays aren't even close to a straight line from the first to the last point. An
      // orbit is quite straight for that long, but something that was dropped can turn suddenly.
      vec3 all = texelFetch(uPaths, ivec2(end, row), 0).xyz - b.xyz;
      float bulge = length(all) * (i < 2 * ORBITING ? 0.15 : 0.5) + 1.5 * width;
      if (missBy(from.x, along, b.xyz, all, t, s) > bulge) continue;
    }
    float best = 1.5 * width, when = 0.0, at = 0.0;
    for (int k = first; k < end; k++) {
      vec4 a = b;
      b = texelFetch(uPaths, ivec2(k + 1, row), 0);
      float miss = missBy(from.x, along, a.xyz, b.xyz - a.xyz, t, s);
      if (t < 0.0 || t >= 1.0 || miss >= best) continue;
      best = miss;
      when = mix(a.w, b.w, s) - now;
      at = t;
    }
    if (best >= 1.5 * width) continue;
    float ahead = when - mix(from.T, to.T, at);
    if (ahead * uTrail[i].z < 0.0) continue;
    float line = 1.0 - smoothstep(0.5 * width, 1.5 * width, best);
    if (uTrail[i].z != 0.0) line *= 1.0 - smoothstep(0.8, 1.0, abs(ahead) / uTrail[i].w);
    line *= uTrail[i].y * (ahead > 0.0 ? uAhead : 1.0) * thickness / width;
    colour += clear * line * vec3(0.55, 0.8, 1.0);
    clear *= 1.0 - line;
  }
}
`;

// --- Main ----------------------------------------------------------------------------------
export const traceFragment = /* glsl */ `
precision highp float;
precision highp int;
layout(location = 0) out vec4 result;

uniform vec2 uSize; // of the picture, in pixels
uniform vec3 uCamera;
uniform mat3 uView; // right, up and backward
uniform float uZoom; // tangent of half the vertical field of view
uniform float uFineness; // 1 is normal, larger is faster
uniform bool uGrid;
uniform bool uHorizon;
uniform float uTurned; // angle of the horizon or the surface now
uniform float uTurning; // per T

${spacetime}
${colours}
${sky}
${disk}
${spheres}
${trails}

// Something recognizable: a globe with a square every 15 degrees, one half warm and one cold
vec3 horizonPaint(vec3 n) {
  vec2 angles = vec2(atan(n.z, n.x), asin(clamp(n.y, -1.0, 1.0))) * 12.0 / 3.14159265;
  float square = mod(floor(angles.x) + floor(angles.y), 2.0);
  vec3 colour = n.y > 0.0 ? vec3(0.55, 0.2, 0.06) : vec3(0.06, 0.22, 0.5);
  float equator = 1.0 - smoothstep(0.1, 0.2, abs(angles.y));
  return mix(colour * (square > 0.5 ? 0.9 : 0.35), vec3(0.8), equator);
}

// Rings around the center at every horizon radius, and 24 spokes
float planeGrid(vec3 x, float pixel) {
  float r = length(x.xz);
  if (r > OUTER + 0.05) return 0.0;
  float ring = abs(fract(r + 0.5) - 0.5);
  float spoke = abs(fract(atan(x.z, x.x) * 12.0 / 3.14159265 + 0.5) - 0.5) * 3.14159265 / 12.0 * r;
  float width = 0.02 + 0.5 * pixel;
  float cover = 0.02 / width; // thinner than a pixel: fade instead of flickering
  return max(1.0 - smoothstep(0.5 * width, 1.5 * width, ring), 1.0 - smoothstep(0.5 * width, 1.5 * width, spoke)) * cover;
}

#ifdef STAR
${star}
#endif

float dither(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }

void main() {
  vec2 p = (gl_FragCoord.xy * 2.0 - uSize) / uSize.y * uZoom;
  Ray ray = startRay(uCamera, normalize(uView * vec3(p, -1.0)));
  float pixelAngle = 2.0 * uZoom / uSize.y;
  float start = dither(gl_FragCoord.xy);

  vec3 colour = vec3(0);
  float clear = 1.0; // share of the light from further along that still gets through
  float travelled = 0.0;
  bool captured = false, escaped = false;
  Hit hit = Hit(-1, 1.0, vec3(0), 1.0, 0.0, vec3(0), vec3(0));

#ifdef STAR
  float height = -1.0; // above the horizon, if the ray ends at the surface
  float part = 1.0; // of the next step, if it does
#endif

  for (int i = 0; i < 700; i++) {
    float r = uBend ? 1.0 / ray.u : radius(ray.x);
    if (r < uHorizons.x + CLOSE) { captured = true; break; }
    float ds = stepSize(ray, r, 0.09 * uFineness);
    if (r > FAR) {
      if (!uBend && dot(ray.x, ray.dn) > 0.0) { escaped = true; break; }
      if (uBend && ray.u < -1.1 * ray.du * ds) { ray = flyAway(ray); escaped = true; break; }
    }
    float dl;
#ifdef STAR
    ds *= part;
#endif
    Ray next = stepRay(ray, ds, dl);
#ifdef STAR
    bool landed = part < 1.0;
    if (!landed && r < FAR) {
      float below = (uBend ? 1.0 / next.u : radius(next.x)) - starRadius(next.T);
      if (below <= 0.0) { // go back, and only as far as the surface
        float above = max(r - starRadius(ray.T), 0.0);
        part = min(above / (above - below), 0.9999);
        continue;
      }
    }
#endif

    if (r < FAR) {
      ivec3 cell = cellAt(0.5 * (ray.x + next.x));
      uvec2 near = texelFetch(uCells, cell, 0).rg;
      hit.ball = -1;
      hit.z = 1.0;
      near.x &= uWanted;
      if (near.x != 0u) findBall(ray, next, near.x, hit);
      Ray end = next;
      if (hit.ball >= 0) {
        end.x = mix(ray.x, next.x, hit.z);
        end.T = mix(ray.T, next.T, hit.z);
      }
#ifdef CHECK
      if (hit.ball >= 0) { result = vec4(hit.g, hit.tau, end.T, 100.0 + float(hit.ball)); return; }
#endif
      vec3 along = normalize(next.x - ray.x);
      float far = travelled + distance(ray.x, end.x);
      if (uGrid && ray.x.y * end.x.y < 0.0) {
        float z = ray.x.y / (ray.x.y - end.x.y);
        float line = planeGrid(mix(ray.x, end.x, z), pixelAngle * far / sqrt(max(abs(along.y), 0.05)));
        colour += clear * line * vec3(0.12, 0.5, 0.65);
        clear *= 1.0 - line;
      }
      if (near.y != 0u) crossTrails(ray, end, near.y, cell, pixelAngle * far, colour, clear);
      if (uDisk) crossDisk(ray, end, dl * hit.z, start, colour, clear);
#ifdef STAR
      if (uField) crossField(ray, end, pixelAngle * far, colour, clear);
      if (uBeams > 0.0) colour += clear * crossBeams(ray, end, dl * hit.z, start);
#endif
      if (hit.ball >= 0) {
        colour += clear * paint(hit, end.T, pixelAngle * far);
        clear = 0.0;
      }
      if (clear < 0.005) break;
    }
#ifdef STAR
    if (landed) {
      ray = next;
      height = max((uBend ? 1.0 / ray.u : radius(ray.x)) - uHorizons.x, 1e-4);
      break;
    }
#endif
    travelled += distance(ray.x, next.x);
    ray = next;
  }

  // These are needed for every pixel, or they can't be compared with the neighbours'
  vec3 d = normalize(uBend ? turn(ray.n, ray.psi) : ray.dn);
  float pixel = max(length(dFdx(d)), length(dFdy(d)));
  pixel = clamp(pixel, 0.05 * pixelAngle, 1.0);

#ifdef STAR
  // A star that collapsed stays at its horizon like everything that fell in, see findFallen
  if (captured && uBend && uDelay && ray.T > uStar.w && findFallen(ray, hit) < uStar.w) {
    float since = uStar.w - ray.T;
    height = max((1.0 / ray.u - uHorizons.x) * exp(0.5 * (uHorizons.x - uHorizons.y) / uHorizons.x * since), 1e-30);
    ray.psi += uSpin / uHorizons.x * since;
    ray.T = uStar.w;
  }
  if (height > 0.0 && clear > 0.005) {
    vec3 light = surface(ray, ray.T, height, (starRadius(ray.T + 0.05) - starRadius(ray.T - 0.05)) / 0.1);
#ifdef CHECK
    result = vec4(light, 200.0);
    return;
#endif
    colour += clear * light;
    clear = 0.0;
  }
#endif

#ifdef CHECK
  if (captured) {
    float T = findFallen(ray, hit);
    result = hit.ball >= 0 ? vec4(hit.g, hit.tau, T, 100.0 + float(hit.ball)) : vec4(normalize(ray.x), -1.0 + ray.T);
  } else result = vec4(d, 1.0);
  return;
#endif
  if (clear > 0.005) {
    if (captured) {
      hit.ball = -1;
      float T = findFallen(ray, hit);
      if (hit.ball >= 0) colour += clear * paint(hit, T, pixelAngle * travelled);
      else if (uHorizon) colour += clear * horizonPaint(turn(direction(ray.x, uHorizons.x), -uTurned - uSpin / uHorizons.x * ray.T));
    } else if (escaped) {
      colour += clear * max(background(d, pixel), 0.0);
    }
  }
  result = vec4(min(colour, 60000.0), 1.0);
}
`;

// --- Camera effects ------------------------------------------------------------------------
const picture = /* glsl */ `
precision highp float;
layout(location = 0) out vec4 result;
uniform sampler2D uInput;
uniform vec2 uTexel; // of the input
uniform vec2 uSize; // of the output
`;

export const shrinkFragment = /* glsl */ `${picture}
void main() {
  vec2 uv = gl_FragCoord.xy / uSize;
  vec3 sum = vec3(0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++)
    sum += texture(uInput, uv + vec2(x, y) * 1.5 * uTexel).rgb * float((2 - abs(x)) * (2 - abs(y)));
  result = vec4(sum / 16.0, 1.0);
}
`;

export const growFragment = /* glsl */ `${picture}
uniform float uShare;
void main() {
  vec2 uv = gl_FragCoord.xy / uSize;
  vec3 sum = vec3(0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++)
    sum += texture(uInput, uv + vec2(x, y) * uTexel).rgb * float((2 - abs(x)) * (2 - abs(y)));
  result = vec4(sum / 16.0, uShare);
}
`;

export const finishFragment = /* glsl */ `${picture}
uniform sampler2D uGlare;
uniform float uGlareShare;
void main() {
  vec2 uv = gl_FragCoord.xy / uSize;
  vec3 c = texture(uInput, uv).rgb;
  c = mix(c, texture(uGlare, uv).rgb, uGlareShare);
  c = 1.0 - 1.0 / ((1.0 + 0.5 * c) * (1.0 + 0.5 * c)); // like film: bright things slowly turn white
  c = mix(12.92 * c, 1.055 * pow(max(c, 1e-6), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
  c += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
  result = vec4(c, 1.0);
}
`;
