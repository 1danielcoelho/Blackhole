# Black hole

Look at a black hole or a neutron star, and drop things into it. See [PLAN.md](PLAN.md) for the physics and what's next.

- Run: `npm start`, then open <http://localhost:8000>. There is no build step and nothing to install.
- Test: `npm test`
- Check the shader against independent calculations, and measure its speed: `npm run check` (needs Chrome and a GPU). Add `accuracy` or `speed` for only one of the two.
- Take pictures of many situations: `node test/check/shoot.js [parts of names]`
- Deploy: push to `main`. The workflow publishes to <https://1danielcoelho.github.io/Blackhole/>.

MIT licensed, see [LICENSE](LICENSE).

## Sources

- Milky Way: [Deep Star Maps 2020](https://svs.gsfc.nasa.gov/4851/) by NASA/Goddard Space Flight Center Scientific Visualization Studio, with data from Gaia DR2: ESA/Gaia/DPAC. Made smaller by `tools/make-sky.py`.
- Stars: [d3-celestial](https://github.com/ofrohn/d3-celestial), copyright 2015 Olaf Frohn ([its license](assets/stars.LICENSE.txt)). Packed by the same script.
- Jupiter, Earth and Neptune: [Solar System Scope](https://www.solarsystemscope.com/textures/), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Changed by `tools/make-looks.py`: Earth has its clouds, and Neptune its real colour.
- Phobos: [NASA 3D Resources](https://github.com/nasa/NASA-3D-Resources).
- Manhattan: contains modified [Copernicus](https://www.copernicus.eu/) Sentinel data 2024, cut out along the [borough boundaries](https://data.cityofnewyork.us/resource/gthc-hcne.geojson) of New York City by `tools/make-island.py`.

`vendor/three.min.js` is three.js 0.188.0 ([its license](vendor/three.LICENSE.txt)), made from the npm package with
`bun build build/three.module.js --minify --outfile three.min.js`.
