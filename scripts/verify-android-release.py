#!/usr/bin/env python3
"""Fail-closed verification of a signed native release APK using Android SDK tools."""
import argparse
import hashlib
import os
from pathlib import Path
import re
import subprocess
import sys
import zipfile


def run(*command):
    result = subprocess.run(command, text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    if result.returncode:
        raise ValueError(f"Command failed: {command[0]}\n{result.stdout}")
    return result.stdout


def require(condition, message):
    if not condition:
        raise ValueError(message)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('apk', type=Path)
    parser.add_argument('--build-tools', type=Path, required=True)
    parser.add_argument('--version-properties', type=Path, default=Path('android/version.properties'))
    args = parser.parse_args()
    expected = re.sub(r'[:\s]', '', os.environ.get('ANDROID_RELEASE_CERT_SHA256', '')).lower()
    require(re.fullmatch(r'[0-9a-f]{64}', expected) is not None,
            'ANDROID_RELEASE_CERT_SHA256 must be the independently verified production certificate SHA-256 fingerprint')
    require(args.apk.is_file(), 'Signed release APK not found')
    aapt = str(args.build_tools / 'aapt')
    signer = str(args.build_tools / 'apksigner')
    zipalign = str(args.build_tools / 'zipalign')
    signature = run(signer, 'verify', '--verbose', '--print-certs', str(args.apk))
    require(re.search(r'^Verifies$', signature, re.M) is not None, 'APK signature did not verify')
    require(re.search(r'^Verified using v2 scheme \(APK Signature Scheme v2\): true$', signature, re.M) is not None,
            'APK Signature Scheme v2 is required')
    require(re.search(r'^Number of signers: 1$', signature, re.M) is not None, 'Expected exactly one signer')
    match = re.search(r'^Signer #1 certificate SHA-256 digest: ([0-9a-fA-F]+)$', signature, re.M)
    require(match is not None and match.group(1).lower() == expected, 'Signer fingerprint does not match the approved release certificate')
    subject = re.search(r'^Signer #1 certificate DN: (.*)$', signature, re.M)
    require(subject is not None, 'Signer certificate subject missing')
    require(re.search(r'(?:^|,)\s*CN\s*=\s*Android Debug\s*(?:,|$)', subject.group(1), re.I) is None,
            'Signer has the Android Debug certificate subject')

    badging = run(aapt, 'dump', 'badging', str(args.apk))
    props = {}
    for line in args.version_properties.read_text().splitlines():
        line = line.strip()
        if line and not line.startswith(('#', '!')) and '=' in line:
            key, value = line.split('=', 1)
            props[key.strip()] = value.strip()
    version = '.'.join(props['VERSION_' + part] for part in ('MAJOR', 'MINOR', 'PATCH'))
    package = re.search(r"^package: name='([^']+)' versionCode='([^']+)' versionName='([^']+)'", badging, re.M)
    require(package is not None, 'Could not read APK identity')
    require(package.groups() == ('com.maharanitraders.app', props['VERSION_CODE'], version), 'APK identity/version mismatch')
    sdk = re.search(r"^targetSdkVersion:'(\d+)'", badging, re.M)
    require(sdk is not None and int(sdk.group(1)) >= 34, 'APK target SDK is below 34 or missing')
    require('application-debuggable' not in badging, 'APK is debuggable')
    manifest = run(aapt, 'dump', 'xmltree', str(args.apk), 'AndroidManifest.xml')
    for line in manifest.splitlines():
        if re.search(r'android:debuggable\(', line):
            require(re.search(r'\(type 0x12\)0x0\s*$', line) is not None,
                    'APK manifest sets android:debuggable or its value cannot be verified')

    # Check the actual archive, rather than the source configuration. If there are
    # no native libraries Android can run the managed code on either bitness.
    with zipfile.ZipFile(args.apk) as apk:
        libs = [n for n in apk.namelist() if re.fullmatch(r'lib/[^/]+/[^/]+\.so', n)]
    abis = {path.split('/')[1] for path in libs}
    known = {'armeabi-v7a', 'arm64-v8a', 'x86', 'x86_64'}
    require(not (abis - known), f'Unexpected native ABI(s): {sorted(abis - known)}')
    for low, high in [('armeabi-v7a', 'arm64-v8a'), ('x86', 'x86_64')]:
        require((low in abis) == (high in abis), f'Native ABI pair is incomplete: {low}/{high}')
        low_libs = {path.split('/')[2] for path in libs if path.split('/')[1] == low}
        high_libs = {path.split('/')[2] for path in libs if path.split('/')[1] == high}
        require(low_libs == high_libs, f'Native libraries differ across {low}/{high}')
    # Android 15+ devices can use 16 KiB pages. Check archive alignment, not
    # ELF segment alignment (the latter still needs separate device testing).
    run(zipalign, '-c', '-P', '16', '-v', '4', str(args.apk))
    sha = hashlib.sha256(args.apk.read_bytes()).hexdigest()
    print('APK:', args.apk)
    print('SHA-256:', sha)
    print('Package:', package.group(1), 'versionCode:', package.group(2), 'versionName:', package.group(3))
    print('Target SDK:', sdk.group(1), 'debuggable: false')
    print('Native ABIs:', ', '.join(sorted(abis)) if abis else 'none (managed code; no bundled native libraries)')
    print('ZIP alignment: passed (16 KiB for uncompressed shared libraries)')
    for line in signature.splitlines():
        if line.startswith(('Verifies', 'Verified using', 'Number of signers', 'Signer #1 certificate DN:', 'Signer #1 certificate SHA-256 digest:')):
            print(line)
    print('Signer matches approved fingerprint; owner must independently confirm it is not a debug key.')


if __name__ == '__main__':
    try:
        main()
    except (ValueError, KeyError, OSError, zipfile.BadZipFile) as exc:
        print(f'RELEASE VERIFICATION FAILED: {exc}', file=sys.stderr)
        sys.exit(1)
