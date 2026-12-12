<?php

ini_set('session.use_strict_mode', '1');
ini_set('session.use_only_cookies', '1');
ini_set('session.cookie_httponly', '1');
ini_set('session.cookie_samesite', 'Lax');
session_start();

require_once __DIR__ . '/redis.php';

$config = require __DIR__ . '/config.php';
$client = new RedisClient($config);

$auth = $config['auth'] ?? [];
$needsAuth = !empty($auth['username']) && !empty($auth['password']);

function jsonError(string $message, int $statusCode = 400): never {
    http_response_code($statusCode);
    header('Content-Type: application/json');
    echo json_encode(['error' => $message]);
    exit;
}

function jsonResponse(callable $fn): never {
    header('Content-Type: application/json');
    try {
        echo json_encode($fn(), JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
    } catch (\Exception $e) {
        http_response_code(500);
        echo json_encode(['error' => $e->getMessage()]);
    }
    exit;
}

$action = $_GET['action'] ?? null;

if ($action === 'login') {
    header('Content-Type: application/json');
    if (!$needsAuth) {
        echo json_encode(['ok' => true]);
        exit;
    }
    $username = $_POST['username'] ?? '';
    $password = $_POST['password'] ?? '';
    if (hash_equals($auth['username'], $username) && hash_equals($auth['password'], $password)) {
        session_regenerate_id(true);
        $_SESSION['authenticated'] = true;
        echo json_encode(['ok' => true]);
    } else {
        http_response_code(401);
        echo json_encode(['error' => 'Invalid credentials']);
    }
    exit;
}

if ($action === 'logout') {
    $_SESSION = [];
    session_destroy();
    header('Content-Type: application/json');
    echo json_encode(['ok' => true]);
    exit;
}

if ($needsAuth && empty($_SESSION['authenticated'])) {
    if ($action) {
        jsonError('Unauthorized', 401);
    }
    ?><!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>phpValkeyAdmin — Login</title>
    <link rel="icon" href="favicon.ico" sizes="any">
    <script src="css/tailwindcss.css"></script>
</head>
<body class="h-screen flex items-center justify-center bg-gray-50 antialiased">
    <div class="w-full max-w-xs mx-4">
        <div class="bg-white border border-gray-200 rounded-lg shadow-sm p-6">
            <div class="flex flex-col items-center mb-6">
                <img src="img/icons/icon-48x48.png" alt="" class="w-12 h-12 mb-2">
                <h1 class="text-sm font-semibold text-gray-700 uppercase tracking-widest">phpValkeyAdmin</h1>
            </div>
            <form id="login-form" class="space-y-3">
                <input type="text" name="username" placeholder="Username" required
                       class="w-full text-sm border border-gray-200 rounded px-3 py-2 text-gray-700 focus:outline-none focus:border-blue-300">
                <input type="password" name="password" placeholder="Password" required
                       class="w-full text-sm border border-gray-200 rounded px-3 py-2 text-gray-700 focus:outline-none focus:border-blue-300">
                <button type="submit"
                        class="w-full text-sm text-white bg-blue-600 hover:bg-blue-700 rounded px-3 py-2 font-medium transition-colors cursor-pointer">Sign in</button>
                <p id="login-error" class="text-xs text-red-500 text-center hidden"></p>
            </form>
        </div>
    </div>
    <script>
    document.getElementById('login-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const err = document.getElementById('login-error');
        err.classList.add('hidden');
        try {
            const res = await fetch('?action=login', { method: 'POST', body: fd });
            const data = await res.json();
            if (data.ok) { window.location.reload(); return; }
            throw new Error(data.error || 'Login failed');
        } catch (x) {
            err.textContent = x.message || 'Connection error';
            err.classList.remove('hidden');
        }
    });
    </script>
</body>
</html>
<?php
    exit;
}

$database = isset($_GET['db']) ? (int) $_GET['db'] : null;

if ($action === 'databases') {
    jsonResponse(fn() => ['databases' => $client->getDatabases()]);
}

