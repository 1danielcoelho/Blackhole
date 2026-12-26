// All GLSL lives here. The black hole is drawn by following one light ray per pixel backwards
// in time, from the camera through curved spacetime to whatever sent the light.
//
// Units and the time coordinate T are those of physics.js. In uniforms, T counts from now.

import { INNERMOST_ORBIT } from './physics.js';
import { MAX_FALLING, ORBITERS, SAMPLES } from './props.js';
import { OCTAVES, PER_OCTAVE } from './spectrum.js';

const BALLS = ORBITERS.length + MAX_FALLING;
export const DISK_OUTER = 14;
export const SWIRL_TIME = 60; // how long a pattern in the gas lasts
const HOTTEST = 4.08; // where the disk is hottest
const float = (x) => (Number.isInteger(x) ? `${x}.0` : `${x}`);

export const fullscreenVertex = /* glsl */ `
in vec3 position;
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

// --- Spacetime -----------------------------------------------------------------------------
// The only part that knows the shape of spacetime. For a spinning hole, replace what is in
// here: the rest works with positions, T, and the quantities these functions return. In
// Kerr-Schild form the metric is flat space plus f * l * l, also with spin; only f, l, the way
// rays move and the orbits change.
const spacetime = /* glsl */ `
uniform bool uBend;
uniform bool uDelay;

const float HORIZON = 1.003; // rays that get this close are treated as falling in

// A light ray, followed backwards: v is opposite to the way the light really went
struct Ray {
  vec3 x;
  vec3 v; // per unit of affine length, on which the camera sees frequency 1
  vec3 a;
  float E; // frequency far away
  float bending; // 1.5 * (angular momentum)^2, constant
  float T;
};

vec3 acceleration(Ray ray, vec3 x) {
  float r2 = dot(x, x);
  return -ray.bending * x / (r2 * r2 * sqrt(r2));
}

// Starts at a camera that hovers in place, looking in direction d
Ray startRay(vec3 x, vec3 d) {
  Ray ray;
  float r = length(x);
  vec3 up = x / r;
  ray.x = x;
  ray.E = sqrt(1.0 - 1.0 / r);
  ray.v = uBend ? d + up * dot(d, up) * (ray.E - 1.0) : d * ray.E;
  vec3 h = cross(x, ray.v);
  ray.bending = uBend ? 1.5 * dot(h, h) : 0.0;
  ray.a = acceleration(ray, x);
  ray.T = 0.0;
  return ray;
}

Ray stepRay(Ray ray, float dl) {
  Ray next = ray;
  next.x = ray.x + dl * (ray.v + 0.5 * dl * ray.a);
  next.a = acceleration(ray, next.x);
  next.v = ray.v + 0.5 * dl * (ray.a + next.a);
  if (!uDelay) return next;
  if (!uBend) {
    next.T = ray.T - dl * ray.E;
    return next;
  }
  // dt = E r / (r - 1) dl, exact for a distance that changes evenly during the step
  float h0 = max(length(ray.x) - 1.0, 1e-5), h1 = max(length(next.x) - 1.0, 1e-5);
  float rise = log(h1 / h0);
  float inverse = abs(h1 - h0) > 1e-3 * h0 ? rise / (h1 - h0) : 2.0 / (h0 + h1);
  next.T = ray.T - ray.E * dl * (1.0 + inverse) + rise;
  return next;
}

float stepLength(Ray ray, float size) {
  float r = length(ray.x);
  float dl = size * r * mix(0.35, 1.0, smoothstep(1.0, 4.0, r)) * (1.0 + 2.0 * smoothstep(18.0, 40.0, r));
  return min(dl, 0.5 * (r - 1.0) + 0.0005); // don't jump over the horizon
}

// The velocity a straight ray would need to really be light, for when bending is off
vec3 asLight(Ray ray, vec3 v) {
  if (uBend) return v;
  float r = length(ray.x);
  vec3 up = ray.x / r;
  float rising = dot(v, up);
  vec3 across = v - rising * up;
  float square = ray.E * ray.E - (1.0 - 1.0 / r) * dot(across, across);
  return across + up * sign(rising) * sqrt(max(square, 0.0));
}

