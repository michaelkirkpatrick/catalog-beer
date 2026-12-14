<?php
/*
Offline regression test for Search::userToken() — the X-Algolia-UserToken the
/search page sends so Algolia's analytics count visitors instead of one server.

    php tests/search-user-token.php     # pass/fail per assertion, exit 1 on failure

No network, no database. Uses a throwaway RECAPTCHA_SECRET_KEY (the token's
key is derived from it, as the form stamps are).

NOT DEPLOYED: deploy.sh excludes tests/. Keep it that way.
*/

if(php_sapi_name() !== 'cli'){ exit('CLI only'); }

define('ROOT', dirname(__DIR__) . '/public_html');
define('RECAPTCHA_SECRET_KEY', 'test-secret-not-real');

require_once(ROOT . '/classes/Search.class.php');

$pass = 0;
$fail = 0;
function check($label, $actual, $expect){
    global $pass, $fail;
    if($actual === $expect){
        $pass++;
        echo "  ok    $label\n";
    }else{
        $fail++;
        echo "  FAIL  $label\n        expected " . var_export($expect, true) . "\n        actual   " . var_export($actual, true) . "\n";
    }
}

$day = '2026-12-14';
$a = Search::userToken('203.0.113.7', $day);

echo "Shape\n";
check('matches Algolia\'s allowed characters and length', preg_match('/^[a-zA-Z0-9_-]{1,129}$/', $a), 1);
check('is v- plus 32 hex', preg_match('/^v-[0-9a-f]{32}$/', $a), 1);
check('does not contain the address', strpos($a, '203') === false && strpos($a, '113') === false, true);

echo "Identity\n";
check('same address, same day: same token', Search::userToken('203.0.113.7', $day), $a);
check('another address: another token', Search::userToken('203.0.113.8', $day) !== $a, true);
check('next day: another token', Search::userToken('203.0.113.7', '2026-12-15') !== $a, true);

echo "IPv6\n";
$v6 = Search::userToken('2001:db8:1:2:aaaa:bbbb:cccc:dddd', $day);
check('one /64: one token', Search::userToken('2001:db8:1:2::1', $day), $v6);
check('another /64: another token', Search::userToken('2001:db8:1:3::1', $day) !== $v6, true);
check('IPv4-mapped keeps the whole address', Search::userToken('::ffff:203.0.113.7', $day) !== Search::userToken('::ffff:203.0.113.8', $day), true);

echo "No token\n";
check('no address (CLI)', Search::userToken('', $day), '');
check('not an address', Search::userToken('not-an-ip', $day), '');

echo "\n$pass passed, $fail failed\n";
exit($fail > 0 ? 1 : 0);
