import 'server-only';
import { createHash } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';

import { ANDROID_PACKAGE_NAME, APK_MAX_BYTES } from './types';

/**
 * Minimal, dependency-free APK inspection.
 *
 * A release upload is a ZIP container with three security-relevant facts:
 *   1. it really is an APK (manifest + dex + a signature), not a renamed file;
 *   2. its package name and version are the ones the admin claims, so a
 *      different app or an older build cannot be published as Maha Bazar;
 *   3. its bytes have one SHA-256, computed server-side, which every client
 *      must reproduce before the package installer is opened.
 *
 * This is deliberately NOT a signature verifier: Android's own PackageManager
 * does that on-device (see `ApkInstallVerifier.kt`), and the server never
 * handles a private key. The server only refuses unsigned/structurally invalid
 * containers and records the checksum.
 */

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_DIRECTORY_SIGNATURE = 0x02014b50;
const LOCAL_FILE_SIGNATURE = 0x04034b50;
const APK_SIGNING_BLOCK_MAGIC = Buffer.from('APK Sig Block 42', 'ascii');

const RES_XML_TYPE = 0x0003;
const RES_STRING_POOL_TYPE = 0x0001;
const RES_XML_RESOURCE_MAP_TYPE = 0x0180;
const RES_XML_START_ELEMENT_TYPE = 0x0102;

const ANDROID_VERSION_CODE_ATTR = 0x0101021b;
const ANDROID_VERSION_NAME_ATTR = 0x0101021c;
const ANDROID_MIN_SDK_ATTR = 0x0101020c;

export interface ApkInspectionOk {
  ok: true;
  sizeBytes: number;
  sha256: string;
  packageName: string;
  versionCode: number;
  versionName: string;
  minSdk: number | null;
  entries: number;
  hasV2OrV3Signature: boolean;
  /** SHA-256 of the APK's single signing certificate (lowercase hex). */
  signingCertificateSha256: string;
}

export interface ApkInspectionFailure {
  ok: false;
  error: string;
}

export type ApkInspection = ApkInspectionOk | ApkInspectionFailure;

interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

function findEndOfCentralDirectory(bytes: Buffer): number {
  // EOCD is 22 bytes plus a comment of at most 65,535 bytes.
  const earliest = Math.max(0, bytes.length - 22 - 0xffff);
  for (let offset = bytes.length - 22; offset >= earliest; offset -= 1) {
    if (bytes.readUInt32LE(offset) !== EOCD_SIGNATURE) continue;
    // A ZIP comment can itself contain the EOCD magic. Accept only the record
    // whose declared comment ends exactly at EOF.
    const commentLength = bytes.readUInt16LE(offset + 20);
    if (offset + 22 + commentLength === bytes.length) return offset;
  }
  return -1;
}

function parseCentralDirectory(bytes: Buffer): { entries: ZipEntry[]; centralDirectoryOffset: number } {
  const eocd = findEndOfCentralDirectory(bytes);
  if (eocd < 0) throw new Error('The file is not a valid APK/ZIP archive.');

  const entryCount = bytes.readUInt16LE(eocd + 10);
  const centralDirectorySize = bytes.readUInt32LE(eocd + 12);
  const centralDirectoryOffset = bytes.readUInt32LE(eocd + 16);
  if (entryCount === 0xffff || centralDirectoryOffset === 0xffffffff || centralDirectorySize === 0xffffffff) {
    throw new Error('ZIP64 APKs are not supported by the release validator.');
  }
  if (centralDirectoryOffset + centralDirectorySize > bytes.length) {
    throw new Error('The APK central directory is truncated.');
  }

  const entries: ZipEntry[] = [];
  let cursor = centralDirectoryOffset;
  for (let index = 0; index < entryCount; index += 1) {
    if (cursor + 46 > bytes.length || bytes.readUInt32LE(cursor) !== CENTRAL_DIRECTORY_SIGNATURE) {
      throw new Error('The APK central directory is malformed.');
    }
    const method = bytes.readUInt16LE(cursor + 10);
    const compressedSize = bytes.readUInt32LE(cursor + 20);
    const uncompressedSize = bytes.readUInt32LE(cursor + 24);
    const nameLength = bytes.readUInt16LE(cursor + 28);
    const extraLength = bytes.readUInt16LE(cursor + 30);
    const commentLength = bytes.readUInt16LE(cursor + 32);
    const localHeaderOffset = bytes.readUInt32LE(cursor + 42);
    const nameStart = cursor + 46;
    const nameEnd = nameStart + nameLength;
    if (nameEnd > bytes.length) throw new Error('The APK contains a truncated entry name.');
    const name = bytes.subarray(nameStart, nameEnd).toString('utf8');
    if (name.startsWith('/') || name.split('/').includes('..')) {
      throw new Error('The APK contains an unsafe entry path.');
    }
    entries.push({ name, method, compressedSize, uncompressedSize, localHeaderOffset });
    cursor = nameEnd + extraLength + commentLength;
  }
  return { entries, centralDirectoryOffset };
}

