# Black hole

Look at a black hole or a neutron star, and drop things into it. See [PLAN.md](PLAN.md) for the physics and what's next.

- Run: `npm start`, then open <http://localhost:8000>. There is no build step and nothing to install.
- Test: `npm test`
- Check the shader against independent calculations, and measure its speed: `npm run check` (needs Chrome and a GPU). Add `accuracy` or `speed` for only one of the two.
- Take pictures of many situations: `node test/check/shoot.js [parts of names]`
- Deploy: push to `main`. The workflow publishes to <https://1danielcoelho.github.io/Blackhole/>.

MIT licensed, see [LICENSE](LICENSE).

`assets/milkyway.jpg` is made by `tools/make-sky.py` from [Deep Star Maps 2020](https://svs.gsfc.nasa.gov/4851/) by NASA/Goddard Space Flight Center Scientific Visualization Studio, with data from Gaia DR2: ESA/Gaia/DPAC.

`vendor/three.min.js` is three.js 0.188.0 ([its license](vendor/three.LICENSE.txt)), made from the npm package with
`bun build build/three.module.js --minify --outfile three.min.js`.
