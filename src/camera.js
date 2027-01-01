// A camera that always looks at the black hole. Drag to go around it, wheel or pinch to zoom.

export const NEAREST = 2; // or a bit above the surface
export const FARTHEST = 80;
const STEEPEST = 1.55; // rad above or below the disk

export class Camera {
  constructor() {
    this.yaw = this.toYaw = 0.35;
    this.pitch = this.toPitch = 0.17;
    this.distance = this.toDistance = 28;
    this.nearest = NEAREST;
  }

  orbit(dx, dy) {
    this.toYaw -= dx;
    this.toPitch = Math.max(-STEEPEST, Math.min(STEEPEST, this.toPitch + dy));
  }

  zoom(factor) {
    this.toDistance = Math.max(this.nearest, Math.min(FARTHEST, this.toDistance * factor));
  }

  /** Glide towards where the user wants to be. */
  update(dt) {
    this.toDistance = Math.max(this.toDistance, this.nearest);
    const s = 1 - Math.exp(-12 * dt);
    this.yaw += s * (this.toYaw - this.yaw);
    this.pitch += s * (this.toPitch - this.pitch);
    this.distance *= (this.toDistance / this.distance) ** s;
  }

  /** Unit vectors to the right, up and backward, which is also away from the hole. */
  axes() {
    const [cy, sy, cp, sp] = [Math.cos(this.yaw), Math.sin(this.yaw), Math.cos(this.pitch), Math.sin(this.pitch)];
    return { right: [cy, 0, -sy], up: [-sy * sp, cp, -cy * sp], back: [sy * cp, sp, cy * cp] };
  }

  position() {
    return this.axes().back.map((v) => v * this.distance);
  }
}

/** Mouse, touch and wheel on the canvas. */
export function control(canvas, camera) {
  const pointers = new Map();
  const spread = () => {
    const [a, b] = [...pointers.values()];
    return Math.hypot(a[0] - b[0], a[1] - b[1]);
  };
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, [e.clientX, e.clientY]);
  });
  canvas.addEventListener('pointermove', (e) => {
    const last = pointers.get(e.pointerId);
    if (!last) return;
    const before = pointers.size === 2 ? spread() : 0;
    pointers.set(e.pointerId, [e.clientX, e.clientY]);
    if (pointers.size === 2) camera.zoom(before / Math.max(spread(), 1));
    else if (pointers.size === 1) camera.orbit(0.005 * (e.clientX - last[0]), 0.005 * (e.clientY - last[1]));
  });
  for (const type of ['pointerup', 'pointercancel']) {
    canvas.addEventListener(type, (e) => pointers.delete(e.pointerId));
  }
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const pixels = e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1);
    camera.zoom(Math.exp(0.001 * Math.max(-400, Math.min(400, pixels))));
  }, { passive: false });
}
