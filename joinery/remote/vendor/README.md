# Vendored for the phone page

`../static/vendor/three-viewer.min.js` is [three.js](https://threejs.org) **0.187.0** (MIT) with its
`GLTFLoader` and `OrbitControls` add-ons: the same version the desktop app pins in
`app/package.json`, cut down to what `js/model.js` uses (`entry.mjs`, here) and minified into one
ES module. The phone page loads it from this server only, and only when a model is opened.
Nothing is fetched from a CDN, and the page's Content-Security-Policy allows no other
script source.

Rebuild after changing the app's three.js version or `entry.mjs`:

    (cd app && npm ci)
    sh joinery/remote/vendor/build.sh

The script uses the app's own bundler (rolldown) and nothing from the network. It prints
the file's SHA-256; `tests/test_remote_page.py` checks the file names the version the app
pins and holds no `eval`.

Not included: Draco, Meshopt and KTX2 decoders. A model compressed with them shows "This
model couldn't be read" and falls back to its picture.
