/*
 * brewery-map.js — the /map page (brewery-map.php).
 *
 * Reads window.cbMapLocations ({lat, lng, id, name, brewerName, brewerID}),
 * written inline by the page, and is the Maps API's callback (initMap). Needs
 * map-popup.js (cbMapPopup) and markerclusterer-2.6.2.js loaded first.
 *
 * What it adds over a bare map, and why (research notes: 8 Dec 2026 session):
 *
 *   - Phones get the whole screen (brewery-map.css) and one-finger panning.
 *     iPhone Safari has no Fullscreen API, so the fullscreen control did nothing
 *     there and iPhone users were stuck in a 400px box panning with two fingers.
 *   - It opens on the contiguous US (~98% of pins), not fit-to-every-pin, which
 *     on a phone was a tiny globe with grey bands above and below.
 *   - A search field: brewer names are suggested from the page's own data (free,
 *     instant); submitting looks the text up as a place with the Geocoder. The
 *     Geocoder needs the Geocoding API enabled on GOOGLE_MAPS_KEY; when it is
 *     refused the field still finds brewers and says places are unavailable.
 *   - "Near me" asks for location only when tapped — never on load — and says
 *     what to do when the answer is no.
 *   - A tapped pin opens a card at the bottom (name, distance once we know where
 *     you are, Open in Maps, the Catalog.beer page) instead of an InfoWindow,
 *     which covered neighbouring pins and had a small close target. One card is
 *     reused; the page used to build 3,079 InfoWindows up front.
 *   - The view is kept in the URL hash (#lat,lng,zoom) so Back from a brewer
 *     page returns to where you were, and a view can be shared.
 *
 * Everything user-supplied is written with textContent.
 */