// Frequency measured by gas circling at angular speed w, relative to the camera's
float frequencyInDisk(Ray ray, vec3 x, float w) {
  float r = length(x);
  float swept = w * length(x.xz);
  float rate = inversesqrt(max(1.0 - 1.0 / r - swept * swept, 0.02));
  return rate * (ray.E + w * cross(x, ray.v).y);
}

// Same for something with velocity u per unit of its own time, which uses up uT of T. height
// is the distance from the horizon, which may be far too small to get from x.
float frequencyAt(Ray ray, vec3 x, float height, vec3 u, float uT) {
  vec3 up = normalize(x);
  vec3 k = -asLight(ray, ray.v);
  float rising = dot(k, up);
  float kT = (ray.E * (1.0 + height) + rising) / height;
  float f = 1.0 / (1.0 + height);
  float falling = dot(u, up);
  return kT * (uT * (1.0 - f) - f * falling) - dot(k, u) - f * rising * (uT + falling);
}

// Offsets from a small moving object, at one moment of T, turned into what somebody riding on
// it would measure. That covers both the curvature of space and length contraction.
struct Rider { vec3 up; float stretch; vec3 push; };

Rider rider(vec3 center, vec3 u, float uT) {
  float f = uBend ? 1.0 / length(center) : 0.0;
  Rider o;
  o.up = normalize(center);
  o.stretch = sqrt(1.0 + f) - 1.0;
  vec3 p = u + uT * f / (1.0 + f) * o.up;
  p += o.stretch * dot(p, o.up) * o.up;
  o.push = p / sqrt(1.0 + sqrt(1.0 + dot(p, p)));
  return o;
}

vec3 measure(Rider o, vec3 d) {
  d += o.stretch * dot(d, o.up) * o.up;
  return d + dot(d, o.push) * o.push;
}

float diskSpeed(float r) { return sqrt(0.5 / (r * r * r)); }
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
uniform vec2 uSwirl; // age of the two generations of clouds, from -0.5 to 0.5 of SWIRL_TIME
uniform vec4 uSwirlSeed; // where in the noise each generation looks
const float OUTER = ${float(DISK_OUTER)};

float halfThickness(float r) { return 0.02 + 0.075 * r; }

// The gas turns faster further in, which would wind any pattern up forever. Real turbulence
// keeps making new ones, so two generations take turns. Each fades in once it has been drawn out
// into streaks a little, and out again before the streaks get too thin.
vec2 clouds(vec3 x, float r, float T) {
  vec2 sum = vec2(0);
  for (int i = 0; i < 2; i++) {
    float age = uSwirl[i] + T / ${float(SWIRL_TIME)};
    age -= floor(age + 0.5);
    float angle = -diskSpeed(r) * ${float(SWIRL_TIME)} * (age + 0.8);
    float c = cos(angle), s = sin(angle);
    // Circling takes z towards x
    vec3 q = vec3(c * x.x + s * x.z, x.y, c * x.z - s * x.x) + uSwirlSeed[i] * vec3(1, 3, 7);
    float large = texture(uClouds, q * vec3(0.09, 0.14, 0.09)).r;
    vec2 small = texture(uClouds, q * vec3(0.31, 0.5, 0.31) + 0.37).rg;
    vec2 wisps = texture(uClouds, q * vec3(0.8, 1.4, 0.8) + 0.71).rg;
    sum += (1.0 - 2.0 * abs(age)) * vec2(0.45 * large + 0.33 * small.x + 0.22 * wisps.x, 0.6 * small.y + 0.4 * wisps.y);
  }
  return sum;
}

