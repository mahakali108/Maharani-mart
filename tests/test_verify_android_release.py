"""Offline fixture tests for the release gate; not a substitute for a real APK."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[1]
FINGERPRINT = 'a' * 64
SIGNATURE = f'''Verifies
Verified using v1 scheme (JAR signing): true
Verified using v2 scheme (APK Signature Scheme v2): true
Number of signers: 1
Signer #1 certificate DN: CN=Maharani Traders, O=Maharani Traders, C=IN
Signer #1 certificate SHA-256 digest: {FINGERPRINT}
'''
BADGING = "package: name='com.maharanitraders.app' versionCode='1' versionName='1.0.0'\ntargetSdkVersion:'36'\n"


class ReleaseGateTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.directory = Path(self.temp.name)
        self.apk = self.directory / 'app-release.apk'
        self.signature = SIGNATURE
        self.badging = BADGING
        self.manifest = 'E: manifest\n  E: application\n'
        self.libs = []
        self.expected = FINGERPRINT

    def verify(self):
        with zipfile.ZipFile(self.apk, 'w') as archive:
            for name in self.libs:
                archive.writestr(name, b'fixture')
        tool = '''#!/usr/bin/env python3
import os, sys
if sys.argv[0].endswith('apksigner'): print(os.environ['FIXTURE_SIGNATURE'])
elif sys.argv[0].endswith('aapt'):
    print(os.environ['FIXTURE_BADGING'] if 'badging' in sys.argv else os.environ['FIXTURE_MANIFEST'])
'''
        for name in ('aapt', 'apksigner', 'zipalign'):
            path = self.directory / name
            path.write_text(tool)
            path.chmod(0o755)
        env = dict(os.environ, ANDROID_RELEASE_CERT_SHA256=self.expected,
                   FIXTURE_SIGNATURE=self.signature, FIXTURE_BADGING=self.badging,
                   FIXTURE_MANIFEST=self.manifest)
        return subprocess.run([sys.executable, str(ROOT / 'scripts/verify-android-release.py'),
                               str(self.apk), '--build-tools', str(self.directory),
                               '--version-properties', str(ROOT / 'android/version.properties')],
                              env=env, capture_output=True, text=True)

    def test_valid_and_no_native_libraries(self):
        result = self.verify()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('Native ABIs: none', result.stdout)
        self.assertIn('SHA-256:', result.stdout)

    def test_reject_wrong_certificate_and_debug_subject(self):
        self.expected = 'b' * 64
        self.assertNotEqual(self.verify().returncode, 0)
        self.expected = FINGERPRINT
        self.signature = SIGNATURE.replace('CN=Maharani Traders', 'CN=Android Debug')
        self.assertNotEqual(self.verify().returncode, 0)

    def test_reject_missing_v2_and_debuggable(self):
        self.signature = SIGNATURE.replace('v2): true', 'v2): false')
        self.assertNotEqual(self.verify().returncode, 0)
        self.signature = SIGNATURE
        self.badging += 'application-debuggable\n'
        self.assertNotEqual(self.verify().returncode, 0)
        self.badging = BADGING
        self.manifest += 'A: android:debuggable(0x0101000f)=(type 0x12)0xffffffff\n'
        self.assertNotEqual(self.verify().returncode, 0)

    def test_reject_identity_sdk_and_abi_mismatch(self):
        self.badging = BADGING.replace("targetSdkVersion:'36'", "targetSdkVersion:'33'")
        self.assertNotEqual(self.verify().returncode, 0)
        self.badging = BADGING.replace('versionCode=\'1\'', 'versionCode=\'2\'')
        self.assertNotEqual(self.verify().returncode, 0)
        self.badging = BADGING
        self.libs = ['lib/arm64-v8a/libone.so']
        self.assertNotEqual(self.verify().returncode, 0)
        self.libs.append('lib/armeabi-v7a/libone.so')
        self.assertEqual(self.verify().returncode, 0)
        self.libs.append('lib/arm64-v8a/libtwo.so')
        self.assertNotEqual(self.verify().returncode, 0)


if __name__ == '__main__':
    unittest.main()