if ($action === 'keys') {
    $pattern = $_GET['pattern'] ?? '*';
    if (strlen($pattern) > 128) jsonError('Pattern too long');
    jsonResponse(fn() => $client->getAllKeys($pattern, $database));
}

if ($action === 'version') {
    jsonResponse(function () use ($client) {
        $stats = $client->getServerStats();
        return [
            'version' => $client->getVersion(),
            'type' => $client->getServerType(),
            'release_stage' => $client->getReleaseStage(),
            'used_memory_human' => $client->getUsedMemoryHuman(),
            'server_name' => $client->getServerName(),
            'peak_memory' => $stats['peak_memory'],
            'connected_clients' => $stats['connected_clients'],
            'instantaneous_ops_per_sec' => $stats['instantaneous_ops_per_sec'],
        ];
    });
}

if ($action === 'info') {
    jsonResponse(fn() => $client->getInfo());
}

if ($action === 'get') {
    $key = $_GET['key'] ?? '';
    if ($key === '') jsonError('Missing key parameter');
    jsonResponse(fn() => $client->getKeyValue(
        $key, $database,
        isset($_GET['offset']) ? max(0, (int) $_GET['offset']) : 0,
        isset($_GET['count']) ? max(1, min(1000, (int) $_GET['count'])) : 100,
        $_GET['type'] ?? null,
    ));
}

if ($action === 'delete') {
    $keys = isset($_POST['keys']) ? (array) json_decode($_POST['keys'], true) : [];
    if (empty($keys)) jsonError('Missing keys parameter');
    jsonResponse(fn() => ['deleted' => $client->deleteKeys($keys, $database)]);
}

if ($action === 'set') {
    $key = $_POST['key'] ?? '';
    if ($key === '') jsonError('Missing key parameter');
    jsonResponse(function () use ($client, $key, $database) {
        $client->setKeyValue(
            $key, $_POST['type'] ?? '',
            ($_POST['field'] ?? null) ?: null,
            $_POST['value'] ?? '',
            $database,
            isset($_POST['score']) ? (float) $_POST['score'] : null,
        );
        return ['ok' => true];
    });
}

if ($action === 'ttl') {
    $key = $_POST['key'] ?? '';
    $ttl = isset($_POST['ttl']) ? (int) $_POST['ttl'] : -1;
    if ($key === '') jsonError('Missing key parameter');
    jsonResponse(function () use ($client, $key, $ttl, $database) {
        $client->setTtl($key, $ttl, $database);
        return ['ok' => true];
    });
}

if ($action === 'rename') {
    $key = $_POST['key'] ?? '';
    $newKey = $_POST['newkey'] ?? '';
    if ($key === '' || $newKey === '') jsonError('Missing key or newkey parameter');
    jsonResponse(function () use ($client, $key, $newKey, $database) {
        $client->renameKey($key, $newKey, $database);
        return ['ok' => true];
    });
}

if ($action === 'flushdb') {
    jsonResponse(function () use ($client, $database) {
        $client->flushDb($database);
        return ['ok' => true];
    });
}

