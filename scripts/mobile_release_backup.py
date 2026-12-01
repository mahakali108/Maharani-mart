#!/usr/bin/env python3
"""Authenticated, portable backup for an owner-controlled Android release key.

No key is created unless the caller invokes `create` with both explicit owner
acknowledgements. The encrypted text is the ONLY file intended for transfer.
"""
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.scrypt import Scrypt

MAGIC = b'MAHA-BAZAR-RELEASE-BACKUP-v1\n'
ALIAS = 'maharani-release'
MAX_BACKUP = 48000


def fail(message):
    raise ValueError(message)


def password():
    value = os.environ.get('ANDROID_RELEASE_BACKUP_PASSPHRASE', '')
    if len(value) < 40 or len(value) > 256 or not value.isascii() or any(c in value for c in '\r\n'):
        fail('Backup passphrase must be 40–256 printable ASCII characters; use a password manager to generate it randomly.')
    if not all(32 <= ord(c) <= 126 for c in value):
        fail('Backup passphrase must contain printable ASCII characters only.')
    return value.encode('ascii')


def key_from_passphrase(passphrase, salt):
    return Scrypt(salt=salt, length=32, n=2**15, r=8, p=1).derive(passphrase)


def encrypt(payload, passphrase):
    salt, nonce = secrets.token_bytes(16), secrets.token_bytes(12)
    ciphertext = AESGCM(key_from_passphrase(passphrase, salt)).encrypt(nonce, payload, MAGIC + salt)
    encoded = base64.b64encode(MAGIC + salt + nonce + ciphertext) + b'\n'
    if len(encoded) > MAX_BACKUP:
        fail('Encrypted backup exceeds the GitHub Actions secret size limit.')
    return encoded


def decrypt(encoded, passphrase):
    if len(encoded) > MAX_BACKUP + 1024:
        fail('Encrypted backup is too large.')
    raw = base64.b64decode(encoded.strip(), validate=True)
    if not raw.startswith(MAGIC) or len(raw) < len(MAGIC) + 16 + 12 + 16:
        fail('Invalid encrypted backup format.')
    pos = len(MAGIC)
    salt, nonce = raw[pos:pos+16], raw[pos+16:pos+28]
    return AESGCM(key_from_passphrase(passphrase, salt)).decrypt(nonce, raw[pos+28:], MAGIC + salt)


def invoke_keytool(*args, key_password):
    env = dict(os.environ, MOBILE_KEY_PASSWORD=key_password)
    result = subprocess.run(['keytool', *args], env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if result.returncode:
        fail('Keytool operation failed; no APK or backup will be published.')
    return result.stdout


def fingerprint(path, key_password):
    der = invoke_keytool('-exportcert', '-alias', ALIAS, '-keystore', str(path),
                         '-storepass:env', 'MOBILE_KEY_PASSWORD', key_password=key_password)
    if not der:
        fail('Certificate could not be read.')
    return hashlib.sha256(der).hexdigest()


def make_private_directory():
    root = Path(os.environ['RUNNER_TEMP']) / 'maha-mobile-signing'
    root.mkdir(mode=0o700, parents=False, exist_ok=False)
    os.chmod(root, 0o700)
    return root


def create():
    if os.environ.get('OWNER_CREATION_CONFIRMATION') != 'CREATE_FIRST_PERMANENT_KEY':
        fail('Owner must explicitly confirm creation of the FIRST permanent signing key.')
    if os.environ.get('ANDROID_RELEASE_ENCRYPTED_BACKUP'):
        fail('A backup secret is already configured; refusing to create another key.')
    if os.environ.get('ANDROID_RELEASE_KEYSTORE_BASE64'):
        fail('An existing release keystore secret is configured; refusing to create another key.')
    if os.environ.get('ANDROID_RELEASE_CERT_SHA256'):
        fail('An approved release certificate is already registered; refusing to create another key.')
    passphrase = password()
    root = make_private_directory()
    path = root / 'release.p12'
    key_password = secrets.token_urlsafe(48)
    invoke_keytool('-genkeypair', '-keystore', str(path), '-storetype', 'PKCS12',
                   '-alias', ALIAS, '-keyalg', 'RSA', '-keysize', '4096', '-validity', '10950',
                   '-dname', 'CN=Maharani Traders, O=Maharani Traders, C=IN',
                   '-storepass:env', 'MOBILE_KEY_PASSWORD', '-keypass:env', 'MOBILE_KEY_PASSWORD',
                   key_password=key_password)
    os.chmod(path, 0o600)
    digest = fingerprint(path, key_password)
    payload = json.dumps({'format': 1, 'alias': ALIAS, 'password': key_password,
                          'keystore': base64.b64encode(path.read_bytes()).decode('ascii'),
                          'certificate_sha256': digest}, separators=(',', ':')).encode()
    encoded = encrypt(payload, passphrase)
    if decrypt(encoded, passphrase) != payload:
        fail('Encrypted backup round trip failed.')
    # Explicit artifact path outside the key directory; never upload the directory.
    output = Path(os.environ['RUNNER_TEMP']) / 'maha-encrypted-backup.txt'
    output.write_bytes(encoded)
    os.chmod(output, 0o600)
    print('Encrypted backup prepared. This is NOT yet a durable owner backup.')
    print('Public certificate SHA-256:', digest)
    print('Owner must save copies, then verify restoration before signing any release.')


def restore():
    encoded = os.environ.get('ANDROID_RELEASE_ENCRYPTED_BACKUP', '').encode('ascii')
    expected = re.sub(r'[:\s]', '', os.environ.get('ANDROID_RELEASE_CERT_SHA256', '')).lower()
    if not re.fullmatch(r'[0-9a-f]{64}', expected):
        fail('An independently approved certificate SHA-256 fingerprint is required.')
    if not encoded:
        fail('Encrypted backup secret is missing.')
    payload = json.loads(decrypt(encoded, password()))
    if payload.get('format') != 1 or payload.get('alias') != ALIAS or payload.get('certificate_sha256') != expected:
        fail('Backup metadata does not match the approved certificate.')
    key_password = payload.get('password', '')
    if not re.fullmatch(r'[A-Za-z0-9_-]{40,100}', key_password):
        fail('Invalid key password in backup.')
    keystore = base64.b64decode(payload['keystore'], validate=True)
    if not 100 <= len(keystore) <= 20000:
        fail('Invalid keystore length.')
    root = make_private_directory()
    path = root / 'release.p12'
    path.write_bytes(keystore)
    os.chmod(path, 0o600)
    if fingerprint(path, key_password) != expected:
        fail('Restored key certificate does not match the approved fingerprint.')
    secret_file = root / 'password'
    secret_file.write_text(key_password)
    os.chmod(secret_file, 0o600)
    # The generated password is not a repository secret; mask it before Gradle.
    print('::add-mask::' + key_password)
    print('Backup decrypted and restored; certificate matches the approved fingerprint.')


if __name__ == '__main__':
    os.umask(0o077)
    try:
        if len(sys.argv) != 2 or sys.argv[1] not in ('create', 'restore'):
            fail('Expected create or restore.')
        {'create': create, 'restore': restore}[sys.argv[1]]()
    except Exception:
        # Crypto, keytool and JSON exceptions may contain sensitive data: never echo them.
        print('Mobile signing setup failed. Check settings, backup and approved fingerprint; no secrets are printed.', file=sys.stderr)
        sys.exit(1)
