<?php
// Initialize
$guest = true;
include_once $_SERVER["DOCUMENT_ROOT"] . '/classes/initialize.php';

// HTML Head
$htmlHead = new htmlHead('Brewery Map');
$htmlHead->addStylesheet('/assets/css/brewery-map.css');
echo $htmlHead->html;
?>
<body class="mp-page">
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
                    // Raw values, not h() output: brewery-map.js and cbMapPopup()
                    // write these with textContent, which escapes for us — an
                    // escaped value would show through as a literal "&amp;".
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
                // rather than "window.cbMapLocations = ;" and a dead page.
                $locationsJSON = json_encode($locations, JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT);
                if($locationsJSON === false){ $locationsJSON = '[]'; }
                echo '<div id="map" class="mp-map" data-map-id="' . h(GOOGLE_MAPS_MAP_ID) . '"></div>' . "\n";
                ?>
            <script>
            // JSON_HEX_TAG is the load-bearing flag: these carry raw brewer and
            // location names, and inside an inline script the HTML tokenizer is
            // looking for "<", not for quotes. An HTML comment opener followed by
            // an opening script tag would otherwise put the tokenizer into the
            // script-data-double-escaped state and swallow the rest of the page.
            // Never write either sequence literally in here, comments included:
            // the tokenizer does not know it is inside a JS comment (this page
            // blanked on staging that way until 8 Aug 2026). See
            // classes/helpers/html.php.
            window.cbMapLocations = <?php echo $locationsJSON; ?>;
            </script>
            <?php // All three must load before initMap (in brewery-map.js) runs; the
                  // Maps API script is async and calls it. markerclusterer is
                  // vendored — provenance, license and upgrade steps are in its
                  // header. ?>
            <?php echo jsTag('/assets/js/map-popup.js'); ?>
            <?php echo jsTag('/assets/js/markerclusterer-2.6.2.js'); ?>
            <?php echo jsTag('/assets/js/brewery-map.js'); ?>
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
