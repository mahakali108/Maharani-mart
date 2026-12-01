"""Static safety checks for the mobile-only dispatch path."""
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]
CALLER = (ROOT / '.github/workflows/android-apk.yml').read_text()
MOBILE = (ROOT / '.github/workflows/android-mobile-key.yml').read_text()

class WorkflowSafetyTest(unittest.TestCase):
    def test_branch_dispatch_disables_legacy_jobs(self):
        ref = 'refs/heads/arena/1f8a5c02-maharani-mart'
        self.assertIn("if: github.ref == '" + ref + "'", CALLER)
        self.assertEqual(CALLER.count("github.ref != '" + ref + "'"), 3)
        self.assertIn('default: inspect', CALLER)
        self.assertIn('mode: ${{ inputs.mode || \'inspect\' }}', CALLER)
        self.assertNotIn('secrets: inherit', CALLER)

    def test_key_requires_manual_creation_and_backup_gate(self):
        self.assertIn("if: inputs.mode == 'create'", MOBILE)
        self.assertIn('CREATE_FIRST_PERMANENT_KEY', MOBILE)
        self.assertIn('BACKUPS_SAVED_AND_RESTORED', MOBILE)
        self.assertIn('BACKUPS_CONFIRMED', MOBILE)
        self.assertIn('if: always()', MOBILE)
        self.assertNotIn('assembleDebug', MOBILE)
        self.assertIn(':app:assembleRelease', MOBILE)
        self.assertLess(MOBILE.index('name: Verify release APK'), MOBILE.index('name: Upload verified release'))
        self.assertIn('path: ${{ runner.temp }}/maha-encrypted-backup.txt', MOBILE)
        self.assertNotIn('path: ${{ runner.temp }}/maha-mobile-signing', MOBILE)

if __name__ == '__main__':
    unittest.main()
