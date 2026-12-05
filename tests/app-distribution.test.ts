import { createHash, randomUUID } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { inspectApk, sha256Hex } from '@/lib/app-distribution/apk';
import {
  checkCertificateApproval,
  decideUpdate,
  isSafeExternalDownloadUrl,
  isSha256Hex,
  normalizeSha256Fingerprint,
  validateReleaseMetadata,
  type ReleaseMetadataInput,
} from '@/lib/app-distribution/types';

// ---------------------------------------------------------------------------
// Minimal APK fixture builder: real ZIP central directory, binary AXML and a
// v2/v3-shaped signing block. The parser is exercised on the byte format it
// will see in production rather than on a JSON approximation.
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Buffer): number {
  let c = 0xffffffff;
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function u16(value: number): Buffer {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(value);
  return b;
}
function u32(value: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(value >>> 0);
  return b;
}
function u64(value: number): Buffer {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(value));
  return b;
}
function lp(payload: Buffer): Buffer {
  return Buffer.concat([u32(payload.length), payload]);
}

function stringPool(strings: string[]): Buffer {
  const encoded = strings.map((value) => {
    const bytes = Buffer.from(value, 'utf8');
    expect(bytes.length).toBeLessThan(0x80);
    return Buffer.concat([Buffer.from([value.length, bytes.length]), bytes, Buffer.from([0])]);
  });
  const offsets: Buffer[] = [];
  let offset = 0;
  for (const value of encoded) {
    offsets.push(u32(offset));
    offset += value.length;
  }
  const headerSize = 28;
  const stringsStart = headerSize + offsets.length * 4;
  const size = stringsStart + offset;
  return Buffer.concat([
    u16(0x0001),
    u16(headerSize),
    u32(size),
    u32(strings.length),
    u32(0),
    u32(0x100),
    u32(stringsStart),
    u32(0),
    ...offsets,
    ...encoded,
  ]);
}

function attribute(nameIndex: number, rawValue: number, dataType: number, data: number): Buffer {
  return Buffer.concat([
    u32(0xffffffff),
    u32(nameIndex),
    u32(rawValue),
    u16(8),
    Buffer.from([0, dataType]),
    u32(data),
  ]);
}

function startElement(nameIndex: number, attributes: Buffer[], attributeCount: number): Buffer {
  const headerSize = 16;
  const attributeStart = 20;
  const size = headerSize + attributeStart + attributes.length * 20;
  return Buffer.concat([
    u16(0x0102),
    u16(headerSize),
    u32(size),
    u32(1),
    u32(0xffffffff),
    u32(0xffffffff),
    u32(nameIndex),
    u16(attributeStart),
    u16(20),
    u16(attributeCount),
    u16(0),
    u16(0),
    u16(0),
    ...attributes,
  ]);
}

function endElement(nameIndex: number): Buffer {
  return Buffer.concat([
    u16(0x0103),
    u16(16),
    u32(24),
    u32(1),
    u32(0xffffffff),
    u32(0xffffffff),
    u32(nameIndex),
  ]);
}

interface ManifestOptions {
  packageName?: string;
  versionCode?: number;
  versionName?: string;
  minSdk?: number;
}

function binaryManifest(options: ManifestOptions = {}): Buffer {
  const packageName = options.packageName ?? 'com.maharanitraders.app';
  const versionCode = options.versionCode ?? 2;
  const versionName = options.versionName ?? '1.0.1';
  const minSdk = options.minSdk ?? 24;
  const strings = [
    'manifest',
    'package',
    'versionCode',
    'versionName',
    'uses-sdk',
    'minSdkVersion',
    packageName,
    versionName,
  ];
  const pool = stringPool(strings);
  const resourceMap = Buffer.concat([
    u16(0x0180),
    u16(8),
    u32(8 + 6 * 4),
    u32(0),
    u32(0),
    u32(0x0101021b),
    u32(0x0101021c),
    u32(0),
    u32(0x0101020c),
  ]);
  const manifest = startElement(
    0,
    [
      attribute(1, 6, 0x03, 6),
      attribute(2, 0xffffffff, 0x10, versionCode),
      attribute(3, 7, 0x03, 7),
    ],
    3,
  );
  const usesSdk = startElement(4, [attribute(5, 0xffffffff, 0x10, minSdk)], 1);
  const body = Buffer.concat([
    pool,
    resourceMap,
    manifest,
    usesSdk,
    endElement(4),
    endElement(0),
  ]);
  return Buffer.concat([u16(0x0003), u16(8), u32(body.length + 8), body]);
}

