# domse.dev

Source of [domse.dev](https://domse.dev/), a static site without a framework or runtime build step.

- `/` landing page with the tour map, projects and videos (videos load only after a click)
- `/ebike/` tour finder for the Weserbergland: 63 loops with map, elevation profile, GPX, battery estimate, weather, comparison and ride log
- `/sport/` dumbbell routine with timer and progress tracking

Favourites, comparison, bike settings and ride log stay in the browser's local storage.

## Structure

| Path | Content |
|---|---|
| `assets/base.css`, `assets/theme.js`, `assets/fonts/` | colours, type, header and light/dark theme shared by `/` and `/ebike/` |
| `ebike/app.js`, `ebike/js/` | tour finder; `core.js` holds the calculations and has no DOM access |
| `ebike/catalog/routes.json` | tours, places and photo credits |
| `ebike/catalog/` (other files) | tracks with elevation and surface, photos |
| `scripts/build-landing.js` | writes the map, figures and featured tours from the catalogue into `index.html` |

Tours start and end at public places. Do not add tracks that begin at a private address.

## Preview

```bash
node scripts/serve.js
```

The preview server sends the same security headers as production.

## Checks

```bash
npm run test:all     # unit tests and validators
npm run gate:site    # real browser: every tour, all functions, phone to desktop, enlarged text
node scripts/site-gate.js https://domse.dev   # the same against a deployed site
```

After changing the catalogue or any CSS/JS file, run `node scripts/build-landing.js <release>`; it also renews the `?v=` cache keys.

## Data and licences

- Routes, surfaces and map: © OpenStreetMap contributors, [ODbL](https://www.openstreetmap.org/copyright). `ebike/catalog/` is derived from this data and available under the ODbL, except for the photos.
- Photos: Wikimedia Commons; author and licence of every photo are stored in `ebike/catalog/routes.json` and shown on the page.
- Weather: [Open-Meteo](https://open-meteo.com/).
- Fonts: Barlow, SIL Open Font License (`assets/fonts/OFL.txt`).
- Leaflet: BSD 2-Clause.

Pushing to `main` deploys the site.
