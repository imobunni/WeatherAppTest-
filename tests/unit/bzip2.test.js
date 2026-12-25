// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { decompress } from '../../vendor/bzip2/bzip2.esm.js';

/**
 * Compress bytes using Python's stdlib bz2 (libbzip2 binding) as ground truth.
 * @param {Uint8Array} bytes
 * @returns {Uint8Array}
 */
function compressWithPython(bytes) {
  const out = execFileSync(
    'python3',
    ['-c', 'import bz2, sys; sys.stdout.buffer.write(bz2.compress(sys.stdin.buffer.read()))'],
    { input: bytes, maxBuffer: 16 * 1024 * 1024 }
  );
  return new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
}

/**
 * Compress bytes using native /usr/bin/bzip2 CLI.
 * @param {Uint8Array} bytes
 * @returns {Uint8Array}
 */
function compressWithCli(bytes) {
  const out = execFileSync('bzip2', ['-c', '-9'], {
    input: bytes,
    maxBuffer: 16 * 1024 * 1024
  });
  return new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
}

describe('vendor/bzip2/bzip2.esm.js', () => {
  it('decompresses empty payload identically to Python bz2 and CLI bzip2', () => {
    const empty = new Uint8Array(0);
    expect(decompress(compressWithPython(empty))).toEqual(empty);
    expect(decompress(compressWithCli(empty))).toEqual(empty);
  });

  it('decompresses UTF-8 ASCII text byte-for-byte', () => {
    const text = new TextEncoder().encode(
      'Hello NEXRAD Archive II KTLX 2026! Split-cut REF & VEL moments.'
    );
    const compressed = compressWithPython(text);
    const result = decompress(compressed);
    expect(result).toBeInstanceOf(Uint8Array);
    expect(result).toEqual(text);
  });

  it('decompresses binary RLE-heavy pattern byte-for-byte (50 KB)', () => {
    const raw = new Uint8Array(50 * 1024);
    for (let i = 0; i < raw.length; i++) {
      if (i < 10_000) {
        raw[i] = 0xaa;
      } else if (i < 25_000) {
        raw[i] = i % 7 === 0 ? 0xff : 0x00;
      } else {
        raw[i] = (i * 31 + 17) & 0xff;
      }
    }
    const compressed = compressWithPython(raw);
    expect(decompress(compressed)).toEqual(raw);
    expect(decompress(compressWithCli(raw))).toEqual(raw);
  });

  it('decompresses >900 KB multi-block stream byte-for-byte', () => {
    const size = 1_150_000;
    const raw = new Uint8Array(size);
    // Deterministic pseudo-random data so bzip2 cannot fit everything into a single 900 KB block
    let seed = 0x12345678;
    for (let i = 0; i < size; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      raw[i] = (seed >>> 24) & 0xff;
    }
    const compressed = compressWithPython(raw);
    const result = decompress(compressed);
    expect(result.length).toBe(size);
    expect(result).toEqual(raw);
  });

  it('decompresses multistream concatenated bzip2 streams when multistream=true', () => {
    const part1 = new TextEncoder().encode('First NEXRAD LDM block ');
    const part2 = new TextEncoder().encode('Second NEXRAD LDM block!');
    const bz1 = compressWithPython(part1);
    const bz2 = compressWithPython(part2);

    const combined = new Uint8Array(bz1.length + bz2.length);
    combined.set(bz1, 0);
    combined.set(bz2, bz1.length);

    const expected = new Uint8Array(part1.length + part2.length);
    expected.set(part1, 0);
    expected.set(part2, part1.length);

    expect(decompress(combined, true)).toEqual(expected);
  });

  it('rejects non-Uint8Array, bad magic, corrupted CRC, and truncated streams cleanly', () => {
    // @ts-expect-error testing runtime input validation
    expect(() => decompress('not-uint8')).toThrow(TypeError);
    expect(() => decompress(new Uint8Array([0x00, 0x01, 0x02, 0x03]))).toThrow(/Not bzip data/);
    expect(() => decompress(new Uint8Array([0x42, 0x5a, 0x68, 0x30]))).toThrow(/level out of range/);

    const sample = new TextEncoder().encode('NEXRAD Level 2 radial payload test data '.repeat(20));
    const valid = compressWithPython(sample);

    // Truncated right after BZh9 header
    expect(() => decompress(valid.subarray(0, 4))).toThrow(/Unexpected input EOF/);
    // Truncated mid-stream
    expect(() => decompress(valid.subarray(0, 10))).toThrow();

    // Flip a bit in the payload / CRC
    const corrupted = valid.slice();
    corrupted[corrupted.length - 5] ^= 0x01;
    expect(() => decompress(corrupted)).toThrow();
  });

  it('enforces maxOutputBytes cap on highly compressed streams and exact boundaries', () => {
    const raw32MiB = Buffer.alloc(32 * 1024 * 1024, 0);
    const bomb = compressWithCli(raw32MiB);

    // Default 16 MiB cap rejects 32 MiB zero bomb with RangeError
    expect(() => decompress(bomb)).toThrow(RangeError);
    // Explicit smaller cap also rejects with RangeError
    expect(() => decompress(bomb, false, { maxOutputBytes: 64 * 1024 })).toThrow(RangeError);
    expect(() => decompress(bomb, { maxOutputBytes: 64 * 1024 })).toThrow(RangeError);

    // Exact boundary: output length === maxOutputBytes succeeds, maxOutputBytes - 1 throws RangeError
    const payload = new Uint8Array(2048).fill(0x5a);
    const compressed = compressWithPython(payload);
    expect(decompress(compressed, false, { maxOutputBytes: 2048 })).toEqual(payload);
    expect(() => decompress(compressed, false, { maxOutputBytes: 2047 })).toThrow(RangeError);

    // Zero limit allows empty stream and rejects non-empty stream
    const emptyCompressed = compressWithPython(new Uint8Array(0));
    expect(decompress(emptyCompressed, false, { maxOutputBytes: 0 })).toEqual(new Uint8Array(0));
    expect(() => decompress(compressed, false, { maxOutputBytes: 0 })).toThrow(RangeError);

    // Invalid maxOutputBytes rejected with RangeError
    expect(() => decompress(emptyCompressed, false, { maxOutputBytes: -1 })).toThrow(RangeError);
    expect(() => decompress(emptyCompressed, false, { maxOutputBytes: Number.NaN })).toThrow(RangeError);
  });
});