function readEntry(bytes: Buffer, entry: ZipEntry): Buffer {
  const offset = entry.localHeaderOffset;
  if (offset + 30 > bytes.length || bytes.readUInt32LE(offset) !== LOCAL_FILE_SIGNATURE) {
    throw new Error(`The APK entry ${entry.name} has an invalid local header.`);
  }
  const nameLength = bytes.readUInt16LE(offset + 26);
  const extraLength = bytes.readUInt16LE(offset + 28);
  const dataStart = offset + 30 + nameLength + extraLength;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > bytes.length) throw new Error(`The APK entry ${entry.name} is truncated.`);
  const data = bytes.subarray(dataStart, dataEnd);
  if (entry.method === 0) return data;
  if (entry.method === 8) return inflateRawSync(data);
  throw new Error(`The APK entry ${entry.name} uses unsupported compression.`);
}

function decodeLength8(bytes: Buffer, offset: number): { length: number; bytes: number } {
  const first = bytes[offset]!;
  if ((first & 0x80) !== 0) {
    return { length: ((first & 0x7f) << 8) | bytes[offset + 1]!, bytes: 2 };
  }
  return { length: first, bytes: 1 };
}

function decodeLength16(bytes: Buffer, offset: number): { length: number; bytes: number } {
  const first = bytes.readUInt16LE(offset);
  if ((first & 0x8000) !== 0) {
    return { length: ((first & 0x7fff) << 16) | bytes.readUInt16LE(offset + 2), bytes: 4 };
  }
  return { length: first, bytes: 2 };
}

function parseStringPool(bytes: Buffer, chunkOffset: number): string[] {
  const stringCount = bytes.readUInt32LE(chunkOffset + 8);
  const flags = bytes.readUInt32LE(chunkOffset + 16);
  const stringsStart = bytes.readUInt32LE(chunkOffset + 20);
  const isUtf8 = (flags & 0x00000100) !== 0;
  const offsetsStart = chunkOffset + 28;
  const strings: string[] = [];

  for (let index = 0; index < stringCount; index += 1) {
    const relative = bytes.readUInt32LE(offsetsStart + index * 4);
    let cursor = chunkOffset + stringsStart + relative;
    if (cursor >= bytes.length) {
      strings.push('');
      continue;
    }
    if (isUtf8) {
      const chars = decodeLength8(bytes, cursor);
      cursor += chars.bytes;
      const bytesLength = decodeLength8(bytes, cursor);
      cursor += bytesLength.bytes;
      strings.push(bytes.subarray(cursor, cursor + bytesLength.length).toString('utf8'));
    } else {
      const chars = decodeLength16(bytes, cursor);
      cursor += chars.bytes;
      const byteLength = chars.length * 2;
      strings.push(bytes.subarray(cursor, cursor + byteLength).toString('utf16le'));
    }
  }
  return strings;
}

interface BinaryXmlFacts {
  packageName: string | null;
  versionCode: number | null;
  versionName: string | null;
  minSdk: number | null;
}

