# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Catalog.beer is a traditional PHP web application serving as the frontend for "The Internet's Beer Database." This is **not** a full-stack application—it consumes the [Catalog.beer REST API](https://github.com/michaelkirkpatrick/catalog-beer-api) for all data operations. See also the [MySQL Schema](https://github.com/michaelkirkpatrick/catalog-beer-mysql).

**Stack:** PHP 8.5 (8.5.4 on production as of 21 Oct 2026 — vendored PHP must be clean under its deprecations), Bootstrap 5.3.3, Apache (mod_rewrite), no build system or package manager.

## Writing Markdown (this file, `../Claude Ideas/*.md`, any doc)

**Do not hard-wrap prose at 80 characters.** Write each paragraph as one long line and let the editor soft-wrap it. This applies to every Markdown file you author or edit for this project — `CLAUDE.md`, the planning documents in `../Claude Ideas/`, READMEs, commit-adjacent notes.

Hard-wrapped Markdown looks tidy in a terminal and is miserable to maintain: every edit to a sentence reflows the whole paragraph, so a one-word change shows up as a six-line diff, and appending a clause means rebalancing lines by hand. `text-sanitization-rewrite.md` was reflowed on 6 Aug 2026 for exactly this reason and went from 1,053 lines to 473 with no content change.

Line breaks are for structure, not for width: between paragraphs, list items, headings, table rows and fenced code. Inside a code fence, wrap wherever the code wants — fences are never reflowed.

## Repository Layout

The repo root mirrors the vhost root on the 26.04 servers (`/var/www/html/<vhost>/`), not the web root. Adopted 2026-09-25 for the Ubuntu 24.04 → 26.04 move (Linode repo: `Project-Conventions.md` § Secrets handling, `2604 Upgrade Plan.md` § Gap 4 and § Gap 5); the API repo and `mekstudios.com` converted the same way.

```
catalog-beer/
├── public_html/      ← Apache DocumentRoot: every page, .htaccess, robots.txt, llms.txt, admin/, assets/, classes/, config/, error_page/, images/, skills/
├── common/           ← secrets only: passwords.php (gitignored) + Secrets.md
├── cron/             ← generate-sitemap.php; deployed beside public_html/, never served
├── tests/            ← offline PHP harnesses; never deployed
├── scratch/          ← local working files; gitignored AND rsync-excluded
├── deploy.sh, deploy.conf(.example), CLAUDE.md, README.md
```

`ROOT` is always `public_html` (from `$_SERVER['DOCUMENT_ROOT']` on the web, `dirname(__DIR__) . '/public_html'` in `cron/` and `tests/`), so `dirname(ROOT)` is the vhost root everywhere and `public_html/config/config.php` loads the secrets from `dirname(ROOT) . '/common/passwords.php'`. `config/` stays inside the web root because `config.php` is non-secret application code; **`passwords.php` must never be in there again** — `.gitignore` and `deploy.sh` both carry tripwires.

`deploy.sh staging` ships the working tree; `deploy.sh production` ships `git archive HEAD` (only committed files can reach production; `--dirty` is the emergency escape). Both mirror `public_html/` and `cron/` to the same names under the vhost root, write `config/version.php` into whichever source is going out, and refuse to run until `common/passwords.php` exists at the vhost root. The secrets file is never deployed — `common/Secrets.md` § Server layout has the one-time move for a 24.04 box and the install command for editing it on a server.

**PHP-FPM (26.04):** nothing here reads `PHP_AUTH_*`, so the API's `CGIPassAuth` concern does not apply; there are no `php_value`/`php_flag` directives. Sessions use the isolated `/var/lib/php/sessions/catalogbeer` directory, created by `add-domain.sh`'s session prompt on a new box.

## Development

**No build/test/lint commands exist.** This is a traditional PHP application with no automated testing.

**Environments:**
- Production: `catalog.beer` → API at `api.catalog.beer`
- Staging: `staging.catalog.beer` → API at `api-staging.catalog.beer`

Environment comes from an exact hostname table in `public_html/classes/initialize.php` (`catalog.beer` and `www.catalog.beer` → production, `staging.catalog.beer` → staging). Any other hostname exits with a 421 before config or secrets load, and exits 1 under the CLI; it never falls through to production. Apache's catch-all vhost denies unknown hosts first, so tripping this means a vhost gained a name without a row. Configuration:
- **`public_html/config/config.php`** — Non-secret configuration (DB host/user/name, public keys, identifiers). Committed and deployed. Loads the secrets file from `dirname(ROOT) . '/common/passwords.php'`.
- **`common/passwords.php`** — Secrets (DB passwords, API keys, tokens). Gitignored and **never deployed**: it lives at the vhost root on each server, outside the web root, `0640 www-data:developers`. The local copy holds every environment's values (`config.php` selects per-environment constants) so the same file is installed on every server — rotation and the install command are in `common/Secrets.md`.
- **`public_html/config/version.php`** — Generated by `deploy.sh` at deploy time with commit hash, branch, and timestamp, into whichever source is shipping (working tree or archive export). Gitignored.

