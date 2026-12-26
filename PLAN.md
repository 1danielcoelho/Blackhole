# Black hole: how it works and what's next

A static page on GitHub Pages: three.js, one canvas, a small panel. The camera always looks at the hole.

## The core idea

Near a black hole the same object can appear many times, so moving vertices around (as Lightspeed does) can't work. Instead, a fragment shader follows one light ray per pixel backwards from the camera until it hits something, leaves, or reaches the horizon. Nothing is random, so there is no noise to average out.

Everything uses units where the speed of light is 1, and so is the horizon's radius without spin. For a hole of about 100,000 suns, that is one light-second and one second. Any other mass would look the same, only faster or slower, so there is no mass slider.

- **Spacetime:** a spinning (Kerr) black hole in Kerr-Schild coordinates, in which things fall through the horizon at a finite moment.
- **Bending:** the motion of light separates into the radius and a direction, which both follow simple equations (see `physics.js`). They have no trouble at the poles or at the horizon. How far space is dragged around, and the time, are added up along the way. The equations are exact, and only solved in finite steps.
- **Time:** each ray also carries the time at which it was at each place, so things appear where they were when their light left.
- **Orbits and falls:** calculated on the CPU with the same equations, and read by the shader from a texture. With spin, paths don't stay in a plane, and orbits never repeat, so only the part around now is known. If the spin changes, orbits go on from where they are, and falls start again from where they were released.
- **Cells:** a 3D texture tells each ray which spheres and lines are near (`cells.js`), so it can skip the rest.
- **Trails:** the lines of the paths are thin tubes in space, so they get distorted like everything else. They are bright up to where the sphere was when that light left, so the change is always exactly at the sphere.
- **Zooming:** light needs longer to get further out. If only the camera moved, zooming out would show older light, and everything would run backwards for a moment. So the time at the camera moves along (`lookBack`), and what we see always goes on at the same pace.
- **The horizon:** a ray that reaches it keeps going back in time forever, while it only turns together with the horizon. `findFallen` uses that to find what went through there. That is why fallen things never quite disappear: they only fade, without spin by a factor of e in frequency every 2 seconds, and more slowly with it. Turn off redshift and beaming to see them, circling with the horizon if it spins.
- **Colours:** shifts are applied to spectra, not to RGB. A red paint can turn black when redshifted, because the light we'd then see as red was sent out as green, which it doesn't reflect.

## What is real and what isn't

- Exact, up to rounding: bending, delay, redshift, beaming, clock rates, paths of falling objects.
- The disk's heat and speed follow the standard thin disk around a spinning hole (Page and Thorne), with some extra heat in the outer parts. It ends at the innermost stable orbit. Its clouds are noise that moves with the gas.
- Its temperature is a choice. The slider ends at 700,000 K, which is what the same model gives for a hole of 100,000 suns that swallows gas as fast as the pressure of its own light allows (Eddington). Spin makes the inner part hotter: about 3 million K at the most. The camera adjusts to the disk up to 7,000 K (`MOST_ADAPTED` in `view.js`), and only partly to the extra heat from spin (`ADAPTING`). Beyond that, everything gets as overexposed as it would.
- Spin goes up to 99.8%, the most a hole can get by swallowing gas.
- Things that are dropped get less of a push if they'd miss the hole otherwise.
- Spheres go on straight and keep their shape for the last second, after their middle has crossed the horizon, until all of them is in. That decides the exact outline of what stays frozen there. That light is always almost black, unless redshift and beaming are off.
- Spheres are bigger than planets, and don't get torn apart by tides.
- They are lit partly from our side, or we'd rarely see them. The light from the disk's side only gets stronger when the disk is too bright for the camera.
- The camera's own motion causes no effects: it hovers wherever you put it. A real one couldn't zoom out faster than light.
- With the bending of light off, rays are straight, and the hole has the size of its horizon.

## Checks

`test/reference.js` follows light and falling things with the general equations of motion, straight from the metric. It shares nothing with the equations used here. `npm test` compares the paths with it, and `npm run check` the shader: directions, times, redshift and clocks, without spin and with 70% and 99.8%. It also checks that what is frozen at the horizon looks the same after each of its turns.

## Next

1. **Anti-aliasing.** The thin ring around the shadow flickers a bit. Averaging a few frames with shifted pixels would fix it while nothing moves.
2. **Blog post.** "What's this?" in the panel links to the one about Lightspeed for now.