interface ZipEntry { name: string; data: Buffer }

function zip(entries: ZipEntry[], signingBlock: Buffer | null): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const checksum = crc32(entry.data);
    const local = Buffer.concat([
      u32(0x04034b50),
      u16(20),
      u16(0x800),
      u16(0),
      u16(0),
      u16(0),
      u32(checksum),
      u32(entry.data.length),
      u32(entry.data.length),
      u16(name.length),
      u16(0),
      name,
      entry.data,
    ]);
    locals.push(local);
    centrals.push(
      Buffer.concat([
        u32(0x02014b50),
        u16(20),
        u16(20),
        u16(0x800),
        u16(0),
        u16(0),
        u16(0),
        u32(checksum),
        u32(entry.data.length),
        u32(entry.data.length),
        u16(name.length),
        u16(0),
        u16(0),
        u16(0),
        u16(0),
        u32(0),
        u32(offset),
        name,
      ]),
    );
    offset += local.length;
  }
  const localBytes = Buffer.concat(locals);
  const centralBytes = Buffer.concat(centrals);
  const block = signingBlock ?? Buffer.alloc(0);
  const centralOffset = localBytes.length + block.length;
  return Buffer.concat([
    localBytes,
    block,
    centralBytes,
    u32(0x06054b50),
    u16(0),
    u16(0),
    u16(entries.length),
    u16(entries.length),
    u32(centralBytes.length),
    u32(centralOffset),
    u16(0),
  ]);
}

function signingBlockWithPairs(pairs: { pairId: number; certificate: Buffer }[]): Buffer {
  const encodedPairs = pairs.map(({ pairId, certificate }) => {
    const certificates = lp(lp(certificate));
    const digests = lp(Buffer.alloc(0));
    const signedData = lp(Buffer.concat([digests, certificates]));
    const signer = lp(Buffer.concat([signedData, lp(Buffer.alloc(0)), lp(Buffer.from([1, 2, 3]))]));
    const value = lp(signer);
    return Buffer.concat([u64(4 + value.length), u32(pairId), value]);
  });
  const size = encodedPairs.reduce((sum, pair) => sum + pair.length, 0) + 24;
  return Buffer.concat([
    u64(size),
    ...encodedPairs,
    u64(size),
    Buffer.from('APK Sig Block 42', 'ascii'),
  ]);
}

function signingBlock(certificate: Buffer, pairId = 0x7109871a): Buffer {
  return signingBlockWithPairs([{ pairId, certificate }]);
}

function makeApk(options: ManifestOptions & { certificate?: Buffer; signed?: boolean; dex?: boolean } = {}): Buffer {
  const entries: ZipEntry[] = [
    { name: 'AndroidManifest.xml', data: binaryManifest(options) },
  ];
  if (options.dex !== false) entries.push({ name: 'classes.dex', data: Buffer.from('dex\n035\0', 'binary') });
  const certificate = options.certificate ?? Buffer.from('maha-bazar-test-certificate');
  return zip(entries, options.signed === false ? null : signingBlock(certificate));
}

const expected = {
  packageName: 'com.maharanitraders.app',
  versionCode: 2,
  versionName: '1.0.1',
};

