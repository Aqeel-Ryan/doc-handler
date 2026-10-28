// Local test certificate authority and a server certificate for the mail server.
// The server certificate is valid for localhost and 127.0.0.1 (and ::1), plus the names used inside the
// Docker network (mailserver, mail.marsa.local) so the webmail can verify it too.
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { openssl, CERT_DIR } from './lib.mjs';

export function ensureCerts() {
  const ca = path.join(CERT_DIR, 'ca.crt');
  const crt = path.join(CERT_DIR, 'server.crt');
  if (fs.existsSync(ca) && fs.existsSync(crt) && fs.existsSync(path.join(CERT_DIR, 'server.key'))) return false;
  fs.mkdirSync(CERT_DIR, { recursive: true, mode: 0o700 });
  const f = (n) => path.join(CERT_DIR, n);
  fs.writeFileSync(f('ca.ext'), 'basicConstraints=critical,CA:TRUE,pathlen:0\nkeyUsage=critical,keyCertSign,cRLSign\nsubjectKeyIdentifier=hash\n');
  fs.writeFileSync(f('server.ext'), [
    'basicConstraints=critical,CA:FALSE',
    'keyUsage=critical,digitalSignature,keyEncipherment',
    'extendedKeyUsage=serverAuth',
    'subjectAltName=DNS:localhost,DNS:mailserver,DNS:mail.marsa.local,IP:127.0.0.1,IP:::1',
    'subjectKeyIdentifier=hash',
    'authorityKeyIdentifier=keyid',
    '',
  ].join('\n'));
  openssl(['genrsa', '-out', f('ca.key'), '3072']);
  openssl(['req', '-x509', '-new', '-key', f('ca.key'), '-sha256', '-days', '3650', '-subj', '/CN=MARSA local mail test CA', '-extensions', 'v3_ca', '-out', f('ca.crt'), '-config', writeCaConf()]);
  openssl(['genrsa', '-out', f('server.key'), '2048']);
  openssl(['req', '-new', '-key', f('server.key'), '-subj', '/CN=localhost', '-out', f('server.csr')]);
  openssl(['x509', '-req', '-in', f('server.csr'), '-CA', f('ca.crt'), '-CAkey', f('ca.key'), '-CAcreateserial', '-CAserial', f('ca.srl'), '-days', '825', '-sha256', '-extfile', f('server.ext'), '-out', f('server.crt')]);
  fs.chmodSync(f('ca.key'), 0o600);
  fs.chmodSync(f('server.key'), 0o644); // read by the mail server container's user; the folder is git-ignored
  return true;
}

function writeCaConf() {
  const p = path.join(CERT_DIR, 'ca.conf');
  fs.writeFileSync(p, [
    '[req]', 'distinguished_name=dn', 'prompt=no', 'x509_extensions=v3_ca',
    '[dn]', 'CN=MARSA local mail test CA',
    '[v3_ca]', 'basicConstraints=critical,CA:TRUE,pathlen:0', 'keyUsage=critical,keyCertSign,cRLSign', 'subjectKeyIdentifier=hash', '',
  ].join('\n'));
  return p;
}

if (import.meta.url === `file://${process.argv[1]}`) console.log(ensureCerts() ? 'certificates created' : 'certificates already exist');
