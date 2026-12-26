<?php
// The whole server side: one page. It never receives budget data; the browser talks to Google directly.
$root = dirname(__DIR__);
$files = glob("$root/schema/migrations/*.json");
sort($files);
$boot = [
    'google' => require is_file("$root/config.php") ? "$root/config.php" : "$root/config.example.php",
    'migrations' => array_map(fn($f) => json_decode(file_get_contents($f), true, 64, JSON_THROW_ON_ERROR), $files),
];
$lang = strncasecmp($_SERVER['HTTP_ACCEPT_LANGUAGE'] ?? '', 'fr', 2) === 0 ? 'fr' : 'en'; // works on PHP 7.4, unlike str_starts_with
$v = fn($f) => "assets/$f?v=" . filemtime(__DIR__ . "/assets/$f");
// The scripts import each other by plain name. This map adds each file's version, so browsers never mix old cached files with new ones.
$map = [];
foreach (glob(__DIR__ . '/assets/js/*.js') as $f) $map['./assets/js/' . basename($f)] = './' . $v('js/' . basename($f));
$nonce = base64_encode(random_bytes(16));

header('Content-Type: text/html; charset=utf-8');
header('Cache-Control: no-cache');
header('Referrer-Policy: no-referrer-when-downgrade'); // Google sign-in needs to know which site is asking
header('X-Content-Type-Options: nosniff');
header("Content-Security-Policy: default-src 'self'; script-src 'self' 'nonce-$nonce' https://accounts.google.com https://apis.google.com; style-src 'self' 'unsafe-inline' https://accounts.google.com; img-src 'self' data: https://*.gstatic.com https://*.googleusercontent.com; connect-src 'self' https://sheets.googleapis.com https://accounts.google.com; frame-src https://accounts.google.com https://docs.google.com; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
?>
<!doctype html>
<html lang="<?= $lang ?>">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#1f5c4e">
<title>Enveloppe</title>
<link rel="icon" href="assets/icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="<?= $v('app.css') ?>">
</head>
<body>
<div id="app"><noscript>This site needs JavaScript. / Ce site a besoin de JavaScript.</noscript></div>
<script type="application/json" id="boot"><?= json_encode($boot, JSON_HEX_TAG | JSON_HEX_AMP | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR) ?></script>
<script type="importmap" nonce="<?= $nonce ?>"><?= json_encode(['imports' => $map], JSON_HEX_TAG | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR) ?></script>
<script type="module" src="<?= $v('js/app.js') ?>"></script>
</body>
</html>
