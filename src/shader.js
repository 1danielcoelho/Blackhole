// All GLSL lives here. The black hole is drawn by following one light ray per pixel backwards
// in time, from the camera through curved spacetime to whatever sent the light. With STAR
// defined, there is a star in the center instead.
//
// Units, coordinates and equations are those of physics.js. In uniforms, T counts from now.

import { COLLAPSE_SAMPLES } from './bodies.js';
import { CELLS, FAR, NEAR, SKY_CELLS } from './cells.js';
import { BALLS, ISLAND, MAX_FALLING, ORBITING, PHOBOS, ROWS, SAMPLES, TRAILS } from './props.js';
import { OCTAVES, PER_OCTAVE } from './spectrum.js';

export const SHELLS = 7; // of the magnetic field that are drawn
const GONE = 1.4; // T after the middle of a sphere went through the horizon

export const DISK_OUTER = 14;
export const SWIRL_TIME = 60; // how long a pattern in the gas lasts, where it isn't fast
export const SWIRL_LEVELS = 4; // each of these halves that
export const HEAT_SAMPLES = 256;
const float = (x) => (Number.isInteger(x) ? `${x}.0` : `${x}`);
const vec3 = (v) => `vec3(${v.map(float).join(', ')})`;

// Directions of things in the sky
const normalize = (v) => v.map((c) => c / Math.hypot(...v));
const SUN = normalize([-0.62, 0.42, 0.72]);
const GALAXY_POLE = normalize([0.42, 0.85, 0.32]);
const towards = [-0.55, 0.1, 0.75];
const off = towards.reduce((sum, c, i) => sum + c * GALAXY_POLE[i], 0);
const GALAXY_CENTRE = normalize(towards.map((c, i) => c - off * GALAXY_POLE[i])); // must be at a right angle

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
uniform highp sampler2D uStarList; // see sky.js
uniform highp sampler2D uStarCells;
uniform float uSkyShift; // how much bluer light gets on its way down to the camera
uniform bool uSkyGrid;
uniform bool uStars;

// A star like the sun, a few times further away than ours. It's what lights up everything that
// is not close to something hot.
const vec3 SUN = ${vec3(SUN)};

vec3 fromFace(int face, vec2 p) {
  float s = face < 3 ? 1.0 : -1.0;
  int axis = face % 3;
  return normalize(axis == 0 ? vec3(s, p) : axis == 1 ? vec3(p.y, s, p.x) : vec3(p, s));
}

// Stars are blurred to the size of a pixel, keeping their total light. Where lensing squeezes
// the sky they get dimmer, and where it magnifies they get brighter, as they really would.
vec3 stars(vec3 q, float pixel) {
  vec3 a = abs(q);
  int axis = a.x > a.y && a.x > a.z ? 0 : a.y > a.z ? 1 : 2;
  int face = q[axis] > 0.0 ? axis : axis + 3;
  vec2 p = (axis == 0 ? q.yz : axis == 1 ? q.zx : q.xy) / a[axis];
  const float SIZE = 0.00045;
  float spread = SIZE * SIZE + 0.4 * pixel * pixel;
  vec3 sum = vec3(0);
  ivec2 corner = ivec2(floor((p * 0.5 + 0.5) * ${float(SKY_CELLS)} - 0.5));
  for (int i = 0; i < 4; i++) {
    ivec2 cell = corner + ivec2(i & 1, i >> 1);
    if (any(lessThan(cell, ivec2(0))) || any(greaterThanEqual(cell, ivec2(${SKY_CELLS})))) continue;
    vec2 entry = texelFetch(uStarCells, ivec2(cell.x, cell.y + ${SKY_CELLS} * face), 0).rg;
    int first = int(entry.x), end = first + int(entry.y);
    for (int k = first; k < end; k++) {
      vec4 star = texelFetch(uStarList, ivec2(k & 1023, k >> 10), 0);
      vec3 offset = fromFace(face, star.xy) - q;
      float far = dot(offset, offset) / spread;
      if (far > 14.0) continue;
      sum += glow(star.w, uSkyShift) / blackbody(star.w).g * star.z * exp(-far);
    }
  }
  return 130.0 * sum * SIZE * SIZE / spread;
}

