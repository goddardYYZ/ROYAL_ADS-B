# Testing branch verification

## Automated and reproducible

- [x] Installer creates a separate desktop entry and launcher. Import refuses overwrite.
- [x] Stable source contents survive SQLite snapshot import. Existing history is backed up before version migration.
- [x] Decoder and test service terminate through Quit. Secondary feed stays separate.
- [x] Compressed replay, retention, profile selection, collections, dated fleets, livery and watchlist tests.
- [x] Local-only volume cells, active site matching, historical heatmap, stats and projections.
- [x] Synthetic runway alignment and weather archive. GLB container validation for all 41 codes.
- [x] Demo HTTP server serves all scripts together. Simulated DOM and canvas exercise navigation and data flow.

## Target-machine verification before release

- [ ] Linux Mint receiver session with an RTL-SDR, including a sustained high traffic run.
- [ ] Inspect WebGL meshes, banking, orientation, terrain, lighting, camera transitions and map depth on actual hardware.
- [ ] Check external runway, weather, photo, metadata, tile and catalog endpoints with live data.
- [ ] Compare movement estimates against observed YYZ traffic. Check antenna profiles over matched time ranges.
- [ ] Review storage overhead, frame rate and database growth on the target machine.
- [ ] User approval before any merge to main.

## Remaining scope

- [ ] Extend curated dimensions, registration countries and dated livery coverage. Build a verified operator fleet source and geographic country map.
- [ ] Expand route baseline analysis, diversion and signal-loss detection, multi-airport support and airport surface detail.
- [ ] Add richer environmental overlays for smoke, lightning, turbulence and animated wind.
- [ ] Refine models with authentic liveries, component animation, contrails and detailed aircraft-specific geometry.
- [ ] Validate collection and rarity calibration against authoritative contemporary datasets.
