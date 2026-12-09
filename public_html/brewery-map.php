<?php
// Initialize
$guest = true;
include_once $_SERVER["DOCUMENT_ROOT"] . '/classes/initialize.php';

// HTML Head
$htmlHead = new htmlHead('Brewery Map');
echo $htmlHead->html;
?>
<body>
    <style>
        @media only screen and (max-width: 991px) {
            /* Mobile */
            #map {
                height: 400px;
                margin-bottom: 2rem;
            }
        }
        @media only screen and (min-width: 992px) {
            /* Desktop */
            #map {
                height: 600px;
                width: 100%;
            }
        }
    </style>
    <?php echo $nav->navbar('Map'); ?>
    <div class="container-fluid">
        <?php
            // Required Classes
            $api = new API();
            $alert = new Alert();

            // Query Map
            $mapResponse = $api->request('GET', '/location/map', '');
            $mapResponse = json_decode($mapResponse);
            if($api->unavailable()){
                // Backend unreachable. Output (head + navbar) has already
                // started, so we can't serve a 503 page here — show an inline
                // notice instead of dereferencing a null response.
                $alert->msg = 'Sorry, we couldn\'t load the map right now because we\'re having trouble connecting. Please try again in a few minutes.';
                $alert->type = 'warning';
                echo $alert->display();
            }elseif(!isset($mapResponse->error) && isset($mapResponse->data)){
                // Build locations array
                $locations = [];
                foreach($mapResponse->data as $loc){
                    // Raw values, not h() output: cbMapPopup() writes these with
                    // textContent, which escapes for us — an escaped value would
                    // show through as a literal "&amp;" or "&#039;".
                    $locations[] = [
                        'lat' => (float)$loc->latitude,
                        'lng' => (float)$loc->longitude,
                        'id' => $loc->id,
                        // The location's own name only. A composed stand-in
                        // would print "{brewer} – {city}" above a brewer line
                        // that already says it; cbMapPopup() leads with the
                        // brewer when there's no name of its own.
                        'name' => trim($loc->name ?? ''),
                        'brewerName' => $loc->brewer->name,
                        'brewerID' => $loc->brewer->id
                    ];
                }
                // Encoded before the markup: a failed encode yields an empty map
                // rather than "var locations = ;" and a dead page. See brewer.php.
                $locationsJSON = json_encode($locations, JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT);
                if($locationsJSON === false){ $locationsJSON = '[]'; }
                echo '<div id="map"></div>' . "\n";
                echo '                ' . jsTag('/assets/js/map-popup.js') . "\n";
                ?>
            <script>
            function initMap() {
                // JSON_HEX_TAG is the load-bearing flag: these carry raw brewer
                // and location names, and inside an inline script the HTML
                // tokenizer is looking for "<", not for quotes. Default
                // json_encode escapes "/", so a closing script tag on its own
                // already fails to break out — but an HTML comment opener
                // followed by an opening script tag puts the tokenizer into the
                // script-data-double-escaped state, where the real terminator
                // stops ending the element and the rest of the page is swallowed.
                //
                // Never write either sequence literally in here. The tokenizer
                // does not know it is inside a JS comment, so a literal closing
                // script tag ends the element, leaves initMap() unterminated, and
                // blanks the map. This comment did exactly that on staging until
                // 8 Aug 2026. See classes/helpers/html.php.
                var locations = <?php echo $locationsJSON; ?>;
                var map = new google.maps.Map(document.getElementById('map'), {
                    zoom: 4,
                    mapId: <?php echo json_encode(GOOGLE_MAPS_MAP_ID, JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT); ?>,
                    // ctrl/cmd + scroll to zoom, two fingers to pan; relaxed to
                    // greedy in fullscreen by the API. Set explicitly because the
                    // 'auto' default only picks cooperative while the page is
                    // scrollable — and the map is nearly the whole page here, so
                    // a tall window leaves nothing to scroll and auto goes greedy.
                    gestureHandling: 'cooperative',
                    zoomControl: true,          // explicit: the API hides controls under 200x200
                    cameraControl: false,       // drops the N/S/E/W pan arrows
                    streetViewControl: false,   // no pegman
                    mapTypeControl: true,
                    fullscreenControl: true,
                    // Vector maps let users pitch and spin the map. Set in code, these
                    // beat the Map ID's cloud configuration; delete the three lines to
                    // hand control back to the console (tilt/rotate is enabled there).
                    tiltInteractionEnabled: false,
                    headingInteractionEnabled: false,
                    rotateControl: false
                });
                var bounds = new google.maps.LatLngBounds();
                var activeInfoWindow = null;
                var markers = locations.map(function(loc) {
                    var position = { lat: loc.lat, lng: loc.lng };
                    var marker = new google.maps.marker.AdvancedMarkerElement({
                        position: position,
                        title: loc.brewerName,
                        gmpClickable: true
                    });
                    var infoWindow = new google.maps.InfoWindow({ content: cbMapPopup(loc) });
                    marker.addEventListener('gmp-click', function() {
                        if (activeInfoWindow) activeInfoWindow.close();
                        infoWindow.open({ anchor: marker, map: map });
                        activeInfoWindow = infoWindow;
                    });
                    bounds.extend(position);
                    return marker;
                });
                // Viewport algorithm, not the default: the default clusters the
                // whole world, so zooming in splits every cluster on the planet
                // into pins and puts them all in the DOM. Over San Diego at zoom
                // 14 that was 2,905 of 3,079 markers and 2-second frames; this
                // keeps it to what's on screen (+60px), ~20-80 markers and
                // ~35ms frames at every zoom (measured in Safari, 8 Dec 2026).
                // maxZoom 15: past it, pins stop clustering and show singly.
                new markerClusterer.MarkerClusterer({
                    map: map,
                    markers: markers,
                    algorithm: new markerClusterer.SuperClusterViewportAlgorithm({ viewportPadding: 60, maxZoom: 15 })
                });
                map.fitBounds(bounds);
            }
            </script>
            <?php // Clustering is not in the Maps JS API; this is the library Google's own
                  // clustering sample imports, vendored locally so the page carries no
                  // third-party runtime dependency. Provenance, license and upgrade
                  // steps live in the file's header. Must load before initMap runs. ?>
            <?php echo jsTag('/assets/js/markerclusterer-2.6.2.js'); ?>
            <script src="https://maps.googleapis.com/maps/api/js?key=<?php echo GOOGLE_MAPS_KEY; ?>&libraries=marker&loading=async&callback=initMap" async defer></script>
            <?php
            }else{
                // Error Loading Map
                $alert->msg = $mapResponse->error_msg;
                echo $alert->display();
            }
            ?>
    </div>
    <?php echo $nav->footer(); ?>
</body>
</html>
