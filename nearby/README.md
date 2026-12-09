# Nearby

Mobile-first PWA that finds Bluetooth devices around you (Web Bluetooth) and names/classifies them.
Static site: `index.html`, `app.js`, `classifier.js`, `styles.css`, `sw.js`, `manifest.webmanifest`, `icons/`.

- Serve locally: `python3 -m http.server 8765`, then open http://localhost:8765/ (use `?demo=1` for sample devices).
- Tests: `node --test tests/classifier.test.js` and `python3 tests/e2e.py` (needs Playwright + Chrome).
- Limits and the native plan: see `native-app-plan.md`.
