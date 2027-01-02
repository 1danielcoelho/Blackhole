# Black hole: how it works and what's next

A static page on GitHub Pages: three.js, one canvas, a small panel. The camera always looks at the center: a black hole, or a neutron star.

## The core idea

Near a black hole the same object can appear many times, so moving vertices around (as Lightspeed does) can't work. Instead, a fragment shader follows one light ray per pixel backwards from the camera until it hits something, leaves, or reaches the horizon. Each frame looks at slightly different places within the pixels, and gets blended with the ones before. That smooths edges and the steps in the gas (`blendFragment`).

Everything uses units where the speed of light is 1, and so is the horizon's radius without spin. For the hole of 26,300 suns, that is 77,670 km and 0.26 seconds, and for the stars of 1.4 suns 4.13 km and 14 microseconds (`bodies.js`). Any other mass would look the same, only faster or slower, so there is no mass slider. The hole's mass was picked to make Jupiter a good size.

- **Spacetime:** a spinning (Kerr) black hole in Kerr-Schild coordinates, in which things fall through the horizon at a finite moment.
- **Bending:** the motion of light separates into the radius and a direction, which both follow simple equations (see `physics.js`). They have no trouble at the poles or at the horizon. How far space is dragged around, and the time, are added up along the way. The equations are exact, and only solved in finite steps.
- **Time:** each ray also carries the time at which it was at each place, so things appear where they were when their light left.
- **Orbits and falls:** calculated on the CPU with the same equations, and read by the shader from a texture. With spin, paths don't stay in a plane, and orbits never repeat, so only the part around now is known. If the spin changes, orbits go on from where they are, and falls start again from where they were released.
- **Cells:** a 3D texture tells each ray which spheres and lines are near (`cells.js`), so it can skip the rest.
- **Trails:** the lines of the paths are thin tubes in space, so they get distorted like everything else. They are bright up to where the sphere was when that light left, so the change is always exactly at the sphere.
- **Zooming:** light needs longer to get further out. If only the camera moved, zooming out would show older light, and everything would run backwards for a moment. So the time at the camera moves along (`lookBack`), and what we see always goes on at the same pace.
- **The horizon:** a ray that reaches it keeps going back in time forever, while it only turns together with the horizon. `findFallen` uses that to find what went through there. That is why fallen things never quite disappear: they only fade, without spin by a factor of e in frequency every half a second, and more slowly with it. Turn off redshift and beaming to see them, circling with the horizon if it spins.
- **Only what a camera would see:** that is the default. Clocks, orbits, field lines and grids are there to explain things, so they are off until someone wants them.
- **Light:** there is no light from nowhere. Things are lit by the disk or the star, and by a sun behind the camera's first position, so they have a dark side.
- **Sky:** 41,000 real stars are drawn as points (`sky.js`), so they stay sharp at any magnification. Fainter ones are in a picture of the Milky Way.
- **Colours:** shifts are applied to spectra, not to RGB. A red paint can turn black when redshifted, because the light we'd then see as red was sent out as green, which it doesn't reflect.

## Neutron stars

Outside of a star, spacetime is the same as around a black hole, so everything above still works. Rays, falls and orbits just end at the surface.

- **Real ones:** each star in the list exists and turns as fast as it really does. There is no slider for that, as nobody would be surprised by a speed they picked themselves. Instead, a pulsar is first shown in real time, and then time slows down until its turning can be followed. The slow ones start out slowed down, as all you'd see is what's in orbit, rushing around hundreds of times per second. Dropping something slows time down too, as falls take less than a millisecond.
- **Two shaders:** the one for stars is the same source with `#define STAR`. It takes seconds to compile, so that happens in the background after the page has started.
- **Collapse:** below 1.125 times the horizon's radius, no star can hold itself up. It then falls in freely, and its surface freezes at the horizon like everything else that falls in.
- **Fast forward:** an orbit takes milliseconds. If too much time passes per frame to follow things, they are hidden and wait, and only their orbits are shown. The turning of the star is blurred, as in a real camera.

## What is real and what isn't

- Exact, up to rounding: bending, delay, redshift, beaming, clock rates, paths of falling objects.
- The disk's heat and speed follow the standard thin disk around a spinning hole (Page and Thorne), with some extra heat in the outer parts. It ends at the innermost stable orbit. Its clouds are noise that moves with the gas.
- Its temperature is a choice. The slider ends at 1,000,000 K, which is what the same model gives for a hole of 26,300 suns that swallows gas as fast as the pressure of its own light allows (Eddington). Spin makes the inner part hotter: about 4 million K at the most. The camera adjusts to the disk up to 7,000 K (`MOST_ADAPTED` in `view.js`), and only partly to the extra heat from spin (`ADAPTING`). Beyond that, everything gets as overexposed as it would.
- Spin goes up to 99.8%, the most a hole can get by swallowing gas.
- Things that are dropped get less of a push if they'd miss the hole otherwise.
- Spheres go on straight and keep their shape for the last moment, after their middle has crossed the horizon, until all of them is in. That decides the exact outline of what stays frozen there. That light is always almost black, unless redshift and beaming are off.
- Planets and moons have their real sizes, and maps from spacecraft. They don't visibly turn, as that takes hours. The small asteroid borrows the map of Phobos. Around a star it's Manhattan that is in orbit, as few people know how big a moon is. It has its real size and shape, apart from the rock below. Clocks and balls are far too big. Nothing gets torn apart by tides.
- The sun that lights them is in the sky, but doesn't belong to any real system. Shadows are only those on the far side of each thing itself.
- The camera's own motion causes no effects: it hovers wherever you put it. A real one couldn't zoom out faster than light.
- With the bending of light off, rays are straight, and the hole has the size of its horizon.

For stars:

- Exact for a star that doesn't turn. Around one that does, spacetime isn't quite that of a spinning black hole, and the star would be a bit flattened. Both matter little below a few hundred turns per second. How much spin a star has for its size and turns is from a fit to models of real ones.
- The collapse is that of a ball without pressure, released from rest.
- Nobody knows what the surface looks like. The pattern, the spots, the gas that traces the magnetic field and the marks of things that land are made up. Real impacts would be far more violent.
- Their temperature is shown as a much lower one, as if through a very dark filter. They have up to millions of K.
- The field is that of a simple magnet, without the effects of gravity or spin.
- Beams would be invisible from the side. That they bend is real: their light needs time to get out while the star turns. The Crab Pulsar's look straight because it is 24 times slower than the fastest one.
- The mass and size are typical values, not measured ones of these stars.

## Checks

`test/reference.js` follows light and falling things with the general equations of motion, straight from the metric. It shares nothing with the equations used here. `npm test` compares the paths with it, and `npm run check` the shader: directions, times, redshift and clocks, without spin and with 70% and 99.8%. For stars, it compares where each ray lands and the redshift there. It also checks that what is frozen at the horizon looks the same after each of its turns.

## Next

**A wormhole** as another thing in the center, with a different sky on the other side.

**Starquakes.** The flares of a magnetar, with cracks in the surface.
