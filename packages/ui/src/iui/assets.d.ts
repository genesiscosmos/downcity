/** Build-time assets embedded into the browser worker. */
declare module "*.guest" {
  const code: string;
  export default code;
}
declare module "@jitl/quickjs-wasmfile-release-sync/wasm" {
  const bytes: Uint8Array<ArrayBuffer>;
  export default bytes;
}
