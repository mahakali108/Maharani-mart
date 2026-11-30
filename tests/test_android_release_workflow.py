"""Exercise the workflow's key preparation shell with synthetic non-key data."""
import base64
import os
from pathlib import Path
import re
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
WORKFLOW = (ROOT / '.github/workflows/android-release.yml').read_text()


class ReleaseWorkflowTests(unittest.TestCase):
    def setUp(self):
        block = WORKFLOW.split('      - name: Prepare release key\n', 1)[1]
        block = block.split('      - name: Build release APK only\n', 1)[0]
        script = block.split('        run: |\n', 1)[1]
        self.script = '\n'.join(line[10:] for line in script.splitlines())
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.values = {
            'KEYSTORE_BASE64': base64.b64encode(b'not a signing key').decode(),
            'STORE_PASSWORD': 'fixture', 'KEY_ALIAS': 'fixture',
            'KEY_PASSWORD': 'fixture', 'CERT_SHA256': 'a' * 64,
            'RUNNER_TEMP': self.temp.name,
        }

    def prepare(self):
        return subprocess.run(['bash', '-c', self.script], env=self.values,
                              capture_output=True, text=True)

    def test_all_missing_settings_fail_before_key_write(self):
        for key in ('KEYSTORE_BASE64', 'STORE_PASSWORD', 'KEY_ALIAS', 'KEY_PASSWORD', 'CERT_SHA256'):
            with self.subTest(key=key):
                old = self.values.pop(key)
                result = self.prepare()
                self.values[key] = old
                self.assertNotEqual(result.returncode, 0)
                self.assertIn('Missing required release signing setting', result.stderr)
                self.assertFalse((Path(self.temp.name) / 'maharani-signing/release.keystore').exists())

    def test_invalid_base64_fails(self):
        self.values['KEYSTORE_BASE64'] = '!!!'
        self.assertNotEqual(self.prepare().returncode, 0)

    def test_writes_private_temporary_file(self):
        result = self.prepare()
        self.assertEqual(result.returncode, 0, result.stderr)
        key = Path(self.temp.name) / 'maharani-signing/release.keystore'
        self.assertEqual(key.stat().st_mode & 0o777, 0o600)
        self.assertEqual(key.parent.stat().st_mode & 0o777, 0o700)

    def test_release_only_and_uses_secrets(self):
        for name in ('ANDROID_RELEASE_KEYSTORE_BASE64', 'ANDROID_RELEASE_KEYSTORE_PASSWORD',
                     'ANDROID_RELEASE_KEY_ALIAS', 'ANDROID_RELEASE_KEY_PASSWORD'):
            self.assertIn('${{ secrets.' + name + ' }}', WORKFLOW)
        self.assertIn('${{ vars.ANDROID_RELEASE_CERT_SHA256 }}', WORKFLOW)
        self.assertIn(':app:assembleRelease', WORKFLOW)
        self.assertNotIn('assembleDebug', WORKFLOW)
        self.assertIn('if: always()', WORKFLOW)
        self.assertLess(WORKFLOW.index('name: Verify signed release APK'),
                        WORKFLOW.index('name: Upload verified release APK'))
        self.assertIsNone(re.search(r'^\s+continue-on-error:\s*true', WORKFLOW, re.M))


if __name__ == '__main__':
    unittest.main()
