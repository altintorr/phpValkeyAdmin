<?php

$config = [
    'host'     => '127.0.0.1',
    'port'     => 6379,
    'timeout'  => 2.0,
    'database' => 0,
    'auth'     => [
        'username' => '',
        'password' => '',
    ],
];

$envMap = ['host', 'port', 'timeout', 'database'];
foreach ($envMap as $key) {
    $env = getenv('REDIS_' . strtoupper($key));
    if ($env !== false) {
        $config[$key] = $key === 'port' || $key === 'database' ? (int)$env : $env;
    }
}

foreach (['username', 'password'] as $key) {
    $env = getenv('REDIS_AUTH_' . strtoupper($key));
    if ($env !== false) {
        $config['auth'][$key] = $env;
    }
}

return $config;