?><!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Redis Web Editor</title>
    <link rel="icon" href="favicon.ico" sizes="any">
    <link rel="manifest" href="manifest.json">
    <meta name="theme-color" content="#f8fafc">
    <style>
      @custom-variant dark (&:where(.dark, .dark *));
    </style>
    <script src="https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4"></script>
    <style>
      html.dark {
        color-scheme: dark;
        --color-white: #1e293b;
        --color-gray-50: #1e293b;
        --color-gray-100: #334155;
        --color-gray-200: #475569;
        --color-gray-400: #94a3b8;
        --color-gray-500: #94a3b8;
        --color-gray-600: #e2e8f0;
        --color-gray-700: #e2e8f0;
        --color-gray-800: #e2e8f0;
        --color-blue-50: #1e3a5f;
        --color-blue-100: #1e3a5f;
        --color-blue-300: #3b82f6;
        --color-blue-500: #3b82f6;
        --color-blue-600: #2563eb;
        --color-blue-700: #93c5fd;
        --color-red-50: #451a1a;
        --color-red-200: #7f1d1d;
        --color-red-500: #fca5a5;
        --color-red-600: #fca5a5;
        --color-red-800: #fecaca;
        --color-green-50: #14532d;
        --color-green-100: #14532d;
        --color-green-200: #166534;
        --color-green-600: #86efac;
        --color-green-700: #86efac;
        --color-green-800: #86efac;
        --color-purple-50: #3b0764;
        --color-purple-100: #3b0764;
        --color-purple-600: #d8b4fe;
        --color-purple-700: #d8b4fe;
        --color-orange-50: #431407;
        --color-orange-100: #431407;
        --color-orange-600: #fdba74;
        --color-orange-700: #fdba74;
        --color-teal-50: #134e4a;
        --color-teal-100: #134e4a;
        --color-teal-600: #5eead4;
        --color-teal-700: #5eead4;
        --color-pink-50: #4c0519;
        --color-pink-100: #4c0519;
        --color-pink-600: #f9a8d4;
        --color-pink-700: #f9a8d4;
      }
      html.dark, html.dark body {
        background-color: #0f172a;
      }
      html.dark #key-list {
        background-color: #0f172a;
      }
      html.dark pre {
        background-color: #0f172a;
        border-color: var(--color-gray-200);
        color: var(--color-gray-600);
      }
      html.dark .value-text {
        color: var(--color-gray-600);
      }
      html.dark .key-actions button {
        background-color: var(--color-gray-100);
        color: #cbd5e1;
        border-color: var(--color-gray-200);
      }
      html.dark .key-actions button:hover {
        background-color: var(--color-gray-200);
        color: #f1f5f9;
      }
      html.dark .px-3.py-1 {
        background-color: var(--color-white);
        border-color: var(--color-gray-200);
        color: var(--color-gray-600);
      }
      html.dark #dark-toggle {
        background-color: #475569;
      }
      html.dark #dark-toggle.on {
        background-color: #2563eb;
      }
      #dark-toggle.on {
        background-color: #2563eb;
      }
      #dark-toggle.on span {
        transform: translateX(100%);
      }
    </style>