// Adds the light of a piece of the ray to colour, and takes away what it hides from clear
void crossDisk(Ray from, Ray to, float dl, float start, inout vec3 colour, inout float clear) {
  float top = 3.0 * halfThickness(max(length(from.x.xz), length(to.x.xz)));
  if (min(from.x.y, to.x.y) > top || max(from.x.y, to.x.y) < -top) return;
  float nearest = min(length(from.x.xz), length(to.x.xz));
  if (nearest > OUTER || max(length(from.x.xz), length(to.x.xz)) < ${float(INNERMOST_ORBIT)}) return;
  int count = clamp(int(ceil(distance(from.x, to.x) / (uFineness * (0.05 + 0.035 * nearest)))), 1, 10);
  float part = 1.0 / float(count);
  for (int i = 0; i < count; i++) {
    float z = (float(i) + start) * part;
    vec3 x = mix(from.x, to.x, z);
    float r = length(x.xz);
    if (r < ${float(INNERMOST_ORBIT)} || r > OUTER) continue;
    float h = x.y / halfThickness(r);
    float profile = exp(-0.5 * h * h) * smoothstep(${float(INNERMOST_ORBIT)}, 3.6, r) * smoothstep(OUTER, 8.0, r);
    if (profile < 0.01) continue;
    vec2 n = clouds(x, r, mix(from.T, to.T, z));
    // Dense in the middle, broken up into clouds towards the edges
    float density = smoothstep(0.0, 0.9, 1.1 * profile + 2.2 * (n.x - 0.6)) * profile;
    if (density < 0.002) continue;
    float g = 1.0 / max(frequencyInDisk(from, x, diskSpeed(r)), 0.05);
    // Heated by friction (a standard thin disk), and in the outer parts by light from further in
    float friction = 27.0 / (r * r * r) * (1.0 - sqrt(${float(INNERMOST_ORBIT)} / r)) * 17.65;
    float shine = 0.10 * (${float(HOTTEST)} / r) * (${float(HOTTEST)} / r);
    float temperature = uHottest * pow((friction + shine) / 1.1, 0.25) * (0.65 + 0.7 * n.y);
    // Length as the gas measures it, so that what it hides doesn't depend on who is looking
    float opacity = 1.0 - exp(-7.0 * density * dl * part / g);
    colour += clear * opacity * uDiskGain * max(glow(temperature, g), 0.0);
    clear *= 1.0 - opacity;
  }
}
`;

// --- Spheres -------------------------------------------------------------------------------
const spheres = /* glsl */ `
const int ORBITING = ${ORBITERS.length}; // these come first, then the falling ones
uniform vec4 uBall[${BALLS}]; // look, radius, farthest distance, own time at the start of its path
uniform vec4 uStart[${BALLS}]; // direction where its path starts, time since then
uniform vec4 uAhead[${BALLS}]; // direction in which it goes on from there, duration of the path
uniform vec3 uPole[${BALLS}]; // at right angles to the two directions above, so to its whole path
uniform vec4 uLap[${BALLS}]; // angle and own time covered by its path, angle at the start, closest distance
uniform vec4 uCrossing[${MAX_FALLING}]; // where it goes through the horizon, and when
uniform vec4 uCrossingSpeed[${MAX_FALLING}]; // per T, and own time per T
uniform int uOrbiting;
uniform int uFalling;
uniform bool uDilation;
uniform float uPageTime; // T since the page was opened, up to whole hours
uniform highp sampler2D uPaths; // see Props
uniform mediump sampler2DArray uLooks;

struct Ball { vec3 x; vec3 velocity; float rate; float tau; };

vec3 onPath(int i, int row, float s) { // s from 0 to 1
  s *= ${float(SAMPLES - 1)};
  int c = min(int(s), ${SAMPLES - 2});
  row += 3 * i;
  return mix(texelFetch(uPaths, ivec2(c, row), 0).xyz, texelFetch(uPaths, ivec2(c + 1, row), 0).xyz, s - float(c));
}

// Orbits repeat their path, each time further around. Returns which lap it is in.
float splitLaps(int i, inout float s) {
  float laps = i < ORBITING ? floor(s) : 0.0;
  s -= laps;
  return laps;
}

// Where a sphere is at a time. Returns false if it doesn't exist then.
bool ballAt(int i, float T, bool full, inout Ball ball) {
  float s = (uStart[i].w + T) / uAhead[i].w;
  float laps = splitLaps(i, s);
  bool exists = s >= 0.0 && s <= 1.0;
  if (exists) {
    vec3 p = onPath(i, 0, s);
    float angle = uLap[i].z + laps * uLap[i].x + p.y;
    vec3 up = cos(angle) * uStart[i].xyz + sin(angle) * uAhead[i].xyz;
    ball.x = p.x * up;
    ball.tau = uBall[i].w + laps * uLap[i].y + p.z;
    if (full) {
      vec3 v = onPath(i, 1, s);
      ball.velocity = v.x * up + p.x * v.y * (cos(angle) * uAhead[i].xyz - sin(angle) * uStart[i].xyz);
      ball.rate = v.z;
    }
  }
  return exists;
}

