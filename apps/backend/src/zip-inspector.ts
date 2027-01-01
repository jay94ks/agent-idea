import { inflateRawSync } from 'node:zlib';

export interface ZipEntryInfo {
  name: string;
  compressionMethod: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

export function inspectZipArchive(buf: Buffer): ZipEntryInfo[] {
  // Search backwards for End of Central Directory signature 0x06054b50
  const minPos = Math.max(0, buf.length - 65_557);
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= minPos; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50 && i + 22 + buf.readUInt16LE(i + 20) === buf.length) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) throw new Error('ZIP end of central directory missing');
  const cdCount = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  if (cdCount > 1000 || buf.readUInt32LE(eocdOffset + 4) !== 0 ||
      buf.readUInt16LE(eocdOffset + 8) !== cdCount || cdOffset + cdSize !== eocdOffset) {
    throw new Error('Invalid or unsupported ZIP central directory');
  }
  const entries: ZipEntryInfo[] = [];
  let pos = cdOffset;
  for (let idx = 0; idx < cdCount; idx++) {
    if (pos + 46 > eocdOffset || buf.readUInt32LE(pos) !== 0x02014b50) {
      throw new Error('Incomplete ZIP central directory');
    }
    const compressionMethod = buf.readUInt16LE(pos + 10);
    const compressedSize = buf.readUInt32LE(pos + 20);
    const uncompressedSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localHeaderOffset = buf.readUInt32LE(pos + 42);
    if (pos + 46 + nameLen + extraLen + commentLen > eocdOffset ||
        localHeaderOffset + 30 > cdOffset || buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error('Invalid ZIP entry');
    }
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    entries.push({ name, compressionMethod, compressedSize, uncompressedSize, localHeaderOffset });
    pos += 46 + nameLen + extraLen + commentLen;
  }
  if (pos !== eocdOffset) throw new Error('ZIP entry count mismatch');
  return entries;
}

export function extractZipEntryPrefix(buf: Buffer, entry: ZipEntryInfo, maxBytes = 4096): Buffer | null {
  const lh = entry.localHeaderOffset;
  if (lh + 30 > buf.length || buf.readUInt32LE(lh) !== 0x04034b50) return null;
  const nameLen = buf.readUInt16LE(lh + 26);
  const extraLen = buf.readUInt16LE(lh + 28);
  const dataStart = lh + 30 + nameLen + extraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataStart > buf.length || dataEnd > buf.length) return null;
  const raw = buf.subarray(dataStart, dataEnd);
  try {
    if (entry.compressionMethod === 0) {
      return raw.subarray(0, maxBytes);
    }
    const maxOutputLength = 16 * 1024 * 1024;
    if (entry.compressionMethod === 8 && entry.uncompressedSize <= maxOutputLength) {
      const data = inflateRawSync(raw, { maxOutputLength });
      return data.length === entry.uncompressedSize ? data.subarray(0, maxBytes) : null;
    }
  } catch {
    return null;
  }
  return null;
}
