<?php
// Roundcube -> mail server inside the compose network. Certificates are checked, never bypassed:
// the server certificate carries the name "mailserver" and is signed by the local test CA.
$ssl = [
    'verify_peer' => true,
    'verify_peer_name' => true,
    'cafile' => '/certs/ca.crt',
    'peer_name' => 'mailserver',
];
$config['imap_conn_options'] = ['ssl' => $ssl];
$config['smtp_conn_options'] = ['ssl' => $ssl];
$config['smtp_user'] = '%u';
$config['smtp_pass'] = '%p';
$config['product_name'] = 'MARSA test webmail';
$config['language'] = 'en_GB';
$config['draft_autosave'] = 0;