float gridLine(float value, float width) { // distance to the nearest whole number, softened
  return 1.0 - smoothstep(0.5 * width, 1.5 * width, abs(fract(value + 0.5) - 0.5));
}

vec3 background(vec3 d, float pixel) {
  vec3 colour = vec3(0);
  if (uStars) {
    // The galaxy crosses the picture at an angle, with its bright centre off to the side
    const vec3 POLE = ${vec3(GALAXY_POLE)};
    const vec3 CENTRE = ${vec3(GALAXY_CENTRE)};
    vec3 q = vec3(dot(d, CENTRE), dot(d, cross(POLE, CENTRE)), dot(d, POLE));
    vec2 uv = vec2(0.5 - atan(q.y, q.x) / 6.2831853, 0.5 + asin(clamp(q.z, -1.0, 1.0)) / 3.14159265);
    vec3 milkyWay = textureLod(uMilkyWay, uv, log2(max(pixel * float(textureSize(uMilkyWay, 0).x) / 6.2831853, 1.0))).rgb;
    colour = 0.45 * milkyWay * glow(5500.0, uSkyShift) / blackbody(5500.0).g + stars(q, pixel);
    vec3 offset = d - SUN;
    const float SIZE = 0.0025;
    float spread = SIZE * SIZE + 0.4 * pixel * pixel;
    colour += 3000.0 * glow(5800.0, uSkyShift) / blackbody(5800.0).g * exp(-dot(offset, offset) / spread) * SIZE * SIZE / spread;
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
    vec2 fine = textureLod(uClouds, q * vec3(2.3, 3.7, 2.3) + 0.13, 0.0).rg;
    sum += (1.0 - 2.0 * abs(age)) * vec2(0.42 * large + 0.3 * small.x + 0.18 * wisps.x + 0.1 * fine.x, 0.5 * small.y + 0.32 * wisps.y + 0.18 * fine.y);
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
uniform vec3 uLamp; // light from the center, at a distance of 1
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

// toCamera is the way the light went, for somebody riding on the sphere. For a sphere, normal is
// also the place on it. For the island, it is the place in units of its size.
struct Hit { int ball; float z; vec3 normal; float g; float tau; vec3 center; vec3 toCamera; };

#ifdef STAR
// Manhattan: a flat piece of land, turned to where the camera starts. Its picture has the shape in alpha.
const mat3 LAND = mat3(${[[1, 0, 0], [0, 0.66, -0.75], [0, 0.75, 0.66]].map((v) => vec3(normalize(v))).join(', ')}); // along, across and up
const float THICK = 0.09; // in the middle
const float LAND_LAYER = ${float(ISLAND - 2)};

// How far below the shore the ground reaches, at a place with its depth. Negative outside.
// Less and less detailed further down, so that it gets narrower there.
float ground(vec3 p) {
  float depth = clamp(-p.z / THICK, 0.0, 1.0);
  float a = textureLod(uLooks, vec3(0.5 + 0.5 * p.x, 0.5 - p.y, LAND_LAYER), 7.0 * sqrt(depth)).a;
  return abs(p.y) < 0.5 ? a - 0.5 - 0.45 * depth : -1.0;
}

// Where between two points of a ray it is hit, or -1. All in units of its size.
float landAt(vec3 p, vec3 q, float from, float to) {
  p = p * LAND;
  q = q * LAND;
  float top = -p.z / q.z, bottom = (-THICK - p.z) / q.z;
  from = max(from, min(top, bottom));
  to = min(to, max(top, bottom));
  if (from >= to) return -1.0;
  const int STEPS = 24;
  float part = (to - from) / float(STEPS);
  for (int i = 0; i <= STEPS; i++) {
    float z = from + part * float(i);
    if (ground(p + z * q) > 0.0) {
      float before = z - part;
      for (int k = 0; k < 5 && i > 0; k++) {
        float middle = 0.5 * (before + z);
        if (ground(p + middle * q) > 0.0) z = middle;
        else before = middle;
      }
      return z;
    }
  }
  return -1.0;
}

// Streets on top, and rock below. Changes n from a place to the direction that the ground faces.
vec3 land(inout vec3 n, float pixel) {
  vec3 p = n * LAND, colour;
  if (p.z > -0.0015) {
    n = LAND[2];
    float size = 0.5 * float(textureSize(uLooks, 0).x);
    colour = textureLod(uLooks, vec3(0.5 + 0.5 * p.x, 0.5 - p.y, LAND_LAYER), log2(max(pixel * size, 1.0))).rgb;
  } else {
    const vec2 e = vec2(0.008, 0.0);
    vec3 slope = vec3(ground(p + e.xyy) - ground(p - e.xyy), ground(p + e.yxy) - ground(p - e.yxy), ground(p + e.yyx) - ground(p - e.yyx));
    n = LAND * normalize(-slope - vec3(0, 0, 0.002));
    colour = 0.8 * textureLod(uLooks, vec3(p.xy + p.z * vec2(1.7, 2.3), ${float(PHOBOS - 2)}), 1.0).rgb;
  }
  return colour;
}
#endif

float hand(vec2 p, float turns, float reach, float width, float blur) {
  float a = 6.2831853 * fract(turns);
  vec2 along = vec2(sin(a), cos(a));
  float t = clamp(dot(p, along), -0.12, reach);
  return 1.0 - smoothstep(width - blur, width + blur, length(p - t * along));
}

// A dial that is turned towards the camera. The red hand takes a minute, the other an hour.
vec3 dial(vec2 p, float tau, float blur) {
  float r = length(p);
  vec3 colour = vec3(0.86);
  float around = atan(p.x, p.y) / 6.2831853;
  float tick = abs(fract(around * 60.0 + 0.5) - 0.5) / 60.0 * 6.2831853 * r;
  float hour = abs(fract(around * 12.0 + 0.5) - 0.5) / 12.0 * 6.2831853 * r;
  float ticks = (1.0 - smoothstep(0.008 - blur, 0.008 + blur, tick)) * smoothstep(0.75 - blur, 0.75 + blur, r) * min(0.008 / blur, 1.0);
  ticks = max(ticks, (1.0 - smoothstep(0.022 - blur, 0.022 + blur, hour)) * smoothstep(0.62 - blur, 0.62 + blur, r));
  colour = mix(colour, vec3(0.012), ticks * (1.0 - smoothstep(0.83 - blur, 0.83 + blur, r)));
  colour = mix(colour, vec3(0.012), hand(p, tau / 3600.0, 0.48, 0.04, blur));
  colour = mix(colour, vec3(0.75, 0.012, 0.006), max(hand(p, tau / 60.0, 0.76, 0.018, blur), 1.0 - smoothstep(0.055 - blur, 0.055 + blur, r)));
  float rim = smoothstep(0.88 - blur, 0.88 + blur, r);
  return mix(colour, vec3(0.035), rim);
}

vec3 paint(Hit hit, float T, float pixel) {
  vec4 ball = uBall[hit.ball];
  float start = hit.ball < ORBITING ? uPageTime : uBall[hit.ball].z;
  float tau = uDilation ? hit.tau : start + T;
  vec3 n = hit.normal;
  pixel /= ball.y;
  vec2 uv = vec2(-atan(n.z, n.x) / 6.2831853, acos(clamp(n.y, -1.0, 1.0)) / 3.14159265);
  vec3 colour;
  if (ball.x < 0.5) {
    vec3 axis = normalize(uCamera - hit.center);
    vec3 right = normalize(cross(vec3(0, 1, 0), axis));
    vec2 p = vec2(dot(n, right) * sign(dot(n, axis)), dot(n, cross(axis, right)));
    colour = dial(p, tau, clamp(pixel, 0.004, 0.3));
  } else if (ball.x < 1.5) {
    // For seeing what happens to shapes and colours
    vec2 at = vec2(12.0 * (uv.x - tau / 40.0), 6.0 * uv.y);
    vec2 sharp = clamp(pixel * vec2(12.0 / (6.2831853 * max(length(n.xz), 0.05)), 6.0 / 3.14159265), 0.01, 0.5);
    vec2 wave = clamp((abs(fract(at * 0.5) - 0.5) - 0.25) * 2.0 / sharp, -1.0, 1.0);
    colour = mix(vec3(0.035, 0.04, 0.05), vec3(0.85), 0.5 + 0.5 * wave.x * wave.y);
#ifdef STAR
  } else if (ball.x == ${float(ISLAND)}) {
    colour = land(n, pixel);
#endif
  } else {
    // Planets take hours to turn
    float size = float(textureSize(uLooks, 0).x);
    colour = textureLod(uLooks, vec3(uv, ball.x - 2.0), log2(max(pixel * size / 6.2831853, 1.0))).rgb;
  }
  // What is in the center is large, so its light reaches a bit around the edge
  float height = dot(hit.center, hit.center);
  float fromCenter = max(0.0, 0.15 - 0.85 * dot(n, hit.center) / sqrt(height)) / height;
  return max(lit(colour, hit.g), 0.0) * (0.012 + 1.5 * max(0.0, dot(n, SUN)) + fromCenter * uLamp);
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
#ifdef STAR
    bool isLand = uBall[i].x == ${float(ISLAND)};
    if (isLand) z = landAt(p / size, q / size, max(z, 0.0), min((-B + sqrt(D)) / A, hit.z));
#else
    const bool isLand = false;
#endif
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
    vec3 spot = p + z * q;
    hit = Hit(i, z, isLand ? spot / size : normalize(spot), shiftFrom(frequencyAt(at, height, v, 1.0 / a.rate)), a.tau, a.x, -normalize(q));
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
uniform highp sampler2D uRadii; // while it collapses
uniform vec3 uMagnet; // direction of a magnetic pole, turning along
uniform vec2 uStarLight; // temperature that has its colour, and brightness
uniform float uChurn; // seconds of ours, for what moves on the surface
uniform float uBlur; // angle by which it turns in one frame, if that is a lot
uniform bool uField;
uniform float uPlasma; // brightness of what the magnetic field holds
uniform float uShells[${SHELLS}]; // how far out it is drawn
uniform float uBeams; // brightness

// Radius at a time, and how fast that changes
vec2 starRadius(float T) {
  float s = (T - uStar.y) / uStar.z;
  if (s <= 0.0) return vec2(uStar.x, 0.0);
  int i = int(min(s, ${float(COLLAPSE_SAMPLES - 2)}));
  float a = texelFetch(uRadii, ivec2(i, 0), 0).r, b = texelFetch(uRadii, ivec2(i + 1, 0), 0).r;
  return vec2(max(mix(a, b, s - float(i)), 0.0), (b - a) / uStar.z);
}

// A direction as seen from the turning star
vec3 alongStar(vec3 n, float T) { return turn(n, -uTurned - uTurning * T); }

float gStart; // different for each pixel and frame, to smooth out the steps between samples

// 1 along thin lines, where the noise is halfway
float ridge(float noise, float sharp) { return exp(-abs(noise - 0.5) * sharp); }

// Brightness of the surface. Nobody knows what it looks like up close, but heat does follow the
// magnetic field: it can't get across the lines easily, so the poles are hottest.
float warmth(vec3 n) {
  float up = dot(n, uMagnet);
  vec3 flat_ = n - up * uMagnet;
  vec3 drift = 0.012 * uChurn * vec3(0.6, 1.0, -0.4);
  vec2 bend = textureLod(uClouds, 0.22 * n + drift * 0.5 + 0.3, 0.0).rg - 0.5;
  // Stretched along the field where it comes out of the surface
  float stretched = smoothstep(0.6, 0.95, abs(up));
  vec3 q = mix(n, 1.3 * flat_ / max(length(flat_), 0.12) + 0.35 * up * uMagnet, stretched) + 0.5 * vec3(bend, bend.x - bend.y);
  vec2 large = textureLod(uClouds, 0.31 * q + drift, 0.0).rg;
  vec2 middle = textureLod(uClouds, 0.83 * q + 0.07 * large.y - drift + 0.4, 0.0).rg;
  vec2 small = textureLod(uClouds, 2.3 * q + 0.06 * middle.y + 1.7 * drift + 0.7, 0.0).rg;
  vec2 fine = textureLod(uClouds, 6.1 * n + 0.1 * small.y - 2.0 * drift, 0.0).rg;
  float lines = 0.5 * ridge(large.x, 11.0) + 0.45 * ridge(middle.x, 9.0) * (0.4 + large.y) + 0.35 * ridge(small.x, 7.0) * (0.3 + middle.y);
  float heat = 0.05 + 0.5 * large.y * middle.y + 1.5 * lines * lines * lines + 0.2 * fine.x * small.y;
  float off = acos(min(abs(up), 1.0)) + 0.1 * (middle.y - 0.5) + 0.05 * (small.x - 0.5);
  return heat * (1.0 + 2.0 * exp(-7.0 * off * off)) + 3.5 * exp(-34.0 * off * off);
}

// The light of the surface. height is the distance from the horizon.
vec3 surface(Ray ray, float T, float height) {
  float r = uHorizons.x + height;
  vec3 n = uBend ? turn(ray.n, ray.psi) : direction(ray.x, r);
  vec3 v = starRadius(T).y * n + uTurning * aside(place(r, n));
  float along = 1.0 + dot(n, v);
  float rate = inversesqrt(max(1.0 - dot(v, v) - pull(r, n) * along * along, 1e-3));
  float g = shiftFrom(frequencyAt(ray, height, rate * v, rate));
#ifdef CHECK
  return vec3(g, n.xy);
#endif
  // How steeply the light leaves. Like on the sun, the edge looks darker.
  float steep = uBend ? ray.du * r * r / area(r, n) / sqrt(max(1.0 - pull(r, n), 0.02)) * g : -dot(ray.dn, n);
  float shade = 0.45 + 0.55 * clamp(steep, 0.0, 1.0);

  vec3 sum = vec3(0);
  int count = uBlur > 0.05 ? 16 : 1;
  for (int i = 0; i < count; i++) {
    vec3 at = alongStar(n, T);
    if (count > 1) at = turn(at, uBlur * (float(i) + gStart) / float(count));
    if (uHorizon) sum += 2.5 * shade * max(lit(horizonPaint(at), g), 0.0);
    else sum += uStarLight.y * shade * warmth(at) * max(glow(uStarLight.x, g), 0.0);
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
    float flash = min(0.9 / size, 3.0) * exp(-0.25 * age) * exp(-pow(off / wide, 2.0)) + 0.04 * exp(-0.08 * age) * wave;
    float warm = 0.5 * exp(-age / 50000.0) * exp(-pow(off / (0.8 * wide), 2.0));
    sum += uStarLight.y * (flash * glow(2.5 * uStarLight.x, g) + warm * glow(1.5 * uStarLight.x, g));
  }
  return max(sum, 0.0);
}

// Gas that the magnetic field holds, so that it traces its lines, on a few shells that they lie
// on. And some of the lines themselves. All of it turns with the star.
void crossField(Ray from, Ray to, float pixel, inout vec3 colour, inout float clear) {
  float r0 = radius(from.x), r1 = radius(to.x);
  vec3 p = alongStar(direction(from.x, r0), from.T), q = alongStar(direction(to.x, r1), to.T);
  float a = dot(p, uMagnet), b = dot(q, uMagnet);
  float before = (1.0 - a * a) / r0, after = (1.0 - b * b) / r1;
  vec3 east = normalize(cross(uMagnet, vec3(0.3, 0.1, 1.0))), north = cross(uMagnet, east);
  vec3 along = normalize(q * r1 - p * r0);
  float steady = smoothstep(0.05, 0.4, uBlur); // turning too fast to see any details
  for (int i = 0; i < ${SHELLS}; i++) {
    float shell = 1.0 / uShells[i];
    if ((before - shell) * (after - shell) >= 0.0) continue;
    float t = (shell - before) / (after - before);
    float r = mix(r0, r1, t);
    vec3 n = normalize(mix(p, q, t));
    float up = dot(n, uMagnet);
    vec3 outward = n - up * uMagnet;
    float across = length(outward);
    // The shell is thin, but we look through more of it where we look along it
    float facing = max(abs(dot(along, normalize(2.0 * up * uMagnet + (1.0 - 3.0 * up * up) * n))), 0.02);
    vec2 around = vec2(dot(n, east), dot(n, north)) / across;
    if (uPlasma > 0.0 && i < ${SHELLS - 1}) {
      float seed = 0.37 * float(i);
      vec2 broad = textureLod(uClouds, vec3(0.45 * around + 0.5, seed + 0.01 * uChurn), 0.0).rg;
      float strands = textureLod(uClouds, vec3(2.6 * around + 0.5, seed + 0.3 + 0.05 * up + 0.02 * uChurn), 0.0).r;
      float moving = textureLod(uClouds, vec3(0.9 * around + 0.5, seed + 0.25 * up + 0.07 * uChurn), 0.0).g;
      float dense = smoothstep(0.35, 0.9, broad.x) * 2.4 * pow(strands, 5.0) * (0.2 + 1.8 * moving * moving);
      dense = mix(dense, 0.12, steady);
      float glow_ = uPlasma * dense * min(1.0 / facing, 2.0) * pow(uStar.x / r, 1.6) * smoothstep(FAR, 0.5 * FAR, r);
      colour += clear * glow_ * mix(vec3(0.35, 0.6, 1.4), vec3(0.75, 0.65, 1.2), broad.y);
    }
    if (uField && (i & 1) == 1) {
      // A line is round, so it must not get thinner where we look along the shell
      float slant = dot(along, cross(uMagnet, outward / across)) / facing;
      const float PER = 12.0 / 6.2831853; // every 30 degrees
      float miss = abs(fract(atan(around.y, around.x) * PER + 0.5) - 0.5) / PER * across * r / sqrt(1.0 + min(slant * slant, 100.0));
      float thickness = 0.016, width = thickness + 0.5 * pixel;
      float line = (1.0 - smoothstep(0.5 * width, 1.5 * width, miss)) * thickness / width;
      line = 0.7 * mix(line, 0.06, steady) * smoothstep(FAR, 0.6 * FAR, r);
      colour += clear * line * vec3(0.6, 0.75, 1.0);
      clear *= 1.0 - 0.7 * line;
    }
  }
}

float erf_(float x) { float q = x * x; return sign(x) * sqrt(1.0 - exp(-q * (1.2732 + 0.14 * q))); }

// Average of exp(-|a + t b|^2) for t from 0 to 1
float passBy(vec2 a, vec2 b) {
  float size = max(length(b), 1e-3);
  float t = dot(a, b) / size;
  return exp(-max(dot(a, a) - t * t, 0.0)) * 0.88623 * (erf_(t + size) - erf_(t)) / size;
}

// A direction in angles from and around the axis, as seen from the star when the light left it
vec2 emitted(vec3 x, float T, out float r, out float when) {
  r = radius(x);
  float late = uDelay ? r - uStar.x + (uBend ? 2.0 * log((r - 1.0) / max(uStar.x - 1.0, 0.1)) : 0.0) : 0.0;
  when = T - late;
  vec3 at = alongStar(direction(x, r), when);
  return vec2(acos(clamp(at.y, -1.0, 1.0)), atan(at.x, at.z));
}

// Two beams of light from the magnetic poles. What we'd see from the side is made up: in empty
// space, a beam is invisible until it hits you. But they do bend if the star turns fast enough, as
// their light needs time to get out, like water from a garden hose.
vec3 crossBeams(vec3 from, float T0, vec3 to, float T1) {
  float r0, r1, when0, when1;
  vec2 p = emitted(from, T0, r0, when0), q = emitted(to, T1, r1, when1);
  float r = 0.5 * (r0 + r1);
  vec2 pole = vec2(acos(uMagnet.y), atan(uMagnet.x, uMagnet.z));
  vec2 piece = vec2(q.x - p.x, mod(q.y - p.y + 3.14159265, 6.2831853) - 3.14159265);
  vec3 sum = vec3(0);
  for (int side = 0; side < 2; side++) {
    vec2 off = vec2(p.x - pole.x, mod(p.y - pole.y + 3.14159265, 6.2831853) - 3.14159265);
    for (int part = 0; part < 2; part++) {
      float wide = part == 0 ? 0.014 : 0.06;
      if (min(abs(off.x), abs(off.x + piece.x)) > 3.5 * wide && off.x * (off.x + piece.x) > 0.0) continue;
      float smeared = sqrt(wide * wide + 0.318 * pow(uBlur * sin(pole.x), 2.0));
      vec2 scale = vec2(1.0 / wide, sin(pole.x) / smeared);
      sum += passBy(off * scale, piece * scale) * wide / smeared * (part == 0 ? vec3(3.6, 4.2, 5.4) : vec3(0.06, 0.09, 0.2));
    }
    pole = vec2(3.14159265 - pole.x, pole.y + 3.14159265);
  }
  // Close to the line of sight it is the beam itself that we see
  float towards = max(dot(normalize(from - to), normalize(from + to)), 0.0);
  return uBeams * sum * (1.0 + 25.0 * pow(towards, 150.0)) * distance(from, to) / (r * (r + 6.0)) * smoothstep(400.0, 100.0, r)
    * smoothstep(5.0, 2.0, uTurning * r) * smoothstep(1.5, 0.6, uTurning * abs(when1 - when0)); // wound up too tightly to draw
}

// A thin glow right above the surface: exp(-(r^2 - R^2) / spread) along a straight line
float haze(vec3 from, vec3 to) {
  float spread = 0.16 * uStar.x * uStar.x;
  vec3 along = to - from;
  float size = max(length(along), 1e-4), t = dot(from, along) / size, s = sqrt(spread);
  float low = dot(from, from) - t * t;
  return exp(min((uStar.x * uStar.x - low) / spread, 0.0)) * 0.88623 * s * (erf_((t + size) / s) - erf_(t / s));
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
  float thickness = min(0.014, 2.0 * pixel); // or they'd be in the way up close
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
    colour += clear * line * vec3(0.4, 0.55, 0.7);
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
uniform vec3 uShift_; // of each pixel in this frame, and of the samples of the gas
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
  vec2 p = ((gl_FragCoord.xy + uShift_.xy) * 2.0 - uSize) / uSize.y * uZoom;
  Ray ray = startRay(uCamera, normalize(uView * vec3(p, -1.0)));
  float pixelAngle = 2.0 * uZoom / uSize.y;
  float start = fract(dither(gl_FragCoord.xy) + uShift_.z);
#ifdef STAR
  gStart = start;
#endif

  vec3 colour = vec3(0);
  float clear = 1.0; // share of the light from further along that still gets through
  float travelled = 0.0;
  bool captured = false, escaped = false;
  Hit hit = Hit(-1, 1.0, vec3(0), 1.0, 0.0, vec3(0), vec3(0));

#ifdef STAR
  float height = -1.0; // above the horizon, if the ray ends at the surface
  float part = 1.0; // of the next step, if it does
#endif

  Ray final = ray; // if it escapes, where it goes
  int leaving = 0; // steps since it did
  for (int i = 0; i < 700; i++) {
    float r = uBend ? 1.0 / ray.u : radius(ray.x);
    Ray next = ray;
    float dl;
    if (leaving > 0) { // only for the beams, which go on for a long way
      if (leaving++ > 14) break;
      float further = min(0.3 * length(ray.x), 0.7 / uTurning);
      next.x += further * normalize(uBend ? turn(final.n, final.psi) : final.dn);
      if (uDelay) next.T -= further;
      r = 1e3;
    } else {
      if (r < uHorizons.x + CLOSE) { captured = true; break; }
      float ds = stepSize(ray, r, 0.09 * uFineness);
      if (r > FAR && (uBend ? ray.u < -1.1 * ray.du * ds : dot(ray.x, ray.dn) > 0.0)) {
        escaped = true;
        final = ray;
        if (uBend) final = flyAway(ray);
#ifdef STAR
        if (uBeams > 0.0) { leaving = 1; continue; }
#endif
        break;
      }
#ifdef STAR
      ds *= part;
#endif
      next = stepRay(ray, ds, dl);
    }
#ifdef STAR
    bool landed = part < 1.0;
    if (!landed && r < FAR) {
      float below = (uBend ? 1.0 / next.u : radius(next.x)) - starRadius(next.T).x;
      if (below <= 0.0) { // go back, and only as far as the surface
        float above = max(r - starRadius(ray.T).x, 0.0);
        part = min(above / (above - below), 0.9999);
        continue;
      }
    }
#endif

    vec3 visible = next.x; // the end of the part of the step that we can see
    float before = clear;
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
        visible = end.x;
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
      if (uField || uPlasma > 0.0) crossField(ray, end, pixelAngle * far, colour, clear);
      if (!uHorizon && ray.T < uStar.y) colour += clear * 0.05 * uStarLight.y * haze(ray.x, end.x) * glow(1.5 * uStarLight.x, sqrt(max(1.0 - 1.0 / uStar.x, 0.001)) / E);
#endif
      if (hit.ball >= 0) {
        colour += clear * paint(hit, end.T, pixelAngle * far);
        clear = 0.0;
      }
    }
#ifdef STAR
    if (uBeams > 0.0) colour += before * crossBeams(ray.x, ray.T, visible, next.T);
    if (landed && clear > 0.005) {
      ray = next;
      height = max((uBend ? 1.0 / ray.u : radius(ray.x)) - uHorizons.x, 1e-4);
      break;
    }
#endif
    if (clear < 0.005) break;
    travelled += distance(ray.x, next.x);
    ray = next;
  }
  if (escaped) ray = final;

  // These are needed for every pixel, or they can't be compared with the neighbours'
  vec3 d = normalize(uBend ? turn(ray.n, ray.psi) : ray.dn);
  float pixel = max(length(dFdx(d)), length(dFdy(d)));
  pixel = clamp(pixel, 0.05 * pixelAngle, 1.0);

  float fell = -1e9; // when the thing that we see at the horizon fell in
  if (captured) {
    hit.ball = -1;
    fell = findFallen(ray, hit);
  }

#ifdef STAR
  // A star that collapsed stays at its horizon like everything that fell in, see findFallen
  if (captured && uBend && uDelay && ray.T > uStar.w && fell < uStar.w) {
    float since = uStar.w - ray.T;
    height = max((1.0 / ray.u - uHorizons.x) * exp(0.5 * (uHorizons.x - uHorizons.y) / uHorizons.x * since), 1e-30);
    ray.psi += uSpin / uHorizons.x * since;
    ray.T = uStar.w;
  }
  if (height > 0.0 && clear > 0.005) {
    vec3 light = surface(ray, ray.T, height);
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
    result = hit.ball >= 0 ? vec4(hit.g, hit.tau, fell, 100.0 + float(hit.ball)) : vec4(normalize(ray.x), -1.0 + ray.T);
  } else result = vec4(d, 1.0);
  return;
#endif
  if (clear > 0.005) {
    if (captured) {
      if (hit.ball >= 0) colour += clear * paint(hit, fell, pixelAngle * travelled);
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

// Blends each frame with the ones before. Each looks at slightly different places within the
// pixels, so this smooths edges and grain. Whatever changed too much is limited to the colours
// around it, or moving things would leave trails.
export const blendFragment = /* glsl */ `${picture}
uniform sampler2D uBefore;
uniform float uKeep;
vec3 calm(vec3 c) { return c / (1.0 + max(c.r, max(c.g, c.b))); } // or single bright points would flicker
vec3 wild(vec3 c) { return c / max(1.0 - max(c.r, max(c.g, c.b)), 1e-4); }
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  vec3 sum = vec3(0), squares = vec3(0), now = calm(texelFetch(uInput, at, 0).rgb);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec3 c = calm(texelFetch(uInput, clamp(at + ivec2(x, y), ivec2(0), ivec2(uSize) - 1), 0).rgb);
    sum += c;
    squares += c * c;
  }
  vec3 mean = sum / 9.0, range = 1.5 * sqrt(max(squares / 9.0 - mean * mean, 0.0)) + 0.002;
  vec3 before = clamp(calm(texelFetch(uBefore, at, 0).rgb), mean - range, mean + range);
  result = vec4(wild(mix(now, before, uKeep)), 1.0);
}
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
  // Like film: bright things slowly turn white (the ACES curve, as fitted by Stephen Hill)
  c = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777) * (1.15 * c);
  c = (c * (c + 0.0245786) - 0.000090537) / (c * (0.983729 * c + 0.4329510) + 0.238081);
  c = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602) * c;
  c = clamp(c, 0.0, 1.0);
  c = mix(12.92 * c, 1.055 * pow(max(c, 1e-6), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
  c += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
  result = vec4(c, 1.0);
}
`;
