#!/usr/bin/env python3
"""Exercise phone backup transfer using public fixture data, never a signing key."""
import hashlib
import os
from pathlib import Path
import sys
import mobile_release_backup as backup

# This public value is intentionally NOT a secret; never use it for real backups.
FIXTURE_PASSWORD = b'PUBLIC-TEST-ONLY-NOT-A-REAL-PASSWORD-1234567890'
FIXTURE = b''.join(hashlib.sha256(f'public-transfer-fixture-{i}'.encode()).digest() for i in range(192))


def main():
    if len(sys.argv) != 2:
        raise ValueError('Expected make or verify')
    if sys.argv[1] == 'make':
        destination = Path(os.environ['RUNNER_TEMP']) / 'maha-PUBLIC-PHONE-TEST.txt'
        destination.write_bytes(backup.encrypt(FIXTURE, FIXTURE_PASSWORD))
        print('Created public phone-transfer test file; it contains NO signing key or private information.')
    elif sys.argv[1] == 'verify':
        test = os.environ.get('ANDROID_PHONE_TRANSFER_TEST', '').encode('ascii')
        if backup.decrypt(test, FIXTURE_PASSWORD) != FIXTURE:
            raise ValueError('Phone transfer did not match public fixture')
        print('Phone-submitted public test file restored successfully. This is NOT a real keystore restore.')
    else:
        raise ValueError('Expected make or verify')


if __name__ == '__main__':
    try:
        main()
    except Exception:
        print('Phone-transfer test failed. No real key was accessed.', file=sys.stderr)
        sys.exit(1)