### Deployment

`deploy.sh staging` rsyncs the **working tree** (production ships `git archive HEAD`, see § Repository Layout). So for staging `.gitignore` does not control what ships — the `--exclude` list inside `deploy.sh` is a separate list, and the two must be kept in sync by hand. A file can be gitignored, scrubbed from history, and still be served from the public web root. This is not hypothetical: `AuthKey_*.p8` was publicly downloadable at `/classes/resources/` for months because of exactly this gap. Static files (`.p8`, `.pem`, `.key`, `.env`) are the dangerous ones — Apache serves them verbatim, whereas a stray `.php` at least executes instead of leaking source.

When adding anything secret or generated to `.gitignore`, decide separately whether it also needs a `deploy.sh` exclude.

Two things to know about `--exclude`:
- It doubles as a **protect** rule — it stops a file uploading *and* stops `--delete` removing the server's copy. So excluding an already-deployed file does **not** clean it up; remove it from the server manually.
- That protect behavior is load-bearing for **server-generated files**. `sitemap*.xml` is built on the server by daily cron (`cron/generate-sitemap.php`, writing into the DocumentRoot), doesn't exist locally, and was being deleted on every deploy until it was excluded. The generator writes `sitemapN.tmp.xml` and only swaps them in when every API section succeeded and the URL count is at least 80% of what is published; otherwise it leaves the published files alone and exits 1 (`--force` overrides). It used to publish whatever it got, and on 14 Sep 2026 one stalled run replaced 75,000 URLs with 13.

## Agent Skill mirror (`skills/`)

