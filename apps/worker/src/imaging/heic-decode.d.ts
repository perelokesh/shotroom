// heic-decode ships without types. It decodes the main picture of a HEIC file with libheif (compiled
// to WebAssembly), with the file's rotation already applied.
declare module 'heic-decode' {
  function decode(input: {
    buffer: Buffer | ArrayBuffer | Uint8Array;
  }): Promise<{ width: number; height: number; data: Uint8ClampedArray }>;
  export default decode;
}
