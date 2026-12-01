#!/usr/bin/env python3
"""Exercise phone backup transfer using public fixture data, never a signing key."""
import base64
import binascii
import hashlib
import os
from pathlib import Path
import sys

from cryptography.exceptions import InvalidTag
import mobile_release_backup as backup

# This public value is intentionally NOT a secret; never use it for real backups.
FIXTURE_PASSWORD = b'PUBLIC-TEST-ONLY-NOT-A-REAL-PASSWORD-1234567890'
FIXTURE = b''.join(hashlib.sha256(f'public-transfer-fixture-{i}'.encode()).digest() for i in range(192))
# Only these fixed categories may be emitted. Never echo input, length, digest,
# exception messages, excerpts, transformed data, or secret-derived metadata.
FAILURES = frozenset({
    'EMPTY_OR_UNAVAILABLE',
    'NON_ASCII',
    'INVALID_BASE64',
    'WRONG_FORMAT',
    'SIZE_MISMATCH',
    'AUTHENTICATION_FAILED',
    'WRONG_FIXTURE',
    'INTERNAL_ERROR',
})


class PhoneTestFailure(Exception):
    pass


def classify_fixture(value):
    """Return a fixed category (or None), without returning or logging input."""
    if not value or not value.strip():
        return 'EMPTY_OR_UNAVAILABLE'
    try:
        encoded = value.encode('ascii').strip()
    except UnicodeEncodeError:
        return 'NON_ASCII'
    if len(encoded) > backup.MAX_BACKUP + 1024:
        return 'SIZE_MISMATCH'
    try:
        raw = base64.b64decode(encoded, validate=True)
    except (binascii.Error, ValueError):
        # Invalid alphabet, internal whitespace, bad padding or partial copy.
        return 'INVALID_BASE64'
    if not raw.startswith(backup.MAGIC):
        return 'WRONG_FORMAT'
    # This known public fixture always has the same plaintext size and backup
    # layout. A different size can be truncation, extra content or another file;
    # the program cannot distinguish those possibilities reliably.
    expected_size = len(backup.MAGIC) + 16 + 12 + len(FIXTURE) + 16
    if len(raw) != expected_size:
        return 'SIZE_MISMATCH'
    try:
        decrypted = backup.decrypt(encoded, FIXTURE_PASSWORD)
    except InvalidTag:
        # Authentication failure can mean altered or wrong data, not uniquely
        # "wrong password" or "truncation".
        return 'AUTHENTICATION_FAILED'
    except Exception:
        return 'INTERNAL_ERROR'
    return None if decrypted == FIXTURE else 'WRONG_FIXTURE'


def main():
    if len(sys.argv) != 2:
        raise PhoneTestFailure('INTERNAL_ERROR')
    if sys.argv[1] == 'make':
        destination = Path(os.environ['RUNNER_TEMP']) / 'maha-PUBLIC-PHONE-TEST.txt'
        destination.write_bytes(backup.encrypt(FIXTURE, FIXTURE_PASSWORD))
        print('Created public phone-transfer test file; it contains NO signing key or private information.')
    elif sys.argv[1] == 'verify':
        result = classify_fixture(os.environ.get('ANDROID_PHONE_TRANSFER_TEST', ''))
        if result is not None:
            raise PhoneTestFailure(result)
        print('Phone-submitted public test file restored successfully. This is NOT a real keystore restore.')
    else:
        raise PhoneTestFailure('INTERNAL_ERROR')


if __name__ == '__main__':
    try:
        main()
    except PhoneTestFailure as error:
        code = error.args[0] if error.args and error.args[0] in FAILURES else 'INTERNAL_ERROR'
        # Annotations are visible even where Actions logs cannot be downloaded.
        print(f'::error title=Phone transfer diagnostic::{code}', file=sys.stderr)
        sys.exit(1)
    except Exception:
        print('::error title=Phone transfer diagnostic::INTERNAL_ERROR', file=sys.stderr)
        sys.exit(1)