`skills/catalog-beer/` is a **read-only mirror** of the
[catalog-beer-skills](https://github.com/michaelkirkpatrick/catalog-beer-skills)
repo (checked out next to this one), served publicly at
`https://catalog.beer/skills/catalog-beer/SKILL.md` and linked from
`llms.txt`. **Never edit the mirrored files here** — edit in
`../catalog-beer-skills/`, then run its `./sync-to-frontend.sh` (its
`--delete` discards local edits in this repo), then commit + deploy here.
`skills/.htaccess` (which the sync never touches) grants public access to
`.md` files in this directory only, overriding the root `.htaccess` site-wide
`.md` deny — keep both rules in mind if either file changes.

## Database Schema (canonical repo)

The DB schema lives in a separate, public repo: [catalog-beer-mysql](https://github.com/michaelkirkpatrick/catalog-beer-mysql) (`catalog-beer-schema.sql`). This frontend only consumes the API, so it rarely drives schema changes — but if a change here implies one (e.g. a new field the API must persist, like the Guided Style Field's `style_confidence`), update `catalog-beer-schema.sql` too, in the same change, and keep it in step with the API repo, adding migration DDL under `migrations/` in that repo. A stale canonical schema misleads everyone who reads it.

## Design System

Three CSS layers, loaded in this order (`bootstrap → catalog.css → catalog-components.css → page css`):

- **Tokens** — `assets/css/catalog.css` defines every `--cb-*` variable (color, type ladder, space, radius, elevation, motion) plus the Bootstrap bridge. This is the **only** place `--cb-*` are defined. Fonts are **self-hosted** (`assets/fonts/`, woff2) — no Google-Fonts `@import`; keep it that way.
- **Primitives** — `assets/css/catalog-components.css` holds framework-free `.cb-*` components (`.cb-block__part`, `--variant`, `.is-state` naming). One `.cb-*` name per shared component.
- **Page CSS** — `assets/css/styles-pages.css` (and peers) is **layout only**: grids, measures, page-specific pieces. Page prefixes (`da- fam- ix- bp- sf-`) are for layout, not new primitives.

Guardrails (enforce in review):
1. No `--cb-*` defined outside `catalog.css`.
2. No raw hex, font stack, radius, or shadow in page CSS — tokens only.
3. Font sizes come from the `--cb-fs-*` ladder.
4. New shared components get ONE `.cb-*` name in `catalog-components.css`; page prefixes are layout only.
5. No inline `style=` for reusable styling (inline is fine for data-driven values: SRM gradients, `--style-srm`, spec-bar geometry).

Reference: the "Design System" doc (`Design System.html`) in the design bundle — audit + live specimen.

### Asset Versioning (cache-busting)

Local CSS/JS link through helpers in `classes/helpers/assets.php` (required from `initialize.php`): `cssTag($path)`, `jsTag($path)`, and the underlying `assetUrl($path)`, which appends `?v=<filemtime>`. The `.htaccess` block serves `.css`/`.js` as `immutable` for a year **only** when that `?v=` token is present; an unversioned URL falls back to one hour so a stale copy self-heals. Editing a file is what busts its cache (mtime changes) — and mtime survives `deploy.sh`'s `rsync -a`, so the token matches on every environment. `htmlHead::addStylesheet()` and the design-system links (via the `##DESIGNSYSTEMCSS##` token in `head.html`) already route through these; use `cssTag`/`jsTag` for any new **local** asset. (No CDN-loaded CSS/JS remains — Bootstrap is vendored and the Algolia SiteSearch assets are gone.)

### Bootstrap is vendored, not CDN

`assets/css/bootstrap.min.css` and `assets/js/bootstrap.bundle.min.js` are **byte-identical copies of bootstrap@5.3.3**, self-hosted to keep a third-party DNS+TLS handshake off the render-blocking path (the same reason the fonts are self-hosted). They emit through `##BOOTSTRAPCSS##` (filled in `htmlHead`) and `##BOOTSTRAPJS##` (filled in `Navigation::footer()`), so they ride the same `?v=<mtime>` immutable caching as everything else.

Keep the vendored files byte-identical to upstream — that's what makes them verifiable:

```
openssl dgst -sha384 -binary assets/css/bootstrap.min.css | openssl base64 -A
# QWTKZyjpPEjISv5WaRU9OFeRpok6YctnYmDr5pNlyT2bRjXh0JMhjY6hW+ALEwIH
openssl dgst -sha384 -binary assets/js/bootstrap.bundle.min.js | openssl base64 -A
# YvpcrYf0tY3lHB60NNkmXc5s9fDVZLESaAA55NDzOxhy9GkcIdslK1eN7N6jIeHz
```

Both files keep their `sourceMappingURL` comment, and the upstream `.map` files are vendored alongside them (`bootstrap.min.css.map`, `bootstrap.bundle.min.js.map`) so devtools doesn't log 404s. Never silence a map 404 by editing the vendored files — vendor the map instead. The same applies to `assets/js/index.min.js.map` (markerclusterer's map): that one is *not* byte-identical to upstream, deliberately — `markerclusterer-2.6.2.js` carries a 21-line provenance banner, so the map's `mappings` string is shifted by 21 leading `;` to compensate. If the banner's line count ever changes, re-shift the map.

Bootstrap is being retired incrementally as pages are redesigned onto `.cb-*` rather than as a migration project; see `../Claude Ideas/bootstrap-removal.md`.

## Architecture

### Page Structure Pattern

Every page follows this exact structure:

```php
<?php
$guest = true;  // false for pages requiring login
include_once $_SERVER["DOCUMENT_ROOT"] . '/classes/initialize.php';

// Page logic: API calls, form processing, etc.

$htmlHead = new htmlHead('Page Title');
echo $htmlHead->html;
?>
<body>
    <?php echo $nav->navbar('Section'); ?>
    <div class="container">
        <!-- Content -->
    </div>
    <?php echo $nav->footer(); ?>
</body>
</html>
```

Key details:
- `$guest` must be set **before** the `initialize.php` include — it controls the auth gate
- `$nav` is a global `Navigation` instance created by `initialize.php`
- The `navbar('Section')` argument highlights the active nav section (use `'Brewers'` or `'Beer'`)
- HTML templates for head/navbar/footer live in `classes/resources/*.html` with `##PLACEHOLDER##` tokens

### Class Autoloading

`initialize.php` registers an autoloader: `require_once ROOT . '/classes/' . $class_name . '.class.php'`. Classes must be named `ClassName.class.php` and the class name must match the filename.

### Key Classes (`classes/`)

- **`API.class.php`** — REST API client using cURL. Constructor auto-fetches the user's API key if `$_SESSION['userID']` is set. Use: `$api->request('GET'|'POST'|'PUT', '/endpoint', $data)`. Check `$api->error` and `$api->httpcode` after calls. **Which key goes out is decided per request** (`keyFor()`): catalog reads always use the master key — the API neither logs nor counts master-key requests, so browsing the site never touches a visitor's own allowance, and master-only shapes like `?enriched=1` render for everyone — while writes and the per-user/admin GETs (`/usage`, `/billing`, `/activity`, `/metrics`, `/review`, `/brewer-lead`, `/brewer/{id}/permissions`, and the admin editor's `/post/{id}` and `/post?status=` reads) use the logged-in user's key. Until Sep 2026 every request used the user's key, which hid the list-page swatches and beer counts from anyone logged in and burned their free tier on page views.
- **`Database.class.php`** — MySQLi wrapper using prepared statements for local DB queries (error logging, etc). Use `$db->query($sql, $params)` with `?` placeholders and a params array. Check `$db->error` / `$db->errorMsg` after calls. SELECT queries return `mysqli_result` (use `->fetch_assoc()`, `->num_rows`); INSERT/UPDATE/DELETE return `null`. Also: `$db->getInsertId()`, `$db->getNumRows($result)`, `$db->close()`. Has built-in recursion guard for error logging.
- **`classes/helpers/html.php`** — `h($value)`, the site's single output-escaping helper. Required from `initialize.php`, so it is available everywhere. See "Output Escaping" below — that section is the rule, this is just where it lives.
- **`Alert.class.php`** — Warm alert family (`.cbf-alert`). Set `$alert->msg` and `$alert->type` (`'success'`/`'info'`/`'warning'`/`'error'`), call `$alert->display()`. **`$msg` is developer-authored HTML and is emitted raw** — write the markup and the entities yourself (`&amp;`, not a bare `&`), and wrap any interpolated user/API value in `h()` at the interpolation point. (`$dismissible` is dead: eight callers set it, `display()` has never read it.)
- **`LogError.class.php`** — Logs errors to the `error_log` DB table. Set `errorNumber`, `errorMsg`, `badData`, `filename`, then call `$errorLog->write()`. Has a static recursion guard to prevent infinite loops when the DB is down.
- **`Navigation.class.php`** — Navbar, breadcrumbs (`$nav->breadcrumbText` / `$nav->breadcrumbLink` arrays), pagination.
- **Form classes** (`InputField`, `Textarea`, `Checkbox`, `DropDown`, `GuidedStyleField`) — framework-free `.cbf-*` components styled by `assets/css/catalog-forms.css` (no Bootstrap since the Jul 2026 forms redesign). Set properties then call `->display()`. They escape everything they render, with **one exception**: `Checkbox::display()`'s `$text` — the label — is developer-authored HTML on the same contract as `Alert::$msg`, because the Terms label needs a link inside it.

### Output Escaping

**Escaping is a function of where the value is going, not of what the value is.** The API stores raw bytes, this site escapes at the moment of output, and a value is escaped **exactly once**. Never store escaped, and never hand escaped output to something that escapes again — passing an already-escaped name into `$nav->breadcrumbText` is what used to render a literal `Bob&#8217;s Brewery` on eight pages.

Pick by destination:

| Destination | Use |
|---|---|
| element body **and** HTML attribute | `h($v)` |
| URL path / query segment | `rawurlencode($v)`, then `h()` if it lands in an attribute |
| inside `<script>` | `json_encode($v, JSON_HEX_TAG\|JSON_HEX_AMP\|JSON_HEX_APOS\|JSON_HEX_QUOT)` |
| `href` | confirm the scheme is `http`/`https` first, then `h()` |

`h()` is `htmlspecialchars($v, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8')` with a `(string)` cast for nulls, and `classes/helpers/html.php` is its **only** definition. `ENT_QUOTES` is what makes one function correct in both body and attribute context; `ENT_SUBSTITUTE` is what stops malformed UTF-8 returning an empty string — a field that silently blanks itself. Don't drop either flag, and don't add a second helper.

This replaced `Text.class.php` (Markdown → SmartyPants → HTML Purifier) in Aug 2026; `../Claude Ideas/text-sanitization-rewrite.md` has the reasoning and the production census behind it. What follows from it:

- **User prose renders as plain text.** Newlines are preserved by `.cb-prose__text { white-space: pre-line; }` — not by `<br>`, and not by Markdown. Across 1,782 non-empty production descriptions the census found zero Markdown links and zero bullet lists, so nothing was lost. Don't reintroduce a formatting pipeline; the forms now tell authors "Plain text — line breaks are preserved."
- **Exactly three things emit raw HTML**, all developer-authored by contract and documented in their own docblocks: `Alert::$msg`, `Checkbox::display()`'s `$text`, and a post's `body` (`renderPostBody()` in `classes/helpers/posts.php`). The post body is the only one stored in the database; it is safe because only an admin key can write a post (the API enforces it), so whoever writes one could already write HTML into this repo. If writes are ever opened to non-admins, the body needs a sanitizer first (Parsedown's `setSafeMode(true)` is the one-line start).
- **API messages are plain text, and a link in one is a bare URL.** `apiMessageLinks()` (`classes/helpers/html.php`, called by `Alert::display()` and `InputField::display()`) swaps the known `catalog.beer` URLs for named links, from a fixed table through `strtr()`. It is a lookup, not a formatting language: an href only ever comes from the table. A new URL in an API message needs a new row, and until it has one the reader sees the raw URL. A link that is only right on one page goes in `InputField::$validMsgLinks` instead: the already-registered message offers "Sign in" on `/signup`, but `/account` shows the same message to someone already signed in.
- **Post bodies are Markdown, rendered by vendored Parsedown** (`classes/Parsedown.class.php`, MIT; raw HTML passes through, bare URLs are not auto-linked). Since 21 Oct 2026; the 33 posts written before it are plain HTML and render byte-identically, so nothing was migrated. This is the **only** Markdown on the site and posts are its **only** caller — it does not reopen the Aug 2026 decision above, which is about user prose. The file is a **byte-identical copy of upstream `Parsedown.php` at tag 1.8.0** (Feb 2026, the first stable release since 1.7.4 in 2019; it is what fixed the implicit-nullable deprecation PHP 8.4+ raised on 1.7.4, so never fall back to 1.7.x on this PHP): sha384 `5pY6Ykah5M7bhcmI1q6Aw7qvzGdpdwFeDWLvxGpAbKMby9jkcKZxHiY8yE0lF6J4`. Verify the same way as Bootstrap (`openssl dgst -sha384 -binary … | openssl base64 -A`). Maintenance is event-driven, not scheduled: when PHP moves or an advisory lands, fetch the new upstream tag, re-run `tests/posts.php`, update the hash here. `tests/posts.php` covers the rendering.
- **Straight quotes and `--` are correct**, not a rendering bug. SmartyPants curled them, and it also created a false sense of security — its output was numeric entities, which the next stage decoded again.
- **`tests/escaping.php`** is the offline harness (`php tests/escaping.php`, 114 assertions). It covers the shared classes only — the page files need a session and a live API, so they stay a manual staging walk. `tests/meta.php` does the same for `classes/helpers/meta.php` (under `public_html/`; the generated beer `<title>`/description, see below). Both live in `tests/` at the repo root, outside the deployed `public_html/`, so they cannot ship.

### Page Metadata & Indexing

Every page gets a self-referencing `<link rel="canonical">` from `htmlHead` (request path on `https://catalog.beer`, every query parameter dropped except the list pages' `page=N`); `htmlHead->noindex()` strips it, because noindex plus canonical is a mixed signal. Missing records go through `serve404()` (`classes/helpers/http.php`), which includes the 404 page in place — never `header('Location: /error_page/404.php')`, PHP turns that into a 302 and Search Console filed hundreds of deleted beers as duplicates of the 404 page. Staging sends `X-Robots-Tag: noindex, nofollow` from `initialize.php`. Links to login-gated actions (add beer, add location) are only rendered when logged in, so Googlebot never walks into `/login?request=…`.

Beer pages title as `{Beer} by {Brewer}` and, when the beer has no prose, get a generated description from `beerMetaDescription()` in `classes/helpers/meta.php` ("Sculpin is an American-Style India Pale Ale (7% ABV, 70 IBU) brewed by …"). Two "Extra Pale Ale" pages from different breweries were indistinguishable to Google without it. Reasoning and the measurement plan: `../Claude Ideas/beer-page-metadata.md`.

### News and the API changelog

`/news` and `/changelog` (API releases only; the website has no changelog of its own — site news is a hand-written news post) are one page, `posts.php`, with `channel=news|api` from `.htaccess`; `/news/{slug}` and `/changelog/{slug}` are single posts (a release's slug is `v{version}`, so `/changelog/v5.4.0`). `feed.php` serves `/news/feed.xml` and `/changelog/feed.xml` as RSS 2.0 — summary in `<description>`, the body in `<content:encoded>` with root-relative links made absolute, the permalink as `guid` (never change a slug once published: readers re-show a post whose guid moved), and `ETag`/`Last-Modified` from the newest post so a conditional poll is a 304. `htmlHead->addFeed()` advertises a feed. Shared rendering is `classes/helpers/posts.php` (required by those pages, not from `initialize.php`). Data comes from the API's `/post` (`Post.class.php`); the frontend never stores posts. On the API an admin is any key whose account has the admin flag — the master key's included — and a draft is returned only to an admin who sends `?status=all` (or `draft`); the public pages never do, so they cannot render one. Until 21 Oct 2026 the master key was refused as an admin instead, which locked the master-key account out of `/admin/posts` (it saw "No posts yet." while the API said 403). `/whats-new` 301s to `/news` — it was the hand-edited page this replaced and old GitHub release notes link to it.

### URL Routing

Apache `public_html/.htaccess` handles clean URLs. Pattern: `/resource/UUID` → `resource.php?resourceID=UUID`. UUIDs are 36-char hyphenated format (`[-0-9a-f]{36}`).

### Authentication & Security

- Session-based: `$_SESSION['userID']`
- Set `$guest = false` at page top to require login
- Protected pages redirect to `/login?request=<URI>` with return URL; the nav's "Sign in" link sends `/login?next=<URI>` (`signInHref()`), which returns to the page without the "page you requested" alert. Both go through `safeReturnPath()` in `classes/helpers/session.php` (a path on this site or `/`, so no open redirect)
- Email verification enforced — unverified users are redirected to `/verify-email`
- `/verify-email/{code}` verifies on **POST only**: the GET renders a confirm button whose form POSTs the code (since 2026-10-29). Mail gateways and link previews fetch every URL in a message, so a GET that verified on sight was being satisfied by scanners before the person opened the email, and could spend the single-use code first. Scanners follow links but do not submit forms. The link in the API's email is unchanged. Apply the same rule to any future emailed link that mutates (a password reset, an unsubscribe).
- Session cookies: `httponly`, `secure`, `samesite=Lax`
- `session_regenerate_id(true)` after login and account creation
- **A new password signs the account out everywhere else** (since 2026-11-13). The API keeps a counter per account, `session_gen`, that goes up by one on every password change or reset; it rides on the user object and on `POST /login`. `signIn($userID, $sessionGen)` in `classes/helpers/session.php` is the one way a page opens a session (login, sign-up, verify-email) and stores the number as `$_SESSION['gen']`. `initialize.php` reads the account once on **every** request that arrives with a session, public pages included, and before `Navigation` or any page builds an `API` object: a session whose number differs from the account's (`sessionCurrent()`) is ended with `endSession()`. A public page then renders signed out; a signed-in page goes to `/login?signed_out=1&request=…`, which says the password changed. `account.php` calls `signIn()` again after its own password change, so the session that made the change stays. A session with no `gen` counts as 0, as does an API response without `session_gen`, so neither deploy signs anyone out. A session is file-based and holds no list of an account's other sessions, which is why this is a number compared on read and not a delete. The check costs a signed-in visitor one `GET /users/{id}` on public pages (signed-in pages already made it). Offline test: `php tests/session.php`.
- CSRF tokens on all authenticated forms via `csrf_field()` / `csrf_verify()`

### Form abuse checks (`classes/helpers/antispam.php`)

The two guest forms, `create-account.php` and `contact.php`, run `formGate($action, $token, $filename)` before any work: a honeypot (`website`, in a `.cb-sr-only` `aria-hidden` wrapper from `formGuardFields()`), a signed form stamp (HMAC of the render time keyed off `RECAPTCHA_SECRET_KEY`, so no guest session is needed; missing or forged or over a day old → "expired", under 3 s → "quick"), then reCAPTCHA v3 through `recaptchaEvaluate()`, which checks `success`, the token's `action`, its `hostname` against this host, and the 0.5 score. Google unreachable fails closed, as it always did, and is now logged (C29). A honeypot hit is the one case answered with a fake success; everything else re-renders the form with `formGateMessage()`. Refusals log as C30 (honeypot, stamp), C21 (score), C29 (anything else). Added 2026-10-29; the offline test is `php tests/antispam.php`.

**None of this stops a person**, and the wave that prompted it was a person: nine accounts in two days (seven in fourteen minutes) from temp-mail addresses, each verified from the throwaway inbox and its key burned to the free limit dumping `/brewer/{id}/beer`; reCAPTCHA passed every one, the error log showed nothing, and the only trace was Postmark's outbound list. The checks that stop that live in the API's `POST /users` (`SignupGuard`: disposable-domain refusal on create and on an email change, 3 accounts per network per day, 10 website sign-ups per hour site-wide, both counted on the new `users.createdAt` / `signupNet` columns). That is why the form sends the visitor's `REMOTE_ADDR` as `signup_ip`: an account created without one (Newman, a script) is never counted and never capped. The API's 429 carries an `error_msg` the form shows as-is.

### Form Processing Pattern

Forms use POST to the same page. The pattern:
1. Initialize default values and validation state arrays
2. Check `isset($_POST['submit'])`
3. Verify CSRF token with `csrf_verify()` — reject if invalid
4. POST to the API via `$api->request('POST', ...)`
5. On success: set a session flash variable, redirect with `header('location: ...')`, `exit()`
6. On error: populate `$validState` and `$validMsg` arrays from API response, display form with errors

Forms must include `<?php echo csrf_field(); ?>` inside the `<form>` tag. The token is generated per-session in `initialize.php`.

### Admin Pages (`admin/`)

Admin landing page at `/admin/` with cards linking to sub-pages. All require `$guest = false` and `$userInfo->admin` check. Sub-pages have breadcrumbs back to `/admin/`. No mod_rewrite rules — link directly to `.php` files.

- **`admin/activity.php`** — Activity dashboard (redesigned 2026-11-04 from the Claude Design mock "Admin activity page redesign"; page styles in `assets/css/admin-activity.css`, prefix `act-` because `.ac-` belongs to the account page). One request to `GET /activity?period=month|3m` (the toggle is a link, `?period=3m`) renders: four glance figures, a Chart.js requests-per-day bar chart (external keys stacked over the site's own; jsDelivr, text fallback when it fails to load), a **Billing** section (committed and forecast charges this month, what invoices on the 4th, what rolls under the floor, requests refused at the free tier, a row per key with a card, the forecast in prose, the free keys at the ceiling), the **keys** (month view: one row per key with a click-to-open drill-down — endpoints, an hour strip, search terms, an account rail; 3m view: requests per key per calendar month, cells coloured past the free tier / at the ceiling), reads by endpoint, write activity, top contributors and recent revisions. Server-rendered PHP; the only JS is the row toggles, the "show the other N" reveals and the chart. Everything the page shows comes from the API; it never queries the database.
- **`admin/usage.php`** — Monthly API call counts per user (last 13 months). Consumes `GET /usage`.
- **`admin/error-log.php`** — Error summary, trends, recent errors, resolve-all. Consumes `GET /error-log`.
- **`admin/reviews.php`** (`/admin/reviews`, `/admin/reviews/{id}` via mod_rewrite) — The brewer review loop's check-in. "Waiting on you" merges review questions (`GET /review?needs_decision=1`) and lead questions (`GET /brewer-lead?needs_decision=1`) oldest first, one at a time; answering PATCHes `decision` to whichever API route asked. Review history below.
- **`admin/posts.php`** (`/admin/posts`, `/admin/posts/new?channel=news|api`, `/admin/posts/{id}`) — Write `/news` posts and API changelog entries (`/post` on the API). Bodies are Markdown (raw HTML allowed). Drafts (loaded with `?status=all`, which only an admin's key gets), a Preview that renders the body through the public template without saving, the API's own message when it refuses the list (never a silent empty table), a `published_at` field for back-dating a release to its push, and delete behind a confirmation step.
- **`admin/leads.php`** (`/admin/leads`, `/admin/leads/{id}`) — The lead queue (`GET /brewer-lead`, filtered by `status` or `needs_decision`) and one lead in full with its answer form. Rendering shared with the reviews page lives in `classes/helpers/review-ui.php` (required explicitly by the two pages, not from `initialize.php`).

### Structured Data (schema.org)

Inline **microdata** on the catalog pages, always with `https://schema.org/` type URLs (never `http://`):

- **brewer.php** — `Brewery` (page scope) with each taproom as `location` → `Place`/`PostalAddress`; **location.php** — `Brewery` (deliberately: it descends from both Place and LocalBusiness); **beer.php** — `Thing` (page scope), carrying only `name` and `description`, with the brewer as a **top-level** `Brewery` (itemscope, no itemprop).
- **Do not retype beer.php back to `Product`.** It was `Product` until Jul 29 2026, when Search Console flagged every beer page invalid: the Product snippet requires one of `offers`, `review`, or `aggregateRating`, and a reference catalog has no prices, reviews or ratings to give — nor may it invent them (Google requires a real `price` + `priceCurrency`). Nothing was lost by dropping it. `category` and the ABV/IBU `additionalProperty` pairs went with it (all Product-only properties), but those facts are already visible in the rail and card, and the one audience that reliably harvests microdata is bulk structured-data extraction, which `robots.txt` already turns away. The same reasoning applies to any future "let's add Product markup" impulse on list pages.
- All three detail pages annotate the eyebrow crumbs as a `BreadcrumbList` — itemscope without itemprop, so it's a top-level item beside the page entity, and it annotates the visible crumbs rather than restating them in JSON-LD that could drift.
- `itemprop="url"` is reserved for the entity's own website (brewer's site, taproom's site) — never a Catalog.beer detail-page link.
- **brewer-list.php / beer-list.php** — the `.cx-cols` grid is an `ItemList`; each row is a `ListItem` with page-relative `position`, `url` (via `<link>`), and `name`.
- **index.php** — `Organization` + `WebSite` JSON-LD graph (site identity + CC BY 4.0 license), injected via `htmlHead->addJsonLd(array)`; this is the only JSON-LD on the site.

### Error Logging Convention

Errors are identified by error numbers prefixed with `C` (e.g., `C2`, `C5`, `C15`). Each error is logged with a filename reference to the originating file.

### External Integrations

- **Algolia search** — Server-rendered results page at `/search` (`search.php`), the destination for the nav search form. Queries go through `Search.class.php` (cURL to Algolia's multi-query REST endpoint) using `ALGOLIA_APPLICATION_ID` / `ALGOLIA_SEARCH_API_KEY` from `passwords.php` — the search-only key that used to ship to browsers; no client-side Algolia JS remains (the old SiteSearch modal and its CDN assets are gone). Indexing, index settings, and synonyms are managed in the API repo (`generateSearchObject()` methods, `algolia/settings.php`, `algolia/synonyms.php`, `algolia/batch-upload.php`). **Staging queries its own index**: `Search::indexName()` returns `catalog_staging` on staging and `catalog` on production (since 2026-10-29), matching the API's `Algolia::indexName()`; the Algolia application and keys are shared, only the index name differs. **Analytics count visitors, not the server** (since 2026-12-14): every query leaves from this box, and with no token Algolia counts users by IP, so its weekly report showed one user. `multiQuery()` sends `X-Algolia-UserToken` from `Search::userToken()` — an HMAC of the visitor's address (IPv6 cut to its /64) under a key derived from `RECAPTCHA_SECRET_KEY` and the date, so it changes daily and never carries the IP (`privacy.php` says so). The tab-count and disjunctive facet queries in `search.php` send `analytics: false`, so one page load is one analytics search; the main query and the zero-result retry still count. Billing counts every query regardless, about 2.4 per search. Offline test: `php tests/search-user-token.php`.
- **Postmark** — Transactional email via `PostmarkSendEmail.class.php`
- **Google reCAPTCHA v3** — On `create-account.php` (action `signup`) and `contact.php` (action `contact_form`), verified through `formGate()` in `classes/helpers/antispam.php` (see § Form abuse checks). Public site key in `config.php`, `RECAPTCHA_SECRET_KEY` in `passwords.php`. The token is fetched at submit time by `assets/js/recaptcha-form.js` (tokens live two minutes; fetching only on page load failed slow typists).
- **Google Maps JavaScript API** — Maps on brewer / location / brewery-map. `GOOGLE_MAPS_KEY` in **`passwords.php`**; `GOOGLE_MAPS_MAP_ID` (public by design, configures the vector renderer and style in the Cloud Console) in `config.php`. `/map` (`brewery-map.php` + `assets/js/brewery-map.js` + `assets/css/brewery-map.css`, since Dec 2026) is full-screen with one-finger panning on phones, opens on the contiguous US, keeps its view in the URL hash, and shows a tapped pin in a card instead of an InfoWindow. Its search field suggests brewers from the page's own data and looks anything else up with the Maps JS **Geocoder**, which needs the **Geocoding API** enabled on `GOOGLE_MAPS_KEY`; while it isn't, place search says so and brewer search still works. "Near me" asks for location only on tap. The clusterer uses `SuperClusterViewportAlgorithm` — the default clusters the whole world and put ~2,900 markers in the DOM when zoomed in on one city.
- **Google Places API (New)** — Street-field autocomplete on the location forms (`assets/js/address-autocomplete.js`, wired by `addressAutocompleteScripts()`). Separate key, `GOOGLE_PLACES_KEY` in **`passwords.php`**, restricted to Places API (New) **+** Maps JavaScript API — the library loads through the Maps JS bootstrap, so a Places-only restriction 403s the loader. Kept apart from `GOOGLE_MAPS_KEY` because that one is readable on three public pages and Places sessions are far costlier than tile loads; splitting them also means a Places rotation or overage can't take the maps down.

Both Google keys are browser keys: public by nature, HTTP-referrer-restricted, and they live in `passwords.php` only because that's where key material goes — not because they're secret.
- **Fathom Analytics** — Privacy-focused analytics (in head template)