describe('APK inspection', () => {
  it('accepts a structurally valid signed APK and derives its checksum and certificate', () => {
    const certificate = Buffer.from('release-certificate-der');
    const bytes = makeApk({ certificate });
    const result = inspectApk(bytes, expected);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.packageName).toBe('com.maharanitraders.app');
    expect(result.versionCode).toBe(2);
    expect(result.versionName).toBe('1.0.1');
    expect(result.minSdk).toBe(24);
    expect(result.sizeBytes).toBe(bytes.length);
    expect(result.sha256).toBe(createHash('sha256').update(bytes).digest('hex'));
    expect(result.signingCertificateSha256).toBe(createHash('sha256').update(certificate).digest('hex'));
    expect(result.hasV2OrV3Signature).toBe(true);
  });

  it('changes the checksum when one byte changes', () => {
    const bytes = makeApk();
    const before = sha256Hex(bytes);
    bytes[bytes.length - 30] = bytes[bytes.length - 30]! ^ 0x01;
    expect(sha256Hex(bytes)).not.toBe(before);
  });

  it('rejects a different application id', () => {
    const result = inspectApk(makeApk({ packageName: 'com.attacker.app' }), expected);
    expect(result).toMatchObject({ ok: false });
    if (result.ok) return;
    expect(result.error).toContain('Package mismatch');
  });

  it('rejects a version that disagrees with the form', () => {
    expect(inspectApk(makeApk({ versionCode: 3 }), expected)).toMatchObject({ ok: false });
    expect(inspectApk(makeApk({ versionName: '9.9.9' }), expected)).toMatchObject({ ok: false });
    expect(inspectApk(makeApk({ versionCode: 3 }))).toMatchObject({ ok: true });
  });

  it('rejects non-APK bytes, an unsigned archive and a missing dex', () => {
    expect(inspectApk(new Uint8Array([1, 2, 3]))).toMatchObject({ ok: false });
    const unsigned = inspectApk(makeApk({ signed: false }), expected);
    expect(unsigned).toMatchObject({ ok: false });
    if (!unsigned.ok) expect(unsigned.error).toContain('not signed');
    expect(inspectApk(makeApk({ dex: false }), expected)).toMatchObject({ ok: false });
  });

  it('reads the v3 signing-block pair id too', () => {
    const certificate = Buffer.from('v3-certificate');
    const entries: ZipEntry[] = [
      { name: 'AndroidManifest.xml', data: binaryManifest() },
      { name: 'classes.dex', data: Buffer.from('dex') },
    ];
    const result = inspectApk(zip(entries, signingBlock(certificate, 0xf05368c0)), expected);
    expect(result).toMatchObject({ ok: true });
    if (result.ok) {
      expect(result.signingCertificateSha256).toBe(createHash('sha256').update(certificate).digest('hex'));
    }
  });

  it('accepts the same certificate repeated in v2, v3 and v3.1 blocks', () => {
    const certificate = Buffer.from('same-release-certificate');
    const entries: ZipEntry[] = [
      { name: 'AndroidManifest.xml', data: binaryManifest() },
      { name: 'classes.dex', data: Buffer.from('dex') },
    ];
    const block = signingBlockWithPairs([
      { pairId: 0x7109871a, certificate },
      { pairId: 0xf05368c0, certificate },
      { pairId: 0x1b93ad61, certificate },
    ]);
    const result = inspectApk(zip(entries, block), expected);
    expect(result).toMatchObject({ ok: true });
    if (result.ok) {
      expect(result.signingCertificateSha256).toBe(createHash('sha256').update(certificate).digest('hex'));
    }
  });

  it('rejects two distinct signing certificates even across signature schemes', () => {
    const entries: ZipEntry[] = [
      { name: 'AndroidManifest.xml', data: binaryManifest() },
      { name: 'classes.dex', data: Buffer.from('dex') },
    ];
    const block = signingBlockWithPairs([
      { pairId: 0x7109871a, certificate: Buffer.from('certificate-a') },
      { pairId: 0xf05368c0, certificate: Buffer.from('certificate-b') },
    ]);
    const result = inspectApk(zip(entries, block), expected);
    expect(result).toMatchObject({ ok: false });
    if (!result.ok) expect(result.error).toContain('multiple signer certificates');
  });
});

