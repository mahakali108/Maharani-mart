"""Test backup encryption with random fixture bytes; never create a signing key."""
import os
import contextlib
import io
from pathlib import Path
import subprocess
import tempfile
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import mobile_release_backup as backup
import mobile_backup_phone_test as phone_test
ROOT_SCRIPT = Path(__file__).resolve().parents[1] / 'scripts/mobile_backup_phone_test.py'
from cryptography.exceptions import InvalidTag


class MobileBackupTests(unittest.TestCase):
    def test_encrypt_and_restore_fixture(self):
        plain = b'fixture only, not a signing key'
        first = backup.encrypt(plain, b'A'*50)
        second = backup.encrypt(plain, b'A'*50)
        self.assertNotEqual(first, second)
        self.assertNotIn(plain, first)
        self.assertEqual(backup.decrypt(first, b'A'*50), plain)

    def test_wrong_password_and_tampering_fail(self):
        encoded = backup.encrypt(b'fixture', b'A'*50)
        with self.assertRaises(InvalidTag):
            backup.decrypt(encoded, b'B'*50)
        import base64
        raw = bytearray(base64.b64decode(encoded))
        raw[-1] ^= 1
        with self.assertRaises(InvalidTag):
            backup.decrypt(base64.b64encode(raw), b'A'*50)

    def test_reject_weak_length_and_invalid_format(self):
        with patch.dict(os.environ, {'ANDROID_RELEASE_BACKUP_PASSPHRASE': 'short'}):
            with self.assertRaises(ValueError):
                backup.password()
        with self.assertRaises(Exception):
            backup.decrypt(b'garbage', b'A'*50)

    def test_public_phone_transfer_fixture_is_not_a_key(self):
        with tempfile.TemporaryDirectory() as temp:
            env = {'RUNNER_TEMP': temp}
            with patch.dict(os.environ, env, clear=True), patch.object(sys, 'argv', ['phone', 'make']):
                with contextlib.redirect_stdout(io.StringIO()):
                    phone_test.main()
            fixture = Path(temp, 'maha-PUBLIC-PHONE-TEST.txt').read_text()
            self.assertGreater(len(fixture), 8000)
            with patch.dict(os.environ, {'ANDROID_PHONE_TRANSFER_TEST': fixture}, clear=True), patch.object(sys, 'argv', ['phone', 'verify']):
                with contextlib.redirect_stdout(io.StringIO()):
                    phone_test.main()
            with patch.dict(os.environ, {'ANDROID_PHONE_TRANSFER_TEST': fixture[:-10]}, clear=True), patch.object(sys, 'argv', ['phone', 'verify']):
                with self.assertRaises(Exception):
                    phone_test.main()

    def test_phone_diagnostic_categories_without_secret_output(self):
        import base64
        valid = backup.encrypt(phone_test.FIXTURE, phone_test.FIXTURE_PASSWORD).decode()
        raw = bytearray(base64.b64decode(valid))
        tampered = bytearray(raw)
        tampered[-1] ^= 1
        wrong_plaintext = backup.encrypt(b'X' * len(phone_test.FIXTURE), phone_test.FIXTURE_PASSWORD).decode()
        cases = [
            ('', 'EMPTY_OR_UNAVAILABLE'),
            ('अ', 'NON_ASCII'),
            ('not base64!', 'INVALID_BASE64'),
            (base64.b64encode(b'wrong fixture').decode(), 'WRONG_FORMAT'),
            (base64.b64encode(raw[:-4]).decode(), 'SIZE_MISMATCH'),
            (base64.b64encode(tampered).decode(), 'AUTHENTICATION_FAILED'),
            (wrong_plaintext, 'WRONG_FIXTURE'),
        ]
        for value, expected in cases:
            with self.subTest(category=expected):
                self.assertEqual(phone_test.classify_fixture(value), expected)
                env = dict(os.environ, ANDROID_PHONE_TRANSFER_TEST=value)
                result = subprocess.run(
                    [sys.executable, str(ROOT_SCRIPT), 'verify'],
                    env=env, capture_output=True, text=True,
                )
                self.assertEqual(result.returncode, 1)
                self.assertEqual(result.stdout, '')
                self.assertEqual(result.stderr, f'::error title=Phone transfer diagnostic::{expected}\n')
        self.assertIsNone(phone_test.classify_fixture(valid))

    def test_creation_requires_owner_approval_and_no_existing_key(self):
        for env in ({}, {'OWNER_CREATION_CONFIRMATION':'CREATE_FIRST_PERMANENT_KEY',
                         'ANDROID_RELEASE_ENCRYPTED_BACKUP':'present'},
                    {'OWNER_CREATION_CONFIRMATION':'CREATE_FIRST_PERMANENT_KEY',
                         'ANDROID_RELEASE_KEYSTORE_BASE64':'present'},
                    {'OWNER_CREATION_CONFIRMATION':'CREATE_FIRST_PERMANENT_KEY',
                         'ANDROID_RELEASE_CERT_SHA256':'present'}):
            with patch.dict(os.environ, env, clear=True), patch.object(backup, 'invoke_keytool') as keytool:
                with self.assertRaises(ValueError):
                    backup.create()
                keytool.assert_not_called()

    def test_round_trip_with_keytool_mock_and_owner_fingerprint(self):
        # Exercise creation/restoration without generating an Android key.
        with tempfile.TemporaryDirectory() as temp:
            env = {'RUNNER_TEMP': temp, 'ANDROID_RELEASE_BACKUP_PASSPHRASE': 'A'*50,
                   'OWNER_CREATION_CONFIRMATION': 'CREATE_FIRST_PERMANENT_KEY'}
            def fake_keytool(*args, key_password):
                if '-genkeypair' in args:
                    Path(args[args.index('-keystore') + 1]).write_bytes(b'fixture-' * 50)
                    return b''
                return b'fixture-public-certificate'
            import hashlib
            expected = hashlib.sha256(b'fixture-public-certificate').hexdigest()
            with patch.dict(os.environ, env, clear=True), patch.object(backup, 'invoke_keytool', fake_keytool):
                with contextlib.redirect_stdout(io.StringIO()):
                    backup.create()
                encrypted = Path(temp, 'maha-encrypted-backup.txt').read_text()
                import shutil
                shutil.rmtree(Path(temp, 'maha-mobile-signing'))
                os.environ['ANDROID_RELEASE_ENCRYPTED_BACKUP'] = encrypted
                os.environ['ANDROID_RELEASE_CERT_SHA256'] = expected
                with contextlib.redirect_stdout(io.StringIO()):
                    backup.restore()
                self.assertEqual(Path(temp, 'maha-mobile-signing/release.p12').read_bytes(), b'fixture-' * 50)
                self.assertEqual(Path(temp, 'maha-mobile-signing/password').stat().st_mode & 0o777, 0o600)

    def test_restore_requires_approved_fingerprint(self):
        with patch.dict(os.environ, {'ANDROID_RELEASE_BACKUP_PASSPHRASE':'A'*50,
                                    'ANDROID_RELEASE_ENCRYPTED_BACKUP':'anything'}, clear=True):
            with patch.object(backup, 'invoke_keytool') as keytool:
                with self.assertRaises(ValueError):
                    backup.restore()
                keytool.assert_not_called()

if __name__ == '__main__':
    unittest.main()
