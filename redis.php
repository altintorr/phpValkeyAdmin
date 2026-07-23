<?php

class RedisClient
{
    private ?\Redis $redis = null;

    private array $config;

    public function __construct(array $config)
    {
        $this->config = $config;
    }

    private int $currentDb = 0;

    public function connect(): \Redis
    {
        if ($this->redis !== null) {
            return $this->redis;
        }

        $this->redis = new \Redis();
        $this->redis->connect(
            $this->config['host'],
            $this->config['port'],
            $this->config['timeout'],
        );

        $db = $this->config['database'];
        if ($db) {
            $this->redis->select($db);
            $this->currentDb = $db;
        }

        return $this->redis;
    }

    private function ensureDatabase(?int $database): \Redis
    {
        $redis = $this->connect();
        if ($database !== null && $database !== $this->currentDb) {
            $redis->select($database);
            $this->currentDb = $database;
        }
        return $redis;
    }

    public function getDatabases(): array
    {
        $redis = $this->connect();        try {
            $count = $redis->config('GET', 'databases');
            $total = isset($count['databases']) ? (int) $count['databases'] : 16;
        } catch (\Exception) {
            $total = 16;
        }

        $counts = [];
        try {
            $info = $redis->info('KEYSPACE');
            if (is_array($info)) {
                foreach ($info as $key => $val) {
                    if (preg_match('/^db(\d+)$/', $key, $m)) {
                        $dbId = (int) $m[1];
                        if (preg_match('/keys=(\d+)/', (string) $val, $vm)) {
                            $counts[$dbId] = (int) $vm[1];
                        }
                    }
                }
            }
        } catch (\Exception) {
            // Fall back to zero counts
        }

        $result = [];
        for ($i = 0; $i < $total; $i++) {
            $result[] = [
                'id' => $i,
                'count' => $counts[$i] ?? 0,
            ];
        }

        return $result;
    }

    public function selectDatabase(int $database): void
    {
        $redis = $this->connect();
        $redis->select($database);
        $this->currentDb = $database;
    }

    public function getAllKeys(string $pattern = '*', ?int $database = null): array
    {
        $redis = $this->ensureDatabase($database);

        $keys = $redis->keys($pattern);

        if ($keys === false || !$keys) {
            return ['keys' => [], 'total' => 0];
        }

        sort($keys);

        $redis->pipeline();
        foreach ($keys as $k) {
            $redis->type($k);
        }
        $types = $redis->exec();

        $redis->pipeline();
        foreach ($keys as $i => $k) {
            match ($types[$i] ?? 0) {
                \Redis::REDIS_STRING => $redis->strLen($k),
                \Redis::REDIS_LIST => $redis->lLen($k),
                \Redis::REDIS_SET => $redis->sCard($k),
                \Redis::REDIS_HASH => $redis->hLen($k),
                \Redis::REDIS_ZSET => $redis->zCard($k),
                \Redis::REDIS_STREAM => $redis->xLen($k),
                default => $redis->exists($k),
            };
        }
        $sizes = $redis->exec();

        $items = [];
        foreach ($keys as $i => $k) {
            $items[] = [
                'name' => $k,
                'type' => $this->typeName($types[$i] ?? 0),
                'count' => $sizes[$i] ?? null,
            ];
        }

        return ['keys' => $items, 'total' => count($items)];
    }

    public function getKeyValue(string $key, ?int $database = null, int $offset = 0, int $count = 100): array
    {
        $redis = $this->ensureDatabase($database);

        $type = $redis->type($key);
        $ttl = $redis->ttl($key);

        $value = null;
        $total = null;
        $displayType = null;

        switch ($type) {
            case \Redis::REDIS_STRING:
                $value = $redis->get($key);
                // HyperLogLog detection: pfCount() on a non-HLL key throws an exception
                if ($value === null) {
                    try {
                        $count = $redis->pfCount($key);
                        if ($count > 0) {
                            $type = 'hyperloglog';
                            $value = $count;
                        }
                    } catch (\Throwable) {
                        $value = null;
                    }
                }
                break;

            case \Redis::REDIS_LIST:
                $total = $redis->lLen($key);
                $value = $redis->lRange($key, $offset, $offset + $count - 1);
                break;

            case \Redis::REDIS_SET:
                $total = $redis->sCard($key);
                $value = [];
                $cursor = null;
                $skipped = 0;
                do {
                    $result = $redis->sScan($key, $cursor, null, $count);
                    if (!is_array($result)) break;
                    foreach ($result as $member) {
                        if ($skipped < $offset) { $skipped++; continue; }
                        $value[] = $member;
                        if (count($value) >= $count) break 2;
                    }
                } while ($cursor > 0);
                break;

            case \Redis::REDIS_HASH:
                $total = $redis->hLen($key);
                $value = [];
                $cursor = null;
                $skipped = 0;
                do {
                    $result = $redis->hScan($key, $cursor, null, $count);
                    if (!is_array($result)) break;
                    foreach ($result as $field => $v) {
                        if ($skipped < $offset) { $skipped++; continue; }
                        $value[$field] = $v;
                        if (count($value) >= $count) break 2;
                    }
                } while ($cursor > 0);
                break;

            case \Redis::REDIS_ZSET:
                $total = $redis->zCard($key);
                $members = $redis->zRange($key, $offset, $offset + $count - 1, true);
                $geoPositions = $redis->rawCommand('GEOPOS', $key, ...array_keys($members));
                
                $allValid = false;
                if (is_array($geoPositions) && !empty($geoPositions)) {
                    $allValid = true;
                    foreach ($geoPositions as $pos) {
                        if (!is_array($pos) || count($pos) !== 2) {
                            $allValid = false;
                            break;
                        }
                        $lon = (float)$pos[0];
                        $lat = (float)$pos[1];
                        if ($lon < -180 || $lon > 180 || $lat < -90 || $lat > 90) {
                            $allValid = false;
                            break;
                        }
                    }
                }
                
                if ($allValid) {
                    $displayType = 'geo';
                    $value = [];
                    $i = 0;
                    foreach ($members as $member => $score) {
                        $pos = $geoPositions[$i] ?? false;
                        $value[] = [
                            'member' => $member,
                            'score' => $score,
                            'lon' => $pos !== false ? (float)$pos[0] : null,
                            'lat' => $pos !== false ? (float)$pos[1] : null,
                        ];
                        $i++;
                    }
                } else {
                    $value = $members;
                }
                break;

            case \Redis::REDIS_STREAM:
                $total = $redis->xLen($key);
                $value = [];
                if ($total > 0) {
                    $start = '-';
                    $skipped = 0;
                    do {
                        $batch = $redis->xRange($key, $start, '+', $count);
                        if (!is_array($batch) || empty($batch)) break;
                        foreach ($batch as $id => $fields) {
                            if ($skipped < $offset) { $skipped++; continue; }
                            $value[$id] = $fields;
                            if (count($value) >= $count) break 2;
                        }
                        $ids = array_keys($batch);
                        $start = '(' . end($ids);
                    } while (true);
                }
                break;

            default:
                break;
        }

        $result = [
            'key' => $key,
            'type' => $displayType ?? $this->typeName($type),
            'ttl' => $ttl,
            'value' => $value,
            'total' => $total,
            'memory_usage' => $this->getMemoryUsage($key, $redis),
        ];

        return $result;
    }

