import { execFileSync } from 'node:child_process';
import { X509Certificate, createPrivateKey } from 'node:crypto';
import {
  chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const host = '127.0.0.1';
const directory = join(homedir(), 'Library', 'Application Support', 'Zero Locus', 'https');
const certificatePath = dir => join(dir, 'preview.pem');
const keyPath = dir => join(dir, 'preview-key.pem');
const security = (...args) => execFileSync('/usr/bin/security', args, { stdio: 'inherit' });

// Use a single server certificate. No signing authority or signing key is needed.
export function generatePair(dir) {
  const config = join(dir, 'openssl.cnf');
  writeFileSync(config, `[req]
prompt = no
distinguished_name = name
x509_extensions = server
[name]
CN = Zero Locus local preview
[server]
basicConstraints = critical,CA:FALSE
keyUsage = critical,digitalSignature,keyEncipherment
extendedKeyUsage = serverAuth
subjectAltName = IP:${host}
`, { flag: 'wx', mode: 0o600 });
  try {
    execFileSync(process.platform === 'darwin' ? '/usr/bin/openssl' : 'openssl', [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '90',
      '-config', config, '-keyout', keyPath(dir), '-out', certificatePath(dir),
    ], { stdio: 'pipe' });
    chmodSync(keyPath(dir), 0o600);
    return readPair(dir);
  } finally {
    rmSync(config);
  }
}

function checkDirectory(dir) {
  const stat = lstatSync(dir);
  if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o077))
    throw new Error('Use a private directory owned by the current user for ' + dir);
}

function readPair(dir) {
  checkDirectory(dir);
  for (const path of [keyPath(dir), certificatePath(dir)]) {
    const stat = lstatSync(path);
    const mask = path === certificatePath(dir) ? 0o022 : 0o077;
    if (stat.uid !== process.getuid() || (stat.mode & mask) || !stat.isFile()) {
      throw new Error('Unsafe preview certificate ownership or permissions in ' + dir);
    }
  }
  const cert = readFileSync(certificatePath(dir));
  const key = readFileSync(keyPath(dir));
  const identity = new X509Certificate(cert);
  if (identity.ca || identity.subjectAltName !== 'IP Address:' + host ||
      !identity.checkPrivateKey(createPrivateKey(key)) || !identity.verify(identity.publicKey)) {
    throw new Error('Expected a matching self-signed loopback server certificate.');
  }
  return { cert, key };
}

function requireMac() {
  if (process.platform !== 'darwin' || process.getuid() === 0)
    throw new Error('Run the Keychain launcher as your normal macOS user.');
}

export function forgetPair() {
  requireMac();
  if (!existsSync(certificatePath(directory))) return;
  readPair(directory);
  security('remove-trusted-cert', certificatePath(directory));
  rmSync(keyPath(directory));
  rmSync(certificatePath(directory));
}

export function macPair(trust) {
  requireMac();
  if (!existsSync(certificatePath(directory))) {
    if (!trust) throw new Error('First run requires Keychain approval. Use npm run secure -- --trust');
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    checkDirectory(directory);
    if (existsSync(keyPath(directory))) throw new Error('Incomplete certificate pair in ' + directory);
    const temp = mkdtempSync(join(directory, 'new-'));
    try {
      // Trust only a freshly generated leaf, never a certificate from the checkout.
      generatePair(temp);
      console.log('Approve SSL trust in your login Keychain for the 90-day Zero Locus preview at ' + host);
      security('add-trusted-cert', '-r', 'trustRoot', '-p', 'ssl', '-k',
        join(homedir(), 'Library', 'Keychains', 'login.keychain-db'), certificatePath(temp));
      renameSync(keyPath(temp), keyPath(directory));
      renameSync(certificatePath(temp), certificatePath(directory));
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  }
  const pair = readPair(directory);
  if (Date.parse(new X509Certificate(pair.cert).validTo) <= Date.now())
    throw new Error('Certificate expired. Run npm run secure:forget and then npm run secure -- --trust.');
  // Check the same identity the browser will visit. Never fall back to plain HTTP.
  security('verify-cert', '-q', '-L', '-p', 'ssl', '-n', host, '-c', certificatePath(directory));
  return pair;
}