struct Hit { int ball; float z; vec3 normal; float g; float tau; vec3 center; };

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

vec3 paint(Hit hit, float T, float pixel, vec3 toCamera) {
  vec4 ball = uBall[hit.ball];
  float start = hit.ball < ORBITING ? uPageTime : uStart[hit.ball].w;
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
  float fromUs = max(0.0, dot(n, toCamera));
  return max(lit(colour, hit.g), 0.0) * (0.15 + 0.8 * fromHole + 0.8 * fromUs);
}

// The first sphere on a piece of the ray, if any is closer than hit.z
void findBall(Ray from, Ray to, inout Hit hit) {
  float nearest = min(length(from.x), length(to.x)), farthest = max(length(from.x), length(to.x));
  for (int i = 0; i < ORBITING + uFalling; i++) {
    if (i < ORBITING && i >= uOrbiting) continue;
    vec4 info = uBall[i];
    if (nearest > info.z + info.y || farthest < uLap[i].w - info.y) continue;
    float over = dot(from.x, uPole[i]), under = dot(to.x, uPole[i]);
    if (min(over, under) > info.y || max(over, under) < -info.y) continue; // it never leaves its plane
    Ball a = Ball(vec3(0), vec3(0), 1.0, 0.0), b = a;
    if (!ballAt(i, to.T, false, b)) continue;
    if (!ballAt(i, from.T, false, a)) continue;
    vec3 p = from.x - a.x, q = to.x - b.x;
    // No measure shrinks distances, so this is a safe way to skip most
    vec3 along = q - p;
    float closest = clamp(-dot(p, along) / max(dot(along, along), 1e-12), 0.0, 1.0);
    vec3 miss = p + closest * along;
    if (dot(miss, miss) > info.y * info.y) continue;

    ballAt(i, mix(from.T, to.T, closest), true, a);
    vec3 u = a.velocity / a.rate;
    Rider o = rider(a.x, u, 1.0 / a.rate);
    p = measure(o, p);
    q = measure(o, q) - p;
    float A = dot(q, q), B = dot(p, q), C = dot(p, p) - info.y * info.y;
    float D = B * B - A * C;
    if (D < 0.0) continue;
    float z = C < 0.0 ? 0.0 : (-B - sqrt(D)) / A;
    if (z < 0.0 || z > hit.z) continue;
    Ray at = from;
    at.x = mix(from.x, to.x, z);
    at.v = mix(from.v, to.v, z);
    float height = max(length(at.x) - 1.0, 1e-5);
    hit = Hit(i, z, normalize(p + z * q), 1.0 / max(frequencyAt(at, at.x, height, u, 1.0 / a.rate), 1e-9), a.tau, a.x);
  }
}

// A ray that ends at the horizon still has all of the past ahead of it: the closer it gets, the
// further back it reaches. So it can meet whatever went through the horizon at this spot. Here
// only T changes, and the distance from the horizon follows from it. This is what keeps things
// that fell in visible, in principle forever.
float findFallen(Ray ray, inout Hit hit) {
  float latest = -1e9;
  if (!uBend || !uDelay) return latest;
  vec3 x = normalize(ray.x);
  float height = length(ray.x) - 1.0;
  for (int slot = 0; slot < uFalling; slot++) {
    float radius = uBall[ORBITING + slot].y;
    vec4 where = uCrossing[slot], speed = uCrossingSpeed[slot];
    vec3 u = speed.xyz / speed.w;
    Rider o = rider(where.xyz, u, 1.0 / speed.w);
    vec3 p = measure(o, x - where.xyz), q = measure(o, -speed.xyz);
    float A = dot(q, q), B = dot(p, q), C = dot(p, p) - radius * radius;
    float D = B * B - A * C;
    if (D < 0.0) continue;
    float since = (-B + sqrt(D)) / A;
    float T = where.w + since;
    if (T > ray.T + 0.05 || T < latest) continue;
    latest = T;
    float up = max(height * exp(0.5 * (T - ray.T)), 1e-30);
    float g = 1.0 / max(frequencyAt(ray, x, up, u, 1.0 / speed.w), 1e-30);
    hit = Hit(ORBITING + slot, 0.0, normalize(p + since * q), g, uLap[ORBITING + slot].y + since * speed.w, where.xyz);
  }
  return latest;
}
`;

// --- Trails --------------------------------------------------------------------------------
// The paths of the spheres, drawn as thin tubes that glow. A path lies in a plane, and a ray
// rarely crosses that more than twice, so this costs little.
const trails = /* glsl */ `
uniform float uTrail[${BALLS}]; // brightness