    private function getMemoryUsage(string $key, \Redis $redis): ?string
    {
        try {
            $bytes = $redis->rawCommand('MEMORY', 'USAGE', $key);
            if ($bytes === false || $bytes === null) return null;
            $bytes = (int) $bytes;
            if ($bytes < 1024) return $bytes . ' B';
            if ($bytes < 1024 * 1024) return round($bytes / 1024, 1) . ' KB';
            return round($bytes / (1024 * 1024), 1) . ' MB';
        } catch (\Exception) {
            return null;
        }
    }

    public function getVersion(): string
    {
        $redis = $this->connect();
        $info = $redis->info('SERVER');
        if (!empty($info['valkey_version'])) {
            return $info['valkey_version'];
        }
        return $info['redis_version'] ?? '?';
    }

    public function getReleaseStage(): ?string
    {
        $redis = $this->connect();
        $info = $redis->info('SERVER');
        if (!empty($info['valkey_release_stage'])) {
            return $info['valkey_release_stage'];
        }
        return $info['redis_version'] ?? null;
    }

    public function getServerType(): string
    {
        $redis = $this->connect();
        $info = $redis->info('SERVER');
        return !empty($info['valkey_version']) ? 'Valkey' : 'Redis';
    }

    public function getServerName(): string
    {
        $redis = $this->connect();
        $info = $redis->info('SERVER');
        return $info['server_name'] ?? '';
    }

    public function getUsedMemoryHuman(): string
    {
        $redis = $this->connect();
        $info = $redis->info('MEMORY');
        return $info['used_memory_human'] ?? '?';
    }

    public function getServerStats(): array
    {
        $redis = $this->connect();
        $info = $redis->info();
        return [
            'peak_memory' => $info['used_memory_peak_human'] ?? '?',
            'connected_clients' => $info['connected_clients'] ?? '?',
            'instantaneous_ops_per_sec' => $info['instantaneous_ops_per_sec'] ?? '?',
        ];
    }

    public function getInfo(): array
    {
        $redis = $this->connect();
        return $redis->info();
    }

    private function typeName(int $type): string
    {
        return match ($type) {
            \Redis::REDIS_STRING => 'string',
            \Redis::REDIS_LIST => 'list',
            \Redis::REDIS_SET => 'set',
            \Redis::REDIS_HASH => 'hash',
            \Redis::REDIS_ZSET => 'zset',
            \Redis::REDIS_STREAM => 'stream',
            'hyperloglog' => 'hyperloglog',
            default => 'unknown',
        };
    }

    public function deleteKeys(array $keys, ?int $database = null): int
    {
        if (empty($keys)) return 0;
        $redis = $this->ensureDatabase($database);

        return $redis->unlink($keys);
    }

    public function setKeyValue(string $key, string $type, ?string $field, string $value, ?int $database, ?float $score = null): void
    {
        $redis = $this->ensureDatabase($database);

        match ($type) {
            'string' => $redis->set($key, $value),
            'hash' => $redis->hSet($key, $field, $value),
            'set' => $redis->sAdd($key, $value),
            'list' => $redis->rPush($key, $value),
            'zset' => $redis->zAdd($key, $score ?? 0, $value),
            'geo' => $redis->geoAdd($key, (float)$lon ?? 0, (float)$lat ?? 0, $value),
            'hyperloglog' => $redis->pfAdd($key, $value),
            'stream' => $redis->xAdd($key, '*', [$field ?? 'data' => $value]),
            default => throw new \InvalidArgumentException('Unsupported type: ' . $type),
        };
    }

    public function setTtl(string $key, int $ttl, ?int $database = null): void
    {
        $redis = $this->ensureDatabase($database);

        if ($ttl < 0) {
            $redis->persist($key);
        } else {
            $redis->expire($key, $ttl);
        }
    }

    public function renameKey(string $key, string $newKey, ?int $database = null): void
    {
        $redis = $this->ensureDatabase($database);

        $redis->rename($key, $newKey);
    }

    public function flushDb(?int $database = null): void
    {
        $redis = $this->ensureDatabase($database);

        $redis->flushDb();
    }
}
