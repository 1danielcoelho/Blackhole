# Black hole: how it works and what's next

A static page on GitHub Pages: three.js, one canvas, a small panel. The camera always looks at the hole.

## The core idea

Near a black hole the same object can appear many times, so moving vertices around (as Lightspeed does) can't work. Instead, a fragment shader follows one light ray per pixel backwards from the camera until it hits something, leaves, or reaches the horizon. Nothing is random, so there is no noise to average out.

Everything uses units where the horizon's radius and the speed of light are 1. For a hole of about 100,000 suns, that is one light-second and one second. Any other mass would look the same, only faster or slower, so there is no mass slider.

- **Bending:** in Schwarzschild coordinates, light follows `x'' = -1.5 h² x / r⁵`, with `h` its angular momentum. This is exact.
- **Time:** each ray also carries the time at which it was at each place, so things appear where they were when their light left. Time is `T = t + ln(r - 1)` (Kerr-Schild), in which things fall through the horizon at a finite moment.
- **Orbits and falls:** `physics.js` calculates each path once, and the shader reads it from a texture. A path stays in one plane, so it is stored as distance and angle. An orbit is stored as one lap, which gets repeated, each time turned further: this close to the hole, that is 50 to 100 degrees per lap.
- **Trails:** the lines of the paths are thin tubes in space, so they get distorted like everything else. A ray only has to look for them where it crosses their plane. They are bright up to where the sphere was when that light left, so the change is always exactly at the sphere.
- **Zooming:** light needs longer to get further out. If only the camera moved, zooming out would show older light, and everything would run backwards for a moment. So the time at the camera moves along (`lookBack`), and what we see always goes on at the same pace.
- **The horizon:** a ray that reaches it keeps going back in time forever while staying in the same spot. `findFallen` uses that to find what went through there. That is why fallen things never quite disappear: they only fade, by a factor of e in frequency every 2 seconds. Turn off redshift and beaming to see them.
- **Colours:** shifts are applied to spectra, not to RGB. A red paint can turn black when redshifted, because the light we'd then see as red was sent out as green, which it doesn't reflect.

## What is real and what isn't

- Exact, up to rounding: bending, delay, redshift, beaming, clock rates, paths of falling objects.
- The disk's temperature and speed follow the standard thin disk model, with some extra heat in the outer parts. Its clouds are noise that moves with the gas. Its brightness is relative to its temperature, as if the camera were set for it. Disks of real holes this heavy are far hotter.
- Spheres are bigger than planets, and don't get torn apart by tides.
- They are lit partly from our side, or we'd rarely see them.
- The camera's own motion causes no effects: it hovers wherever you put it. A real one couldn't zoom out faster than light.
- With the bending of light off, rays are straight, and the hole has the size of its horizon.

## Next

1. **Spin.** The slider is already there, but disabled. In `shader.js`, everything that knows the shape of spacetime is in the `spacetime` block. Its formulas already have the Kerr-Schild form `flat + f l l`. To do:
   - replace `f` and `l`, and the way rays move (they no longer stay in a plane)
   - the horizon gets smaller, and `HORIZON` depends on the direction
   - `diskSpeed` and the inner edge of the disk depend on spin
   - `physics.js`: paths no longer stay in one plane, so `Props` has to store them in 3D, and `crossTrails` needs another way to find them
   - `findFallen`: the spot on the horizon now moves around with it
   - `follow` in `test/check/check.js` can check the case without spin, which must not change
2. **Anti-aliasing.** The thin ring around the shadow flickers a bit. Averaging a few frames with shifted pixels would fix it while nothing moves.
3. **Blog post.** "What's this?" in the panel links to the one about Lightspeed for now.
