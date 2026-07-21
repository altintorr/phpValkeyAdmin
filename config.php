<?php

return [
    'host' => getenv('REDIS_HOST') ?: '127.0.0.1',
    'port' => (int) (getenv('REDIS_PORT') ?: 6379),
    'timeout' => (float) (getenv('REDIS_TIMEOUT') ?: 2.0),
    'database' => (int) (getenv('REDIS_DATABASE') ?: 0),
    'auth' => [
        'username' => getenv('REDIS_AUTH_USER') ?: '',
        'password' => getenv('REDIS_AUTH_PASS') ?: '',
    ],
];
