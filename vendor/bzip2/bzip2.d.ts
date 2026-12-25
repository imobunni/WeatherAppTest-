export interface DecompressOptions {
  maxOutputBytes?: number;
}

export const DEFAULT_MAX_OUTPUT_BYTES: number;

export function decompress(
  input: Uint8Array,
  multistream?: boolean | DecompressOptions,
  options?: DecompressOptions
): Uint8Array;
export default decompress;
