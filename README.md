# phpValkeyAdmin

<p align="center">
  <img src="img/icons/icon-144x144.png" alt="phpValkeyAdmin icon" width="144">
</p>

Minimal, single‑page web editor for Redis and Valkey.

## Philosophy

No frameworks. Plain PHP 8.3+, vanilla JS, Tailwind CSS (local). Designed to stay small and maintainable.

## Features

- Browse keys by database with pattern search
- View values with server‑side pagination (hash, set, list, zset, stream)
- Inline editing for string and hash values
- Add keys of any type (string/hash/list/set/zset/stream), add entries to collections
- Key actions: rename, set TTL (or PERSIST with `-1`), delete, flush DB
- Batch delete with checkboxes
- TTL countdown timer
- Memory usage per key
- Server stats in header: version, memory peak, connected clients, ops/sec
- Multiple database support, persisted DB selection
- Dark mode, font size, configurable pagination (all persisted in localStorage)
- Persisted selected key across page reloads
- Mobile responsive layout (header reordered, stacked panels)
- PWA ready (manifest, service worker, icons)
- Auto‑detect Valkey vs Redis (displays `valkey_version` + `valkey_release_stage` when available)

## Requirements

- PHP 8.3+
- Redis or Valkey server
- PHP Redis extension (`ext-redis`)

### Installing `ext-redis`

**Debian / Ubuntu:**
```bash
sudo apt-get update && sudo apt-get install php-redis
```

**Arch Linux:**
```bash
sudo pacman -S php-redis
```

Then enable the extension in `php.ini`:
```ini
extension=redis
```

## Configuration

All overridable via environment variables:

| Variable            | Default     | Description            |
|---------------------|-------------|------------------------|
| `REDIS_HOST`        | `127.0.0.1` | Redis server host      |
| `REDIS_PORT`        | `6379`      | Redis server port      |
| `REDIS_TIMEOUT`     | `2.0`       | Connection timeout     |
| `REDIS_DATABASE`    | `0`         | Default database       |
| `REDIS_AUTH_USER`   | —           | Login username         |
| `REDIS_AUTH_PASS`   | —           | Login password         |

Set `REDIS_AUTH_USER` and `REDIS_AUTH_PASS` to enable password authentication.
If both are empty (default), authentication is disabled.

### Setting environment variables

**CLI / dev server:**
```bash
REDIS_HOST=192.168.1.50 REDIS_AUTH_USER=admin REDIS_AUTH_PASS=secret php -S localhost:8080
```

**Apache (VirtualHost or `.htaccess`):**
```apache
SetEnv REDIS_HOST 192.168.1.50
SetEnv REDIS_AUTH_USER admin
SetEnv REDIS_AUTH_PASS secret
```

**Nginx + PHP-FPM (`pool.d/www.conf`):**
```ini
env[REDIS_HOST] = 192.168.1.50
env[REDIS_AUTH_USER] = admin
env[REDIS_AUTH_PASS] = secret
```

**Docker Compose:**
```yaml
environment:
  REDIS_HOST: redis
  REDIS_AUTH_USER: admin
  REDIS_AUTH_PASS: secret
```

## Project structure

```
/
├── index.php         API router (JSON) + HTML shell
├── redis.php         RedisClient class (phpredis)
├── config.php        Redis connection from env vars
├── js/app.js         All client logic (vanilla JS)
├── css/tailwind.css  Tailwind build (unused — CDN used instead)
├── manifest.json     PWA manifest
├── sw.js             Service worker
├── favicon.ico
├── img/icons/        PWA icons (48×48 to 512×512)
└── AGENTS.md         AI context documentation
```

## Development

```bash
php -S localhost:8080
```

Then open `http://localhost:8080`.

## API Endpoints

| Action      | Method | Description                        |
|-------------|--------|------------------------------------|
| `databases` | GET    | List databases with key counts     |
| `keys`      | GET    | List keys (pattern, type, count)   |
| `version`   | GET    | Server version, type, stats        |
| `info`      | GET    | Full `INFO` output                 |
| `get`       | GET    | Key value with pagination          |
| `delete`    | POST   | Delete keys (UNLINK)               |
| `set`       | POST   | Set key value / add entry          |
| `ttl`       | POST   | Set TTL or PERSIST                 |
| `rename`    | POST   | Rename key                         |
| `flushdb`   | POST   | Flush current database             |

## Security notes

- **No authentication** — this is an internal tool for trusted networks.
- Pattern length is limited to 128 characters.
- All dynamic values are escaped before rendering (XSS protection).
- `KEYS` command is used (not `SCAN`) — acceptable for small datasets.