// How much of a pixel is covered by the piece of a path that is in the same direction as x
float tube(int i, vec3 x, vec3 along, float s, float width, out float when) {
  vec3 p = onPath(i, 2, s); // distance, its change per angle, T
  when = p.z;
  float r = length(x);
  vec3 up = x / r;
  vec3 onward = normalize(p.y * up + p.x * cross(uPole[i], up));
  vec3 across = cross(along, onward);
  float miss = (r - p.x) * abs(dot(up, across)) / max(length(across), 1e-4);
  return 1.0 - smoothstep(0.5 * width, 1.5 * width, abs(miss));
}

void crossTrails(Ray from, Ray to, float pixel, inout vec3 colour, inout float clear) {
  for (int i = 0; i < ORBITING + uFalling; i++) {
    if (uTrail[i] == 0.0) continue;
    float a = dot(from.x, uPole[i]), b = dot(to.x, uPole[i]);
    if (a * b >= 0.0) continue;
    float z = a / (a - b);
    vec3 x = mix(from.x, to.x, z);
    float r = length(x);
    if (r > uBall[i].z + 1.0 || r < uLap[i].w - 1.0) continue;
    float T = mix(from.T, to.T, z);
    vec3 along = normalize(to.x - from.x);
    float thickness = min(0.025, 3.0 * pixel); // or they'd be in the way up close
    float width = thickness + 0.5 * pixel;
    float around = atan(dot(x, uAhead[i].xyz), dot(x, uStart[i].xyz)) - uLap[i].z;
    float line = 0.0, when;
    if (i < ORBITING) {
      // Half a turn behind it and half a turn ahead
      float s = (uStart[i].w + T) / uAhead[i].w;
      float laps = splitLaps(i, s);
      float angle = laps * uLap[i].x + onPath(i, 0, s).y;
      float ahead = around - angle;
      ahead -= 6.2831853 * floor(ahead / 6.2831853 + 0.5);
      s = (angle + ahead) / uLap[i].x;
      splitLaps(i, s);
      line = tube(i, x, along, s, width, when);
      line *= (1.0 - smoothstep(2.0, 3.1, abs(ahead))) * (ahead > 0.0 ? 0.4 : 1.0);
    } else {
      // All of it. A path may go around more than once.
      around -= 6.2831853 * floor(around / 6.2831853);
      for (; around < uLap[i].x; around += 6.2831853) {
        float part = tube(i, x, along, around / uLap[i].x, width, when);
        line = max(line, part * (when > uStart[i].w + T ? 0.4 : 1.0));
      }
    }
    line *= uTrail[i] * thickness / width;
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

${spacetime}
${colours}
${sky}
${disk}
${spheres}
${trails}

// Rings around the hole at every light-second, and 24 spokes
float planeGrid(vec3 x, float pixel) {
  float r = length(x.xz);
  if (r > OUTER + 0.05) return 0.0;
  float ring = abs(fract(r + 0.5) - 0.5);
  float spoke = abs(fract(atan(x.z, x.x) * 12.0 / 3.14159265 + 0.5) - 0.5) * 3.14159265 / 12.0 * r;
  float width = 0.02 + 0.5 * pixel;
  float cover = 0.02 / width; // thinner than a pixel: fade instead of flickering
  return max(1.0 - smoothstep(0.5 * width, 1.5 * width, ring), 1.0 - smoothstep(0.5 * width, 1.5 * width, spoke)) * cover;
}

// Something recognizable: a globe with a square every 15 degrees, one half warm and one cold
vec3 horizonPaint(vec3 n) {
  vec2 angles = vec2(atan(n.z, n.x), asin(clamp(n.y, -1.0, 1.0))) * 12.0 / 3.14159265;
  float square = mod(floor(angles.x) + floor(angles.y), 2.0);
  vec3 colour = n.y > 0.0 ? vec3(0.55, 0.2, 0.06) : vec3(0.06, 0.22, 0.5);
  float equator = 1.0 - smoothstep(0.1, 0.2, abs(angles.y));
  return mix(colour * (square > 0.5 ? 0.9 : 0.35), vec3(0.8), equator);
}

float dither(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }

void main() {
  vec2 p = (gl_FragCoord.xy * 2.0 - uSize) / uSize.y * uZoom;
  Ray ray = startRay(uCamera, normalize(uView * vec3(p, -1.0)));
  float pixelAngle = 2.0 * uZoom / uSize.y;
  float start = dither(gl_FragCoord.xy);
  float escape = max(100.0, 1.5 * length(uCamera));

  vec3 colour = vec3(0);
  float clear = 1.0; // share of the light from further along that still gets through
  float travelled = 0.0;
  bool captured = false;
  Hit hit = Hit(-1, 1.0, vec3(0), 1.0, 0.0, vec3(0));

  for (int i = 0; i < 400; i++) {
    float r = length(ray.x);
    if (r < HORIZON) { captured = true; break; }
    if (r > escape && dot(ray.x, ray.v) > 0.0) break;
    float dl = stepLength(ray, 0.06 * uFineness);
    Ray next = stepRay(ray, dl);

    hit.ball = -1;
    hit.z = 1.0;
    findBall(ray, next, hit);
    Ray end = next;
    if (hit.ball >= 0) {
      end.x = mix(ray.x, next.x, hit.z);
      end.T = mix(ray.T, next.T, hit.z);
    }
#ifdef CHECK
    if (hit.ball >= 0) { result = vec4(hit.g, hit.tau, end.T, 100.0 + float(hit.ball)); return; }
#endif
    if (uGrid && ray.x.y * end.x.y < 0.0) {
      float z = ray.x.y / (ray.x.y - end.x.y);
      float slant = max(abs(normalize(ray.v).y), 0.05);
      float line = planeGrid(mix(ray.x, end.x, z), pixelAngle * (travelled + dl) / sqrt(slant));
      colour += clear * line * vec3(0.12, 0.5, 0.65);
      clear *= 1.0 - line;
    }
    crossTrails(ray, end, pixelAngle * (travelled + dl), colour, clear);
    if (uDisk) crossDisk(ray, end, dl * hit.z, start, colour, clear);
    travelled += dl * hit.z;
    if (hit.ball >= 0) {
      colour += clear * paint(hit, end.T, pixelAngle * travelled, -normalize(end.x - ray.x));
      clear = 0.0;
    }
    if (clear < 0.005) break;
    ray = next;
  }

  // These are needed for every pixel, or they can't be compared with the neighbours'
  vec3 d = normalize(ray.v);
  float pixel = max(length(dFdx(d)), length(dFdy(d)));
  pixel = clamp(pixel, 0.05 * pixelAngle, 1.0);

#ifdef CHECK
  if (captured) {
    float T = findFallen(ray, hit);
    result = hit.ball >= 0 ? vec4(hit.g, hit.tau, T, 100.0 + float(hit.ball)) : vec4(normalize(ray.x), -1.0);
  } else result = vec4(d, 1.0);
  return;
#endif
  if (clear > 0.005) {
    if (captured) {
      hit.ball = -1;
      float T = findFallen(ray, hit);
      if (hit.ball >= 0) colour += clear * paint(hit, T, pixelAngle * travelled, hit.normal);
      else if (uHorizon) colour += clear * horizonPaint(normalize(ray.x));
    } else if (dot(ray.x, ray.v) > 0.0 && length(ray.x) > 20.0) {
      colour += clear * max(background(d, pixel), 0.0);
    }
  }
  result = vec4(min(colour, 2000.0), 1.0);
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
  c = 1.0 - exp(-c); // like film: bright things turn white instead of being cut off
  c = mix(12.92 * c, 1.055 * pow(max(c, 1e-6), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
  c += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
  result = vec4(c, 1.0);
}
`;
