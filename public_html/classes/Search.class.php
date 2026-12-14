<?php
/* ---
Search — server-side Algolia client for the /search results page.

POSTs to Algolia's multi-query endpoint so one HTTP round trip carries the
main query plus the "disjunctive" companion queries (type-tab counts, and
per-facet-group counts computed without that group's own refinement — Algolia
computes facet counts AFTER filters, so filtering type:beer would otherwise
report zero brewers on the Brewers tab).

Uses ALGOLIA_SEARCH_API_KEY — the search-only key that already shipped to
browsers in the old SiteSearch modal; using it server-side grants nothing new.

Usage:
    $search = new Search();
    $results = $search->multiQuery(array(
        array('query'=>'hazy ipa', 'hitsPerPage'=>25, 'facets'=>array('type')),
        ...
    ));
    // $results = decoded array of result objects (one per query), or null.
    // Check $search->error / $search->errorMsg after calls.

Every request carries an X-Algolia-UserToken (userToken() below) so
Algolia's analytics count visitors, not one: the queries all leave from this
server, and without a token Algolia counts users by IP -- the box's own. The
token is a keyed hash of the visitor's address that changes every day; the
address itself is never sent (privacy.php says so).

Failures are logged (C23-C25) and return null — the page degrades to an
inline "search is temporarily unavailable" notice, never a broken page.
--- */
class Search {

    public $error = false;
    public $errorMsg = '';
    public $httpcode = 0;

    /**
     * The physical index to query: `catalog` on production, `catalog_staging`
     * on staging. Staging and production share one Algolia application, and
     * since 2026-10-29 the API writes each environment's records to its own
     * index (Algolia::indexName() in the API repo), so staging search must
     * read the same one or it shows production data.
     *
     * @return string
     */
    public static function indexName(){
        if(defined('ENVIRONMENT') && ENVIRONMENT === 'staging'){
            return 'catalog_staging';
        }
        return 'catalog';
    }

    private $filename = 'Search.class.php';

    /**
     * The Algolia user token for a visitor: an HMAC of their network under a
     * key that changes every day, so analytics can tell one visitor from the
     * next without Algolia ever holding an IP address, and tomorrow's token
     * cannot be linked to today's. Returns '' when there is no address (CLI)
     * or no secret to key the hash with; the request then carries no token.
     *
     * IPv6 is reduced to its /64: privacy extensions rotate the low 64 bits
     * during a day, which would count one visitor as several.
     *
     * The key is derived from RECAPTCHA_SECRET_KEY, as the form stamps are
     * (helpers/antispam.php), so no new secret is needed and none is stored.
     * Algolia allows [a-zA-Z0-9_-] up to 129 characters; this is 34.
     *
     * @param string $ip  the visitor's address
     * @param string $day the date in Y-m-d (the site's timezone)
     * @return string
     */
    public static function userToken(string $ip, string $day): string {
        if($ip === '' || !defined('RECAPTCHA_SECRET_KEY') || RECAPTCHA_SECRET_KEY === ''){
            return '';
        }
        $packed = @inet_pton($ip);
        if($packed === false){
            return '';
        }
        if(strlen($packed) === 16 && substr($packed, 0, 12) !== str_repeat("\0", 10) . "\xff\xff"){
            $packed = substr($packed, 0, 8);
        }
        $key = hash('sha256', 'cb-algolia-user|' . $day . '|' . RECAPTCHA_SECRET_KEY);
        return 'v-' . substr(hash_hmac('sha256', $packed, $key), 0, 32);
    }

    /*
    Run one or more queries against the `catalog` index in a single request.

    Each entry in $queries is an associative array of Algolia search
    parameters (query, filters, facetFilters, numericFilters, facets,
    hitsPerPage, page, ...). Array-valued parameters are JSON-encoded the way
    the REST API expects; everything is sent as a URL-encoded params string.

    Returns the decoded `results` array (positionally matching $queries), or
    null on any transport/decode failure.
    */
    public function multiQuery($queries){
        $errorLog = new LogError();
        $errorLog->filename = $this->filename;

        // Build the request payload
        $requests = array();
        foreach($queries as $params){
            $encoded = array();
            foreach($params as $key => $value){
                if(is_array($value)){
                    // facets, facetFilters, numericFilters — JSON, then URL-encoded
                    $encoded[$key] = json_encode($value);
                }elseif(is_bool($value)){
                    $encoded[$key] = $value ? 'true' : 'false';
                }else{
                    $encoded[$key] = $value;
                }
            }
            $requests[] = array(
                'indexName' => self::indexName(),
                'params'    => http_build_query($encoded)
            );
        }

        $headers = array(
            'X-Algolia-Application-Id: ' . ALGOLIA_APPLICATION_ID,
            'X-Algolia-API-Key: ' . ALGOLIA_SEARCH_API_KEY,
            'Content-Type: application/json'
        );
        $userToken = self::userToken($_SERVER['REMOTE_ADDR'] ?? '', date('Y-m-d'));
        if($userToken !== ''){
            $headers[] = 'X-Algolia-UserToken: ' . $userToken;
        }

        // DSN host — Algolia's managed round-robin for search traffic
        $url = 'https://' . ALGOLIA_APPLICATION_ID . '-dsn.algolia.net/1/indexes/*/queries';

        // Initialize cURL
        $ch = curl_init();
        curl_setopt_array($ch, array(
            CURLOPT_URL => $url,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => json_encode(array('requests'=>$requests)),
            CURLOPT_HTTPHEADER => $headers,
            // Search is interactive: fail fast and show the outage notice
            // rather than holding the page open.
            CURLOPT_CONNECTTIMEOUT => 3,
            CURLOPT_TIMEOUT => 5
        ));

        // Execute
        $response = curl_exec($ch);

        if(curl_errno($ch)){
            // cURL Error
            $this->error = true;
            $this->errorMsg = curl_error($ch);

            $errorLog->errorNumber = 'C23';
            $errorLog->errorMsg = 'Algolia multi-query cURL error';
            $errorLog->badData = $this->errorMsg;
            $errorLog->write();
            return null;
        }

        $this->httpcode = curl_getinfo($ch, CURLINFO_HTTP_CODE);

        if($this->httpcode < 200 || $this->httpcode >= 300){
            // HTTP Error
            $this->error = true;
            $this->errorMsg = "Algolia returned HTTP {$this->httpcode}";

            $errorLog->errorNumber = 'C24';
            $errorLog->errorMsg = $this->errorMsg;
            $errorLog->badData = substr((string)$response, 0, 1000);
            $errorLog->write();
            return null;
        }

        $decoded = json_decode($response, true);
        if(!is_array($decoded) || !isset($decoded['results'])){
            // Decode Error
            $this->error = true;
            $this->errorMsg = 'Unable to decode Algolia response.';

            $errorLog->errorNumber = 'C25';
            $errorLog->errorMsg = $this->errorMsg;
            $errorLog->badData = substr((string)$response, 0, 1000);
            $errorLog->write();
            return null;
        }

        return $decoded['results'];
    }
}
?>
