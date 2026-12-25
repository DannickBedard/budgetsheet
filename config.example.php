<?php
// The two public values from Google Cloud that let this site offer Google sign-in. README.md explains how to get them.
// Browsers see both, so they are not secrets. Never put a client secret here: this site doesn't use one.
return [
    'clientId' => '', // ends with .apps.googleusercontent.com
    'apiKey' => '',
];
