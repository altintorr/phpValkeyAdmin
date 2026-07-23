# phpValkeyAdmin — AI Context

## Overview

Minimal, single‑page Redis (Valkey) web editor: browse keys, view/edit values, manage multiple databases.

No frameworks. Plain PHP 8.3+, vanilla JS, Tailwind CSS (CDN). Designed to stay small and maintainable.

## Architecture

```
index.php        → API router (JSON) + HTML shell
redis.php        → RedisClient class (phpredis)
js/app.js        → All client logic (vanilla JS)
config.php       → Redis connection from env vars
css/tailwind.css → Tailwind build (unused — CDN used instead)
```

## API Endpoints (`?action=`)

| Action      | Method | Params                        | Response                        |
|-------------|--------|-------------------------------|---------------------------------|
| `databases` | GET    | —                             | `{databases: [{id, count}]}`    |
| `keys`      | GET    | `db`, `pattern`               | `{keys: [{name, type, count}], total}` |
| `version`   | GET    | —                             | `{version, used_memory_human, server_name}` |
| `info`      | GET    | —                             | `{...redis INFO sections...}`   |
| `get`       | GET    | `key`, `db`, `offset`, `count`| `{key, type, ttl, value, total}` |
| `delete`    | POST   | `keys` (JSON array)           | `{deleted: int}`                |
| `set`       | POST   | `key`, `type`, `field`, `value`| `{ok: true}`                   |
| `ttl`       | POST   | `key`, `ttl`, `db`             | `{ok: true}`                   |
| `rename`    | POST   | `key`, `newkey`, `db`          | `{ok: true}`                   |

Non‑action requests serve the HTML page.

## Backend (`redis.php`)

**RedisClient** wraps `\Redis` (phpredis). Key methods:

- `getAllKeys(pattern)` — `KEYS` + pipeline `TYPE` + pipeline `STRLEN`/`LLEN`/`SCARD`/`HLEN`/`ZCARD`/`XLEN`. **2 round trips regardless of key count.** Sorted alphabetically client‑side in PHP.
- `getKeyValue(key, db, offset, count)` — Server‑side pagination per type:
  - `string` → `GET`
  - `list` → `LLEN` + `LRANGE offset offset+count-1`
  - `set` → `SCARD` + `SSCAN` with skip/limit
  - `hash` → `HLEN` + `HSCAN` with `null` pattern + skip/limit
  - `zset` → `ZCARD` + `ZRANGE offset offset+count-1 WITHSCORES`
  - `stream` → `XLEN` + `XRANGE` with cursor-based pagination
- `deleteKeys(keys)` → `UNLINK` (non‑blocking)
- `setKeyValue(key, type, field, value)` → `SET` or `HSET`
- `setTtl(key, ttl, db)` → `EXPIRE` (or `PERSIST` if ttl < 0)
- `renameKey(key, newKey, db)` → `RENAME`
- `getInfo()` → `redis->info()` (all sections)
- `getDatabases()` → parses `CONFIG GET databases` + `INFO KEYSPACE`

### Known bugs fixed

- `hScan` with pattern `'*'` returns 0 results → changed to `null` pattern, `$cursor = null`

## Frontend (`js/app.js`)

Single `DOMContentLoaded` IIFE. State variables: `allKeys[]`, `page`, `detailData`, `detailPage`, `selectedKeys` (Set).

### Key interactions

- **DB selector** — dropdown with key counts. Saved to `localStorage['redisAdminDb']`.
- **Pattern filter** — input auto‑wraps with `*…*`. Triggers on Enter/blur.
- **Key list** — client‑side pagination (500/page, configurable). Each row: checkbox, type badge (S/H/L/Z/stream), name + count for collections.
- **Detail panels** — server‑side pagination (100/page). Supports inline editing (✎ → input/textarea → ✓ saves via `?action=set`). Cancel (✕) reverts without server call.
- **Batch delete** — checkboxes → "Delete selected" bar → `confirm()` → `POST ?action=delete` with `UNLINK`.
- **Settings** — ⚙ gear in header: font size (60–150%), max keys/page, max values/page. Persisted in `localStorage`.
- **Redis info** — Click header version text → fetch `?action=info` → renders full `INFO` table in detail panel.

### Pagination

- **Sidebar**: client‑side slice of `allKeys[]` (loaded once). First/Prev/Next/Last buttons.
- **Detail**: server‑side with `offset`/`count`. Reads `data.total` for total pages. Re‑fetches on page change.

### CSS

- Tailwind CSS 4 via CDN (`@tailwindcss/browser@4`)
- Custom classes in code for type badges, detail layouts

## Configuration (`config.php`)

```php
return [
    'host'     => getenv('REDIS_HOST') ?: '127.0.0.1',
    'port'     => (int)(getenv('REDIS_PORT') ?: 6379),
    'timeout'  => (float)(getenv('REDIS_TIMEOUT') ?: 2.0),
    'database' => (int)(getenv('REDIS_DATABASE') ?: 0),
    'auth'     => [
        'username' => getenv('REDIS_AUTH_USER') ?: '',
        'password' => getenv('REDIS_AUTH_PASS') ?: '',
    ],
];
```

All overridable via environment variables. Set `REDIS_AUTH_USER` and `REDIS_AUTH_PASS` to enable session‑based login. When both are empty (default), auth is disabled.

### Auth flow

- `?action=login` (POST, form‑encoded `username`/`password`) — validates credentials, sets `$_SESSION['authenticated']`, returns `{ok: true}` or 401.
- `?action=logout` (POST) — destroys session, returns `{ok: true}`.
- All other actions return 401 JSON when not authenticated.
- Main page request (no `action`) renders a minimal Tailwind login page when not authenticated.
- JS monkey‑patches `window.fetch` to reload on any 401 response — covers mid‑session expiry.
- Logout button appears in settings panel only when auth is enabled.

## Redis data types support

| Type   | Badge | Pagination | Edit support |
|--------|-------|------------|--------------|
| string | S     | N/A        | `SET`        |
| list   | L     | `LRANGE`   | ❌           |
| set    | S     | `SSCAN`    | ❌           |
| hash   | H     | `HSCAN`    | `HSET`       |
| zset   | Z     | `ZRANGE`   | ❌           |
| geo    | G     | `GEOPOS`   | `GEOADD`     |
| hyperloglog | HL | N/A | `PFADD` |
| stream | pink  | `XRANGE`   | ❌           |

## Conventions

- **No comments** in code unless critical
- **No emojis** in UI/user‑facing text
- **English** for UI labels and commit messages (but French accepted in discussions)
- Indentation: 4 spaces (PHP), 2 spaces (JS)
- Edit existing files; avoid creating new files unless required

## Lessions learned / gotchas

- `KEYS` is used (not `SCAN`) — acceptable for small‑scale internal tool; re‑evaluate if dataset grows
- `hScan` with a pattern string (even `'*'`) breaks certain phpredis versions → always pass `null` for "all"
- Pipeline ordering: `TYPE` first, then sizes — essential because size command depends on type
- Stream pagination: `XRANGE` is cursor‑based — use last ID as next `start` prefixed with `(`
- `confim()` is used for dangerous operations (delete) — acceptable UX for internal tool
- `escapeHtml()` trusts innerHTML — sufficient for this use case; no XSS vector since data comes from Redis, not user input