function parseBinaryXml(bytes: Buffer): BinaryXmlFacts {
  if (bytes.length < 8 || bytes.readUInt16LE(0) !== RES_XML_TYPE) {
    throw new Error('AndroidManifest.xml is not binary XML.');
  }
  const facts: BinaryXmlFacts = { packageName: null, versionCode: null, versionName: null, minSdk: null };
  let strings: string[] = [];
  let resourceMap: number[] = [];
  let cursor = bytes.readUInt16LE(2);

  const stringAt = (index: number): string | null =>
    index >= 0 && index < strings.length ? strings[index]! : null;

  while (cursor + 8 <= bytes.length) {
    const type = bytes.readUInt16LE(cursor);
    const headerSize = bytes.readUInt16LE(cursor + 2);
    const chunkSize = bytes.readUInt32LE(cursor + 4);
    if (chunkSize < 8 || cursor + chunkSize > bytes.length) break;

    if (type === RES_STRING_POOL_TYPE) {
      strings = parseStringPool(bytes, cursor);
    } else if (type === RES_XML_RESOURCE_MAP_TYPE) {
      const count = Math.floor((chunkSize - headerSize) / 4);
      resourceMap = [];
      for (let index = 0; index < count; index += 1) {
        resourceMap.push(bytes.readUInt32LE(cursor + headerSize + index * 4));
      }
    } else if (type === RES_XML_START_ELEMENT_TYPE) {
      const attributeStart = bytes.readUInt16LE(cursor + headerSize + 8);
      const attributeSize = bytes.readUInt16LE(cursor + headerSize + 10);
      const attributeCount = bytes.readUInt16LE(cursor + headerSize + 12);
      const elementNameIndex = bytes.readUInt32LE(cursor + 20);
      const elementName = stringAt(elementNameIndex);
      const attributesStart = cursor + headerSize + attributeStart;

      for (let index = 0; index < attributeCount; index += 1) {
        const attribute = attributesStart + index * attributeSize;
        if (attribute + 20 > bytes.length) break;
        const nameIndex = bytes.readUInt32LE(attribute + 4);
        const rawValueIndex = bytes.readUInt32LE(attribute + 8);
        const dataType = bytes[attribute + 15]!;
        const data = bytes.readUInt32LE(attribute + 16);
        const resourceId = nameIndex < resourceMap.length ? resourceMap[nameIndex]! : 0;
        const name = stringAt(nameIndex);

        if (elementName === 'manifest') {
          if (name === 'package') facts.packageName = stringAt(rawValueIndex);
          if (resourceId === ANDROID_VERSION_CODE_ATTR) {
            facts.versionCode = dataType === 0x10 ? data : Number(stringAt(rawValueIndex));
          }
          if (resourceId === ANDROID_VERSION_NAME_ATTR) {
            facts.versionName = stringAt(rawValueIndex);
          }
        } else if (elementName === 'uses-sdk' && resourceId === ANDROID_MIN_SDK_ATTR) {
          facts.minSdk = dataType === 0x10 ? data : Number(stringAt(rawValueIndex));
        }
      }
    }
    cursor += chunkSize;
  }
  return facts;
}


// APK Signature Scheme v2/v3/v3.1 signing-block pair identifiers.
const SIGNATURE_PAIR_IDS = new Set([0x7109871a, 0xf05368c0, 0x1b93ad61]);
const MAX_SAFE_UINT64 = BigInt(Number.MAX_SAFE_INTEGER);

function uint64(bytes: Buffer, offset: number): number | null {
  if (offset < 0 || offset + 8 > bytes.length) return null;
  const value = bytes.readBigUInt64LE(offset);
  if (value > MAX_SAFE_UINT64) return null;
  return Number(value);
}

function lengthPrefixed(bytes: Buffer, offset: number, end: number): { start: number; end: number; next: number } | null {
  if (offset + 4 > end) return null;
  const length = bytes.readUInt32LE(offset);
  const start = offset + 4;
  const fieldEnd = start + length;
  if (fieldEnd > end) return null;
  return { start, end: fieldEnd, next: fieldEnd };
}