</head>
<body class="min-h-svh flex flex-col md:h-screen md:flex-row bg-white antialiased">
    <div class="flex flex-col shrink-0 h-svh md:contents">
        <div id="mobile-header" class="md:hidden flex-shrink-0 px-6 py-3 border-b border-gray-200 flex items-center gap-4 relative">
            <div class="flex items-center gap-4 flex-1 min-w-0">
                <span id="mobile-version" class="text-xs text-gray-400 font-semibold cursor-pointer hover:text-gray-600 transition-colors" title="Click for full info">Redis ?</span>
                <span class="text-xs text-gray-300">|</span>
                <span class="text-xs text-gray-400">Mem:</span>
                <span id="mobile-memory" class="text-xs text-gray-400"></span>
            </div>
        </div>
        <aside class="w-full md:w-72 flex-1 min-h-0 md:flex-none border-r-0 md:border-r border-b md:border-b-0 flex flex-col">
            <header class="px-5 py-4 border-b border-gray-200 space-y-3 shrink-0">
                <h1 id="sidebar-title" class="text-xs font-semibold text-gray-400 uppercase tracking-widest flex items-center gap-1.5"><img src="img/icons/icon-48x48.png" alt="" class="w-12 h-12">phpValkeyAdmin</h1>
                <div class="flex items-center gap-2">
                    <svg class="w-3.5 h-3.5 text-gray-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 7v10c0 2.21 3.58 4 8 4s8-1.79 8-4V7M4 7c0 2.21 3.58 4 8 4s8-1.79 8-4M4 7c0-2.21 3.58-4 8-4s8 1.79 8 4"/></svg>
                    <select id="db-select" class="text-sm border border-gray-200 rounded px-2 py-1 bg-white text-gray-700 focus:outline-none focus:border-blue-300 flex-1"></select>
                </div>
                <div class="relative">
                    <svg class="absolute left-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400 pointer-events-none" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-4.35-4.35M11 19a8 8 0 100-16 8 8 0 000 16z"/></svg>
                    <input id="pattern-input" type="text" placeholder="Pattern *" value="*"
                           class="text-sm border border-gray-200 rounded px-2 py-1 pl-8 bg-white text-gray-700 focus:outline-none focus:border-blue-300 w-full" />
                </div>
                <div id="delete-bar" class="hidden flex items-center gap-2">
                    <input type="checkbox" id="select-all-cb" class="accent-blue-500 cursor-pointer">
                    <span id="selected-count" class="text-xs text-gray-400">0 selected</span>
                    <button id="delete-btn" class="text-xs text-red-600 hover:text-red-800 hover:bg-red-50 px-2 py-1 rounded transition-colors cursor-pointer">Delete selected</button>
                </div>
                <div class="flex gap-1.5">
                    <button id="add-key-btn" class="text-xs text-blue-600 hover:text-blue-800 bg-blue-50 hover:bg-blue-100 px-2 py-1 rounded transition-colors flex-1 cursor-pointer">+ Add Key</button>
                    <button id="flush-btn" class="text-xs text-red-600 hover:text-red-800 hover:bg-red-50 px-2 py-1 rounded transition-colors flex-1 cursor-pointer">Flush DB</button>
                </div>
                <div id="add-key-form" class="hidden flex flex-col gap-1.5 border border-gray-200 rounded p-2">
                    <input id="add-key-name" type="text" placeholder="Key name" class="text-xs border border-gray-200 rounded px-1 py-0.5 font-mono">
                    <select id="add-key-type" class="text-xs border border-gray-200 rounded px-1 py-0.5">
                        <option value="string">String</option>
                        <option value="hash">Hash</option>
                        <option value="list">List</option>
                        <option value="set">Set</option>
                        <option value="zset">ZSet</option>
                        <option value="geo">GEO</option>
                        <option value="stream">Stream</option>
                    </select>
                    <input id="add-key-field" type="text" placeholder="Field (hash/stream)" class="text-xs border border-gray-200 rounded px-1 py-0.5 font-mono hidden">
                    <input id="add-key-score" type="number" step="any" placeholder="Score (zset)" class="text-xs border border-gray-200 rounded px-1 py-0.5 font-mono hidden">
                    <input id="add-key-lon" type="number" step="any" placeholder="Longitude" class="text-xs border border-gray-200 rounded px-1 py-0.5 font-mono hidden">
                    <input id="add-key-lat" type="number" step="any" placeholder="Latitude" class="text-xs border border-gray-200 rounded px-1 py-0.5 font-mono hidden">
                    <input id="add-key-value" type="text" placeholder="Value" class="text-xs border border-gray-200 rounded px-1 py-0.5 font-mono">
                    <div class="flex gap-1">
                        <button id="add-key-save" class="text-xs text-green-600 hover:text-green-800 bg-green-50 hover:bg-green-100 px-1.5 py-0.5 rounded border border-green-200 cursor-pointer">✓ Add</button>
                        <button id="add-key-cancel" class="text-xs text-gray-500 hover:text-gray-700 bg-gray-50 hover:bg-gray-100 px-1.5 py-0.5 rounded border border-gray-200 cursor-pointer">✕</button>
                    </div>
                </div>
            </header>
            <div id="key-list" class="flex-1 min-h-0 overflow-y-auto"></div>
            <div id="pagination" class="hidden flex-shrink-0 border-t border-gray-200 px-3 py-2 flex items-center gap-1 text-sm">
                <button id="first-btn" class="px-2 py-1 rounded text-gray-500 hover:text-gray-800 hover:bg-gray-100 disabled:opacity-30 disabled:cursor-not-allowed transition-colors text-xs cursor-pointer">≪ First</button>
                <button id="prev-btn" class="px-2 py-1 rounded text-gray-500 hover:text-gray-800 hover:bg-gray-100 disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer">←</button>
                <span id="page-indicator" class="text-gray-400 text-xs flex-1 text-center">Page 1</span>
                <button id="next-btn" class="px-2 py-1 rounded text-gray-500 hover:text-gray-800 hover:bg-gray-100 disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer">→</button>
                <button id="last-btn" class="px-2 py-1 rounded text-gray-500 hover:text-gray-800 hover:bg-gray-100 disabled:opacity-30 disabled:cursor-not-allowed transition-colors text-xs cursor-pointer">Last ≫</button>
            </div>
        </aside>
    </div>
    <main class="flex-1 flex flex-col min-w-0 h-auto md:h-screen">
        <header id="main-header" class="hidden md:flex flex-shrink-0 px-6 py-3 border-b border-gray-200 flex items-center gap-4 relative">
            <div class="flex items-center gap-4 flex-1 min-w-0">
                <span id="redis-version" class="text-xs text-gray-400 font-semibold cursor-pointer hover:text-gray-600 transition-colors" title="Click for full info">Redis ?</span>
                <span class="text-xs text-gray-300">|</span>
                <span class="text-xs text-gray-400">Mem usage :</span>
                <span id="redis-memory" class="text-xs text-gray-400"></span>
                <span class="text-xs text-gray-300 hidden md:inline">|</span>
                <span class="text-xs text-gray-400 hidden md:inline">Peak:</span>
                <span id="mem-peak" class="text-xs text-gray-400 hidden md:inline"></span>
                <span class="text-xs text-gray-300 hidden md:inline">|</span>
                <span class="text-xs text-gray-400 hidden md:inline">Clients:</span>
                <span id="connected-clients" class="text-xs text-gray-400 hidden md:inline"></span>
                <span class="text-xs text-gray-300 hidden md:inline">|</span>
                <span id="ops-per-sec" class="text-xs text-gray-400 hidden md:inline"></span>
            </div>
            <div class="relative">
                <button id="settings-btn" class="text-xs text-gray-400 hover:text-gray-600 transition-colors cursor-pointer px-1" title="Settings">⚙</button>
                <div id="settings-panel" class="hidden absolute right-0 top-full mt-1 w-56 bg-white border border-gray-200 rounded shadow-lg z-50 p-4 text-sm space-y-3">
                    <div>
                        <label class="block text-xs text-gray-500 mb-1">Max keys displayed</label>
                        <input id="max-keys" type="number" min="50" max="5000" step="50" value="500" class="w-full border border-gray-200 rounded px-2 py-1 text-xs focus:outline-none focus:border-blue-300">
                    </div>
                    <div>
                        <label class="block text-xs text-gray-500 mb-1">Max values displayed</label>
                        <input id="max-values" type="number" min="10" max="1000" step="10" value="100" class="w-full border border-gray-200 rounded px-2 py-1 text-xs focus:outline-none focus:border-blue-300">
                    </div>
                    <div>
                        <label class="block text-xs text-gray-500 mb-1">Font size <span id="font-size-label" class="text-gray-400">100%</span></label>
                        <input id="font-size" type="range" min="60" max="150" value="100" class="w-full accent-blue-500">
                    </div>
                    <div class="flex items-center justify-between pt-1">
                        <span class="text-xs text-gray-500">Dark mode</span>
                        <button id="dark-toggle" class="relative w-9 h-5 rounded-full transition-colors duration-200 bg-gray-200 cursor-pointer" role="switch">
                            <span class="absolute inset-y-0 left-0.5 my-auto w-3.5 h-3.5 rounded-full bg-white transition-transform duration-200 shadow-xs"></span>
                        </button>
                    </div>
                    <div class="flex items-center justify-between pt-1">
                        <span class="text-xs text-gray-500">Group keys by prefix</span>
                        <input type="checkbox" id="group-toggle" class="accent-blue-500 cursor-pointer">
                    </div>
<?php if ($needsAuth): ?>
                    <div class="pt-2 border-t border-gray-200">
                        <button id="logout-btn" class="text-xs text-red-600 hover:text-red-800 w-full text-left px-0 py-1 cursor-pointer">Logout</button>
                    </div>
<?php endif; ?>
                </div>
            </div>
        </header>
        <div id="key-detail" class="flex-1 p-6 overflow-y-auto"></div>
    </main>

    <script src="js/app.js"></script>
</body>
</html>