const metadata: ReleaseMetadataInput = {
  versionName: '1.0.1',
  versionCode: 2,
  releaseTitle: 'Maha Bazar 1.0.1',
  releaseNotes: '- Faster checkout',
  minSupportedVersionCode: 1,
  minSupportedVersionName: '1.0.0',
  updateMode: 'optional',
  signingCertificateSha256: 'a'.repeat(64),
};

describe('release metadata and update policy', () => {
  it('accepts valid metadata and rejects impossible version relationships', () => {
    expect(validateReleaseMetadata(metadata)).toBeNull();
    expect(validateReleaseMetadata({ ...metadata, versionName: '1.0' })).not.toBeNull();
    expect(validateReleaseMetadata({ ...metadata, versionCode: 0 })).not.toBeNull();
    expect(
      validateReleaseMetadata({ ...metadata, minSupportedVersionCode: 3 }),
    ).not.toBeNull();
    expect(validateReleaseMetadata({ ...metadata, releaseTitle: ' ' })).not.toBeNull();
    expect(
      validateReleaseMetadata({ ...metadata, signingCertificateSha256: 'xyz' }),
    ).not.toBeNull();
  });

  it('never offers a downgrade and forces mandatory below minimum supported', () => {
    expect(decideUpdate(2, { versionCode: 2, updateMode: 'optional', minSupportedVersionCode: 1 })).toBeNull();
    expect(decideUpdate(3, { versionCode: 2, updateMode: 'optional', minSupportedVersionCode: 1 })).toBeNull();
    expect(decideUpdate(1, { versionCode: 2, updateMode: 'optional', minSupportedVersionCode: 1 })).toEqual({
      mandatory: false,
      reason: 'new_release',
    });
    expect(decideUpdate(1, { versionCode: 3, updateMode: 'optional', minSupportedVersionCode: 2 })).toEqual({
      mandatory: true,
      reason: 'below_minimum_supported',
    });
    expect(decideUpdate(2, { versionCode: 3, updateMode: 'mandatory', minSupportedVersionCode: 1 })).toEqual({
      mandatory: true,
      reason: 'new_release',
    });
  });

  it('normalizes fingerprints and rejects unsafe external URLs', () => {
    expect(normalizeSha256Fingerprint(`AA:BB:${'cc'.repeat(30)}`)).toBe(`aabb${'cc'.repeat(30)}`);
    expect(normalizeSha256Fingerprint('nope')).toBeNull();
    expect(isSha256Hex('a'.repeat(64))).toBe(true);
    expect(isSafeExternalDownloadUrl('https://downloads.example.com/app.apk')).toBe(true);
    expect(isSafeExternalDownloadUrl('http://downloads.example.com/app.apk')).toBe(false);
    expect(isSafeExternalDownloadUrl('https://127.0.0.1/app.apk')).toBe(false);
    expect(isSafeExternalDownloadUrl('https://[::1]/app.apk')).toBe(false);
    expect(isSafeExternalDownloadUrl('https://user:pass@example.com/app.apk')).toBe(false);
  });

  it('fails closed unless the approved permanent certificate is configured and matched', () => {
    const certificate = 'a'.repeat(64);
    expect(checkCertificateApproval(certificate, certificate)).toBe('approved');
    const formatted = certificate.match(/.{2}/g)!.join(':').toUpperCase();
    expect(checkCertificateApproval(formatted, certificate)).toBe('approved');
    expect(checkCertificateApproval(certificate, `AA:BB:${'cc'.repeat(30)}`)).toBe('mismatch');
    expect(checkCertificateApproval(certificate, undefined)).toBe('missing_configuration');
    expect(checkCertificateApproval(certificate, 'not-a-fingerprint')).toBe('invalid_configuration');
    expect(checkCertificateApproval(null, certificate)).toBe('mismatch');
  });

  it('generates stable test ids for upload tickets', () => {
    expect(randomUUID()).toMatch(/^[0-9a-f-]{36}$/);
  });
});