/**
 * Extract the X.509 certificate(s) from the APK Signature Scheme v2/v3 signer
 * block. This reads the public certificate only — the server never sees or
 * handles a private key. V2 and v3/v3.1 signers have the same prefix:
 *   signer -> signed data -> digests -> certificates.
 */
function signingBlockCertificates(bytes: Buffer, centralDirectoryOffset: number): Buffer[] {
  const magicOffset = centralDirectoryOffset - APK_SIGNING_BLOCK_MAGIC.length;
  if (magicOffset < 0) return [];
  if (!bytes.subarray(magicOffset, centralDirectoryOffset).equals(APK_SIGNING_BLOCK_MAGIC)) return [];

  const sizeInFooter = uint64(bytes, magicOffset - 8);
  if (sizeInFooter === null || sizeInFooter < 24) return [];
  const blockStart = centralDirectoryOffset - sizeInFooter - 8;
  if (blockStart < 0) return [];
  if (uint64(bytes, blockStart) !== sizeInFooter) return [];

  const certificates: Buffer[] = [];
  const pairsEnd = magicOffset - 8;
  let cursor = blockStart + 8;
  while (cursor + 12 <= pairsEnd) {
    const pairLength = uint64(bytes, cursor);
    if (pairLength === null || pairLength < 4) break;
    const pairStart = cursor + 8;
    const pairEnd = pairStart + pairLength;
    if (pairEnd > pairsEnd) break;
    const id = bytes.readUInt32LE(pairStart);
    if (SIGNATURE_PAIR_IDS.has(id)) {
      certificates.push(...parseSignerCertificates(bytes, pairStart + 4, pairEnd));
    }
    cursor = pairEnd;
  }
  return certificates;
}

function parseSignerCertificates(bytes: Buffer, offset: number, end: number): Buffer[] {
  const signers = lengthPrefixed(bytes, offset, end);
  if (!signers) return [];
  const certificates: Buffer[] = [];
  let cursor = signers.start;
  while (cursor < signers.end) {
    const signer = lengthPrefixed(bytes, cursor, signers.end);
    if (!signer) break;
    const signedData = lengthPrefixed(bytes, signer.start, signer.end);
    if (signedData) {
      const digests = lengthPrefixed(bytes, signedData.start, signedData.end);
      const certs = digests ? lengthPrefixed(bytes, digests.next, signedData.end) : null;
      if (certs) {
        let certCursor = certs.start;
        while (certCursor < certs.end) {
          const certificate = lengthPrefixed(bytes, certCursor, certs.end);
          if (!certificate) break;
          certificates.push(bytes.subarray(certificate.start, certificate.end));
          certCursor = certificate.next;
        }
      }
    }
    cursor = signer.next;
  }
  return certificates;
}

function fail(error: string): ApkInspectionFailure {
  return { ok: false, error };
}

/**
 * Inspect uploaded bytes. `expected` is optional so the public parser can be
 * exercised on its own; release uploads always pass the claimed version.
 */
