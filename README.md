# ROYAL ADS-B Testing

A standalone Linux aircraft tracker for a local RTL-SDR, with a browser-based 3D globe, offline radar and an optional second receiver. **0.1.0 preview**. Receive-only hobby display. Do not use for navigation or traffic separation.

## Linux Mint

```bash
git clone -b testing https://github.com/goddardYYZ/ROYAL_ADS-B.git ROYAL-ADS-B-testing
cd ROYAL-ADS-B-testing
bash install.sh --dependencies
~/.local/bin/royal-ads-b-testing --demo
```

The installer registers **ROYAL ADS-B Testing** in your applications menu and writes a launcher pointing at this checkout. Keep the folder in place. Omit `--dependencies` if Python 3.9+, Pillow and a decoder are already installed. For a zero-install simulation, run `python3 royal.py --demo`. No receiver required.

Demo opens with synthetic Pearson traffic on the offline radar. Click **Satellite** to try the globe. Click **Quit** at the top right to stop the server and its managed decoder. The browser tab can then be closed. External decoder services continue running. Closing the browser alone leaves reception active.

Launch **ROYAL ADS-B Testing** from the menu or run `~/.local/bin/royal-ads-b-testing`. The local page opens at [127.0.0.1:8766](http://127.0.0.1:8766). Live mode starts the satellite globe automatically unless you previously chose radar. If the globe fails to load, the app falls back to radar. **Radar** switches back. Use **Satellite** to return.

## Browser location without a GPS dongle

Live mode automatically requests a one-time browser location. Allow your browser’s permission prompt if shown. The app centres the map and starts fixed-site coverage recording when estimated accuracy is within 100 metres. Rougher estimates only centre the map. If unavailable, the current centre remains unchanged. Use **Use my location** to retry or change the selection. Check the coordinates and estimated accuracy. **Centre map only** changes the map and distance reference without changing coverage. **Set receiver only** keeps your selected airport. **Set receiver and centre map** does both.

Each click requests a fresh, one-time estimate. The browser may use online location services. A desktop estimate can be far from the antenna. Use manual coordinates if necessary. A confirmed receiver location is treated as a fixed site for this session and replaces GPSD tracking. Run the lookup again if you move. Coverage history retains fixed sites locally. Satellite providers can infer the area you view from tile requests.

If blocked, open the local 127.0.0.1 page, allow Location in site permissions and click **Try again**. Demo skips automatic location and aircraft lookups.

### Refine a location on satellite imagery

Choose **Pin my location** in the top bar or Coverage, or choose **Refine on satellite map** after **Use my location**. The satellite picker opens over the current receiver or map centre. The cyan dot marks the starting point. Pan and zoom to your antenna, then click or tap the ground to place a gold marker. Click again to move it.

**Use this spot** sets the fixed receiver position and map centre for this session, replacing GPSD tracking. Future coverage samples and aircraft distances use the new point. Existing records stay unchanged. **Cancel** or **Esc** discards the draft. The picker requires satellite access and WebGL. Manual coordinates remain available under Coverage.

### Saved radars and distance rings

Enter an optional name while placing your pin, or choose **Saved radars → Save location** to bookmark your current receiver. When coverage is paused the menu offers the map centre instead. Selecting a site sets the fixed receiver and the distance reference, replacing GPSD tracking. Names and coordinates stay in the local SQLite archive across restarts. Remove deletes only that bookmark. Demo bookmarks live in memory.

The gold radar icon marks your location on the satellite globe and offline radar. Airport centres retain their codes. **Rings** toggles satellite distance circles around the selected map centre at 10, 25, 50, 100, 150 and 200 km. These use the same horizontal distance model as the aircraft table. They do not indicate measured reception range.

### Coverage on Airspace

The **Coverage** button in the map toolbar toggles the receiver history layer on the satellite globe and offline radar. The layer starts enabled and remembers your preference. It refreshes about every five seconds. If you have no receiver position, pin one first. Demo mode starts with a simulated receiver at Pearson.

Each coloured area covers 15° of bearing and 10 km of range. Blue, teal, green and amber indicate 1–9, 10–99, 100–999 and 1,000 or more local position samples per cell. Unshaded areas have no recorded samples. Traffic patterns and listening time affect the colours, so gaps alone do not establish antenna blind spots. The MAX marker uses the furthest actual reception at that site. The panel gives the distance and true bearing.

Choose **Fit range** to frame the site, or select another recorded site in the layer menu to compare reception. Browsing history leaves your active receiver, airport distances and recording settings unchanged. **Active receiver** returns to the current site. **Reset** restores the normal camera. The main **Coverage** page also has **Show in Airspace**. Only eligible local samples contribute, excluding network aircraft and derived MLAT and TIS-B positions.

### YouTube player

Open **Music**, enter a YouTube video or live URL that permits embedding, choose **Load**, then press play in the visible player. The volume slider goes from 0 (mute) to 100. Mute remembers the previous nonzero level during the session. The slider setting is saved in this browser. **Stop & close** or **Quit** stops playback. No stream is bundled or requested at launch. Loading a video contacts YouTube and is subject to provider, browser, and embedding restrictions.

## Receiver

- The app checks active aircraft.json files in /run for readsb, dump1090-fa, dump1090-mutability and dump1090. Otherwise it tries to start an installed decoder. Close other programs using the same dongle first. Restart only stops a decoder started by this app.
- Specify `--device 0 --ppm 0` for a managed decoder, or `--feed /path/to/aircraft.json` for an existing local service. Use `--no-browser` to open the page yourself or `--port 8766` to choose another local port.
- For an optional second receiver, run `~/.local/bin/royal-ads-b-testing --network http://192.168.1.50/tar1090/data/aircraft.json` with your own trusted URL. For menu launches, put the URL alone in `~/.config/royal-ads-b-testing/network-url`. Remove that file to disable. The environment variable ROYAL_TEST_NETWORK_FEED overrides the file. Use HTTPS outside a trusted LAN.
- This expects readsb/dump1090 JSON with a current Unix-seconds **now** field and an **aircraft** array. Polling is every five seconds. **NET** marks network aircraft. Local ICAO matches take priority. Remote sightings never enter local history, coverage or records. Demo ignores secondary feeds.
- Live SQLite storage defaults to `~/.local/share/royal-ads-b-testing/adsb-history.sqlite3`. It starts empty and is separate from Royal-SDR. Demo uses memory only. To reuse an existing compatible Kitty testing history, close both apps and use SQLite backup into the new location before first use. Do not overwrite an archive with new sightings.

## Explore

- Select a plane or row to inspect telemetry, follow it or open its encounters. In Satellite, drag to pan, wheel to zoom and Ctrl-drag to orbit. Reset returns to the airport. The satellite globe uses reported altitude in feet converted to metres. Barometric heights can differ from terrain elevation. Unknown or ground altitudes are drawn at zero with visible icons. No flight prediction is applied.
- Offline radar uses a perspective grid, exaggerated heights and a schematic Toronto shoreline. Drag to orbit, wheel to zoom, or switch to north-up 2D. Aircraft outside the radius or without fresh coordinates remain in the list. Selected trails retain up to ten minutes in memory and break on long gaps or implausible jumps.
- **A** selects an airport by IATA, ICAO or geographic browser. **M** toggles table, **T** list, **L** labels, **V** legend, **P** trail, **H** history. Use arrows to select and Escape to dismiss. **Receiver → Sort by altitude** clears the distance reference. Fresh signals under ten seconds come first.
- **History** includes first sighting, encounters and UTC day logs. A five-minute gap starts a new encounter. **Collection** groups by type or inferred airline and supports rarity sorting. **Records** includes milestones and session statistics.
- **Coverage** accepts a confirmed browser estimate, manual coordinates or a local GPSD fix. The radar airport never supplies this location. Sites, exact range records and binned samples stay on disk. Pause to stop coverage collection. Refresh to see new samples.
- The live service automatically downloads a missing aircraft catalog in the background. **Receiver → Update offline catalog** refreshes it or retries a failed download. HexDB starts enabled for estimated routes, metadata and fallback photos. Disable it under **Receiver** for the session. Failures leave local tracking available. Photos load automatically when you select an aircraft on the map or table, or open an archived profile. This sends the selected ICAO address to Planespotters. **Receiver → Disable automatic photos** saves your preference in this browser. HexDB fallback follows the separate HexDB setting. Demo mode skips photo requests. Click the thumbnail to enlarge. B or F requests a photo. Aircraft and operator data may be incomplete.

## Data and privacy

The server listens on IPv4 loopback only. Keep it local. The online globe runs [CesiumJS](https://cesium.com/cesiumjs/) 1.130.0 from jsDelivr in the app page. [Esri World Imagery](https://www.arcgis.com/home/item.html?id=10df2279f9684e4a9f6a7f08febac2a9) and [Mapzen Terrain Tiles on AWS](https://github.com/tilezen/joerd/blob/master/docs/attribution.md) receive tile requests revealing the area viewed. Network availability, WebGL, provider access and usage terms apply. Missing terrain tiles fall back to flat elevations. Offline radar requires no tile downloads.

Airport search caches [OurAirports](https://ourairports.com/data/) public-domain data. Catalog downloads use [tar1090-db](https://github.com/wiedehopf/tar1090-db) including Mictronics (ODC-BY 1.0) and [OpenFlights](https://openflights.org/data) (ODbL 1.0). Photos use [Planespotters](https://www.planespotters.net/legal/termsofuse) and, by default, [HexDB](https://hexdb.io/terms). Photos send the selected ICAO address. Online enrichment sends aircraft identifiers and callsigns. Use eligible private hobby access or an appropriate plan with HEXDB_API_KEY in the environment. Never commit credentials.

Receiver modules adapted from [ROYAL-SDR kitty-testing](https://github.com/goddardYYZ/ROYAL-SDR/tree/e9faa2cc07577d4782d881d4515cc492de5b0dc3). This standalone app has its own release and storage paths.

## Checks

Run `python3 -m unittest -v` for local feed, history, coverage, network isolation and loopback API tests. Run `node --check` on each JavaScript file for syntax checks. Hardware reception, a real WebGL globe, device permissions, GPSD, external imagery and lookup services require integration testing on the target machine.