(function (global) {
    'use strict';

    var PHONE = '(max-width: 991px)';
    // Contiguous US. On a 390px phone this fits at about zoom 3.3.
    var US_BOUNDS = { north: 49.4, south: 24.4, west: -125.0, east: -66.9 };
    var NEAR_ZOOM = 11;
    var APPLE = /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent);
    var MILES = /^en-(US|GB|LR|MM)$/i.test(navigator.language || 'en-US');

    var map, card, cardBody, cardDist, cardOpen, cardPage, cardStep, barMsg;
    var hereMarker = null;
    var userPos = null;      // {lat, lng} once "Near me" succeeds
    var selected = null;     // the loc whose card is open
    var group = null;        // a searched brewer's locations, stepped with cardStep
    var markerFor = new Map();   // loc -> its AdvancedMarkerElement
    var lit = null;              // the marker currently drawn as selected

    // Lucide 0.4xx glyphs (ISC), inline so they need no request.
    var ICON_LOCATE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="2" x2="5" y1="12" y2="12"/><line x1="19" x2="22" y1="12" y2="12"/><line x1="12" x2="12" y1="2" y2="5"/><line x1="12" x2="12" y1="19" y2="22"/><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="3"/></svg>';
    var ICON_X = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';

    function el(tag, className, text) {
        var node = document.createElement(tag);
        if (className) { node.className = className; }
        if (text != null) { node.textContent = text; }
        return node;
    }

    // ------------------------------------------------------------ view / hash

    function readHash() {
        var m = /^#(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?),(\d+(?:\.\d+)?)$/.exec(location.hash);
        if (!m) { return null; }
        var lat = +m[1], lng = +m[2], zoom = +m[3];
        if (Math.abs(lat) > 85 || Math.abs(lng) > 180 || zoom < 0 || zoom > 22) { return null; }
        return { center: { lat: lat, lng: lng }, zoom: zoom };
    }

    function writeHash() {
        var c = map.getCenter();
        if (!c) { return; }
        var hash = '#' + c.lat().toFixed(4) + ',' + c.lng().toFixed(4) + ',' + (+map.getZoom().toFixed(2));
        if (hash !== location.hash) {
            // replaceState: panning must not fill the Back history
            history.replaceState(history.state, '', location.pathname + location.search + hash);
        }
    }

    // The zoom at which US_BOUNDS fits the map element, computed rather than
    // asked of fitBounds(), which comes back wildly zoomed out when it runs
    // before the vector map has laid out (seen in Safari while testing).
    function usView(node) {
        var w = node.clientWidth || 390, h = node.clientHeight || 600;
        function mercY(lat) { var s = Math.sin(lat * Math.PI / 180); return Math.log((1 + s) / (1 - s)) / 2; }
        var lngFrac = (US_BOUNDS.east - US_BOUNDS.west) / 360;
        var latFrac = (mercY(US_BOUNDS.north) - mercY(US_BOUNDS.south)) / (2 * Math.PI);
        var pad = 24;
        var zoom = Math.min(Math.log2((w - pad) / 256 / lngFrac), Math.log2((h - pad) / 256 / latFrac));
        return {
            center: { lat: (US_BOUNDS.north + US_BOUNDS.south) / 2 + 1, lng: (US_BOUNDS.west + US_BOUNDS.east) / 2 },
            zoom: Math.max(2, Math.floor(zoom * 4) / 4)
        };
    }

    // ------------------------------------------------------------ messages

    function say(text) {
        barMsg.textContent = text || '';
        barMsg.hidden = !text;
    }

    // ------------------------------------------------------------ card

    function distanceText(loc) {
        if (!userPos) { return ''; }
        var R = 6371, toRad = Math.PI / 180;
        var dLat = (loc.lat - userPos.lat) * toRad, dLng = (loc.lng - userPos.lng) * toRad;
        var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
                Math.cos(userPos.lat * toRad) * Math.cos(loc.lat * toRad) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
        var km = 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
        var d = MILES ? km / 1.609344 : km;
        var unit = MILES ? 'mi' : 'km';
        return (d < 10 ? d.toFixed(1) : Math.round(d).toLocaleString()) + ' ' + unit + ' away';
    }

    // Same URL shapes as locationMapsLinks() in classes/helpers/location.php.
    function mapsHref(loc) {
        var coords = loc.lat + ',' + loc.lng;
        var label = loc.name || loc.brewerName || '';
        if (APPLE) {
            return 'https://maps.apple.com/?ll=' + encodeURIComponent(coords) + (label ? '&q=' + encodeURIComponent(label) : '');
        }
        return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(coords);
    }

    // Zoom past the clusterer's maxZoom (15) so the pin stands alone.
    var PIN_ZOOM = 16;

    function showLoc(loc) {
        map.moveCamera({ center: { lat: loc.lat, lng: loc.lng }, zoom: Math.max(map.getZoom(), PIN_ZOOM) });
        openCard(loc);
        // The card covers the bottom of the map; lift the pin above it.
        map.panBy(0, Math.round(card.offsetHeight / 2));
    }

    // The selected pin is drawn in the site's amber, so with several pins on
    // screen it is clear which one the card is about. Colours are read from
    // the tokens rather than repeated here.
    function highlight(loc) {
        if (lit) { lit.content = null; lit.zIndex = null; lit = null; }
        var marker = loc && markerFor.get(loc);
        if (!marker) { return; }
        var root = getComputedStyle(document.documentElement);
        var pin = new google.maps.marker.PinElement({
            background: root.getPropertyValue('--cb-amber').trim(),
            borderColor: root.getPropertyValue('--cb-amber-deep').trim(),
            glyphColor: root.getPropertyValue('--cb-white').trim(),
            scale: 1.25
        });
        marker.content = pin.element;
        marker.zIndex = 999;
        lit = marker;
    }

    function openCard(loc) {
        selected = loc;
        highlight(loc);
        if (group && group.indexOf(loc) < 0) { group = null; }
        if (group) {
            var i = group.indexOf(loc);
            cardStep.textContent = (i + 1) + ' of ' + group.length + ' locations ›';
            cardStep.hidden = false;
        } else {
            cardStep.hidden = true;
        }
        cardBody.replaceChildren(global.cbMapPopup(loc));
        var dist = distanceText(loc);
        cardDist.textContent = dist;
        cardDist.hidden = !dist;
        cardOpen.href = mapsHref(loc);
        cardOpen.textContent = APPLE ? 'Open in Maps' : 'Open in Google Maps';
        // Always the brewer: a named taproom's own page is already the card's
        // lead-line link (cbMapPopup).
        var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        if (UUID.test(loc.brewerID || '')) {
            cardPage.href = '/brewer/' + loc.brewerID;
            cardPage.hidden = false;
        } else {
            cardPage.hidden = true;
        }
        card.hidden = false;
    }

    function closeCard() {
        selected = null;
        group = null;
        highlight(null);
        card.hidden = true;
    }

    function buildCard() {
        card = el('section', 'mp-card');
        card.setAttribute('aria-label', 'Selected brewery');
        card.hidden = true;

        var close = el('button', 'mp-card__close');
        close.type = 'button';
        close.setAttribute('aria-label', 'Close');
        close.innerHTML = ICON_X;
        close.addEventListener('click', closeCard);

        cardBody = el('div');
        cardDist = el('div', 'mp-card__dist');
        // A searched brewer with several locations: step through them, since
        // fitting them all leaves each one inside a cluster bubble.
        cardStep = el('button', 'mp-card__step');
        cardStep.type = 'button';
        cardStep.hidden = true;
        cardStep.addEventListener('click', function () {
            if (!group) { return; }
            showLoc(group[(group.indexOf(selected) + 1) % group.length]);
        });

        var actions = el('div', 'mp-card__actions');
        cardOpen = el('a', 'cb-btn cb-btn--ghost');
        cardOpen.rel = 'noopener';
        cardOpen.target = '_blank';
        cardPage = el('a', 'cb-btn cb-btn--primary', 'View brewery');
        actions.append(cardOpen, cardPage);

        card.append(close, cardBody, cardDist, cardStep, actions);
        // Google places a BOTTOM_CENTER control from the width it measures
        // when the control is added. The card starts hidden, so on its own it
        // measured 0 wide and sat with its left edge at the middle of the map,
        // half off the screen on a phone. The wrapper is never hidden and
        // always has the card's width; only the card inside comes and goes.
        var wrap = el('div', 'mp-cardwrap');
        wrap.append(card);
        return wrap;
    }

    // ------------------------------------------------------------ near me

    function showHere(pos) {
        if (!hereMarker) {
            var dot = el('div', 'mp-here');
            dot.setAttribute('aria-hidden', 'true');
            hereMarker = new google.maps.marker.AdvancedMarkerElement({ content: dot, title: 'You are here', zIndex: 1000 });
        }
        hereMarker.position = pos;
        hereMarker.map = map;
    }

    function nearMe(button) {
        say('');
        button.setAttribute('aria-busy', 'true');
        navigator.geolocation.getCurrentPosition(function (p) {
            button.removeAttribute('aria-busy');
            userPos = { lat: p.coords.latitude, lng: p.coords.longitude };
            showHere(userPos);
            map.moveCamera({ center: userPos, zoom: Math.max(map.getZoom(), NEAR_ZOOM) });
            if (selected) { openCard(selected); }   // refresh its distance
        }, function (err) {
            button.removeAttribute('aria-busy');
            if (err.code === err.PERMISSION_DENIED) {
                say(APPLE
                    ? 'Location is off for this site. Search for a city or ZIP instead, or allow it in Settings › Privacy › Location Services (or in Safari’s website settings).'
                    : 'Location is off for this site. Search for a city or ZIP instead, or allow location in your browser’s site settings.');
            } else {
                say('We couldn’t find your location just now. Search for a city or ZIP instead.');
            }
        }, { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 });
    }

    // ------------------------------------------------------------ search

    function buildBar(locations) {
        // One entry per brewer, with every location it has on the map.
        var brewers = [], byID = {};
        locations.forEach(function (loc) {
            var key = loc.brewerID || loc.brewerName;
            if (!byID[key]) {
                byID[key] = { name: loc.brewerName || '', lower: (loc.brewerName || '').toLowerCase(), locs: [] };
                brewers.push(byID[key]);
            }
            byID[key].locs.push(loc);
        });

        var form = el('form', 'mp-bar');
        form.setAttribute('role', 'search');
        form.noValidate = true;

        var row = el('div', 'mp-bar__row');
        var field = el('div', 'mp-bar__field');
        var label = el('label', 'cb-sr-only', 'Search for a brewery, city or ZIP');
        label.htmlFor = 'mp-q';
        var input = el('input', 'mp-bar__input');
        input.id = 'mp-q';
        input.type = 'search';
        input.enterKeyHint = 'search';
        input.autocomplete = 'off';
        input.placeholder = 'Brewery, city or ZIP';
        input.setAttribute('role', 'combobox');
        input.setAttribute('aria-autocomplete', 'list');
        input.setAttribute('aria-expanded', 'false');
        input.setAttribute('aria-controls', 'mp-suggest');

        var list = el('ul', 'mp-suggest');
        list.id = 'mp-suggest';
        list.setAttribute('role', 'listbox');
        list.hidden = true;

        field.append(label, input, list);
        row.append(field);

        if ('geolocation' in navigator) {
            var near = el('button', 'cb-btn cb-btn--ghost mp-bar__near');
            near.type = 'button';
            near.innerHTML = ICON_LOCATE;
            near.append(el('span', 'mp-bar__near-text', 'Near me'));
            near.setAttribute('aria-label', 'Show breweries near me');
            near.addEventListener('click', function () { nearMe(near); });
            row.append(near);
        }

        barMsg = el('div', 'mp-bar__msg');
        barMsg.setAttribute('role', 'status');
        barMsg.hidden = true;

        form.append(row, barMsg);

        var options = [], active = -1;

        function hideList() {
            list.hidden = true;
            list.replaceChildren();
            options = [];
            active = -1;
            input.setAttribute('aria-expanded', 'false');
            input.removeAttribute('aria-activedescendant');
        }

        function setActive(i) {
            if (active >= 0 && list.children[active]) { list.children[active].classList.remove('is-active'); }
            active = i;
            if (i >= 0 && list.children[i]) {
                list.children[i].classList.add('is-active');
                list.children[i].scrollIntoView({ block: 'nearest' });
                input.setAttribute('aria-activedescendant', list.children[i].id);
            } else {
                input.removeAttribute('aria-activedescendant');
            }
        }

        function goBrewer(b) {
            hideList();
            input.value = b.name;
            input.blur();   // drops the phone keyboard so the map is visible
            say('');
            group = b.locs.length > 1 ? b.locs : null;
            showLoc(b.locs[0]);
        }

        function matches(q) {
            q = q.toLowerCase();
            var starts = [], contains = [];
            for (var i = 0; i < brewers.length; i++) {
                var at = brewers[i].lower.indexOf(q);
                if (at === 0) { starts.push(brewers[i]); } else if (at > 0) { contains.push(brewers[i]); }
            }
            // Shortest first, so "stone" offers Stone Brewing before
            // Stone Church Brewing.
            function byLength(a, b) { return a.name.length - b.name.length; }
            return starts.sort(byLength).concat(contains.sort(byLength));
        }

        function suggest() {
            var q = input.value.trim();
            if (q.length < 2) { hideList(); return; }
            var found = matches(q).slice(0, 6);
            list.replaceChildren();
            options = [];
            found.forEach(function (b, i) {
                var li = el('li', 'mp-suggest__item');
                li.id = 'mp-opt-' + i;
                li.setAttribute('role', 'option');
                li.append(el('span', 'mp-suggest__name', b.name));
                li.append(el('span', 'mp-suggest__meta', b.locs.length === 1 ? '1 location' : b.locs.length + ' locations'));
                options.push({ brewer: b });
                list.append(li);
            });
            // Last row: look the text up as a place instead (what Enter does).
            var place = el('li', 'mp-suggest__item mp-suggest__place');
            place.id = 'mp-opt-' + found.length;
            place.setAttribute('role', 'option');
            place.textContent = 'Search the map for “' + q + '”';
            options.push({ place: q });
            list.append(place);

            active = -1;
            list.hidden = false;
            input.setAttribute('aria-expanded', 'true');
        }

        function choose(i) {
            var o = options[i];
            if (!o) { return; }
            if (o.brewer) { goBrewer(o.brewer); } else { goPlace(o.place); }
        }

        function goPlace(q) {
            hideList();
            input.blur();
            say('');
            new google.maps.Geocoder().geocode({ address: q }).then(function (res) {
                var r = res.results && res.results[0];
                if (!r) { throw { code: 'ZERO_RESULTS' }; }
                closeCard();
                if (r.geometry.viewport) { map.fitBounds(r.geometry.viewport, 0); } else { map.moveCamera({ center: r.geometry.location, zoom: NEAR_ZOOM }); }
            }).catch(function (err) {
                var code = (err && err.code) || '';
                var brewer = matches(q)[0];
                if (brewer) { goBrewer(brewer); return; }
                if (code === 'ZERO_RESULTS') {
                    say('Nothing on the map matches “' + q + '”.');
                } else {
                    // REQUEST_DENIED: the Geocoding API isn't enabled on the key.
                    say('Place search isn’t available right now. Try a brewery name, or use Near me.');
                }
            });
        }

        input.addEventListener('input', suggest);
        input.addEventListener('keydown', function (e) {
            if (list.hidden) { return; }
            if (e.key === 'ArrowDown') { e.preventDefault(); setActive(Math.min(active + 1, options.length - 1)); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(Math.max(active - 1, -1)); }
            else if (e.key === 'Escape') { hideList(); }
        });
        // pointerdown, not click: a click lands after the input's blur has
        // already hidden the list.
        list.addEventListener('pointerdown', function (e) {
            var li = e.target.closest('.mp-suggest__item');
            if (!li) { return; }
            e.preventDefault();
            choose(Array.prototype.indexOf.call(list.children, li));
        });
        input.addEventListener('blur', function () { setTimeout(hideList, 0); });
        form.addEventListener('submit', function (e) {
            e.preventDefault();
            if (active >= 0) { choose(active); return; }
            var q = input.value.trim();
            if (!q) { return; }
            // A brewer typed out in full wins over a town of the same name.
            var exact = brewers.filter(function (b) { return b.lower === q.toLowerCase(); })[0];
            if (exact) { goBrewer(exact); } else { goPlace(q); }
        });

        return form;
    }

    // ------------------------------------------------------------ init

    global.initMap = function () {
        var locations = global.cbMapLocations || [];
        var node = document.getElementById('map');
        var phone = global.matchMedia(PHONE).matches;
        var view = readHash() || usView(node);

        map = new google.maps.Map(node, {
            center: view.center,
            zoom: view.zoom,
            mapId: node.getAttribute('data-map-id') || undefined,
            // Phones: the map is the whole page (brewery-map.css), so there is
            // no page scroll for one finger to mean — greedy. Desktop keeps
            // cooperative: the map is a box in a scrolling page, so a plain
            // wheel scrolls the page and ctrl/cmd + wheel zooms.
            gestureHandling: phone ? 'greedy' : 'cooperative',
            zoomControl: true,
            // Kept on phones too: the − button is the single-tap way to zoom
            // out (WCAG 2.5.1, Pointer Gestures); pinch is two-finger. Mid-right
            // on phones so the pin card at the bottom never covers it.
            zoomControlOptions: phone ? { position: google.maps.ControlPosition.RIGHT_CENTER } : undefined,
            cameraControl: false,
            streetViewControl: false,
            // Satellite earns little when finding a taproom, and on a phone
            // it took the top-left corner. Fullscreen does nothing on iPhone
            // (no Fullscreen API) and the page already is the map on phones.
            mapTypeControl: !phone,
            fullscreenControl: !phone,
            // Code beats the Map ID's cloud config: no pitch or spin.
            tiltInteractionEnabled: false,
            headingInteractionEnabled: false,
            rotateControl: false,
            clickableIcons: false
        });

        map.controls[google.maps.ControlPosition.TOP_CENTER].push(buildBar(locations));
        map.controls[google.maps.ControlPosition.BOTTOM_CENTER].push(buildCard());

        var markers = locations.map(function (loc) {
            var marker = new google.maps.marker.AdvancedMarkerElement({
                position: { lat: loc.lat, lng: loc.lng },
                title: loc.brewerName,
                gmpClickable: true
            });
            marker.addEventListener('gmp-click', function () { openCard(loc); });
            markerFor.set(loc, marker);
            return marker;
        });

        // Viewport algorithm, not the default: the default clusters the whole
        // world, so zooming in split every cluster on the planet into pins and
        // put them all in the DOM. Over San Diego at zoom 14 that was 2,905 of
        // 3,079 markers and 2-second frames; this keeps it to what's on screen
        // (+60px), ~20-80 markers and ~35ms frames at every zoom (measured in
        // Safari, 8 Dec 2026). maxZoom 15: past it, pins show singly.
        new markerClusterer.MarkerClusterer({
            map: map,
            markers: markers,
            algorithm: new markerClusterer.SuperClusterViewportAlgorithm({ viewportPadding: 60, maxZoom: 15 })
        });

        map.addListener('click', closeCard);
        map.addListener('idle', writeHash);
        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape' && !card.hidden) { closeCard(); }
        });
    };
})(window);