export function inspectApk(
  input: Uint8Array,
  expected: {
    packageName?: string;
    versionCode?: number;
    versionName?: string;
  } = {},
): ApkInspection {
  const bytes = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  if (bytes.length < 22) return fail('The uploaded file is too small to be an APK.');
  if (bytes.length > APK_MAX_BYTES) return fail('The APK is larger than the 150 MB upload limit.');
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) return fail('The file does not have the APK/ZIP signature.');

  let parsed: { entries: ZipEntry[]; centralDirectoryOffset: number };
  try {
    parsed = parseCentralDirectory(bytes);
  } catch (error) {
    return fail(error instanceof Error ? error.message : 'The APK archive could not be read.');
  }

  const manifestEntry = parsed.entries.find((entry) => entry.name === 'AndroidManifest.xml');
  if (!manifestEntry) return fail('AndroidManifest.xml is missing — this is not an Android APK.');
  if (manifestEntry.uncompressedSize > 16 * 1024 * 1024) {
    return fail('AndroidManifest.xml is unreasonably large.');
  }
  if (!parsed.entries.some((entry) => /^classes[0-9]*\.dex$/.test(entry.name))) {
    return fail('No classes.dex was found — this is not an installable Android application.');
  }

  const hasMetaInfSignature = parsed.entries.some((entry) => /^META-INF\/.+\.SF$/i.test(entry.name))
    && parsed.entries.some((entry) => /^META-INF\/.+\.(RSA|DSA|EC)$/i.test(entry.name));
  const signingBlockOffset = parsed.centralDirectoryOffset - APK_SIGNING_BLOCK_MAGIC.length;
  const hasSigningBlock = signingBlockOffset >= 0
    && bytes.subarray(signingBlockOffset, parsed.centralDirectoryOffset).equals(APK_SIGNING_BLOCK_MAGIC);
  if (!hasMetaInfSignature && !hasSigningBlock) {
    return fail('The APK is not signed. Sign it with the release key before uploading.');
  }
  // Android 7+ installs with APK Signature Scheme v2/v3. Requiring the v2/v3
  // block also lets the server derive the exact public certificate instead of
  // trusting a fingerprint typed into a form.
  if (!hasSigningBlock) {
    return fail('The APK has only a legacy v1 signature. Rebuild it with APK Signature Scheme v2/v3 enabled.');
  }
  const certificates = signingBlockCertificates(bytes, parsed.centralDirectoryOffset);
  // AGP/apksigner normally writes the SAME certificate into both the v2 and
  // v3 (and sometimes v3.1) signer blocks. Dedupe by certificate bytes before
  // enforcing one signing identity; distinct certificates are still rejected.
  const uniqueCertificates = [
    ...new Map(certificates.map((certificate) => [certificate.toString('base64'), certificate])).values(),
  ];
  if (uniqueCertificates.length !== 1) {
    return fail(
      uniqueCertificates.length === 0
        ? 'The APK signing certificate could not be read from the v2/v3 signature block.'
        : 'The APK has multiple signer certificates. Use a single release signing identity.',
    );
  }
  const signingCertificateSha256 = createHash('sha256').update(uniqueCertificates[0]!).digest('hex');

  let manifest: Buffer;
  let facts: BinaryXmlFacts;
  try {
    manifest = readEntry(bytes, manifestEntry);
    facts = parseBinaryXml(manifest);
  } catch (error) {
    return fail(error instanceof Error ? error.message : 'AndroidManifest.xml could not be parsed.');
  }

  const packageName = facts.packageName?.trim();
  if (!packageName) return fail('The APK manifest does not declare a package name.');
  if (packageName !== (expected.packageName ?? ANDROID_PACKAGE_NAME)) {
    return fail(`Package mismatch: expected ${expected.packageName ?? ANDROID_PACKAGE_NAME}, found ${packageName}.`);
  }
  if (facts.versionCode === null || !Number.isSafeInteger(facts.versionCode) || facts.versionCode < 1) {
    return fail('The APK manifest does not declare a valid versionCode.');
  }
  if (!facts.versionName) return fail('The APK manifest does not declare a versionName.');
  if (expected.versionCode !== undefined && facts.versionCode !== expected.versionCode) {
    return fail(`Version code mismatch: the APK is ${facts.versionCode}, but the form says ${expected.versionCode}.`);
  }
  if (expected.versionName !== undefined && facts.versionName !== expected.versionName) {
    return fail(`Version name mismatch: the APK is ${facts.versionName}, but the form says ${expected.versionName}.`);
  }

  return {
    ok: true,
    sizeBytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    packageName,
    versionCode: facts.versionCode,
    versionName: facts.versionName,
    minSdk: facts.minSdk,
    entries: parsed.entries.length,
    hasV2OrV3Signature: hasSigningBlock,
    signingCertificateSha256,
  };
}

/** Convenience used by tests and the upload action. */
export function sha256Hex(input: Uint8Array): string {
  return createHash('sha256').update(Buffer.from(input.buffer, input.byteOffset, input.byteLength)).digest('hex');
}