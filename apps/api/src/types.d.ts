declare module 'tar-fs' {
  import type { Readable } from 'node:stream';
  export function pack(dir: string, opts?: { ignore?: (name: string) => boolean }): Readable;
  const _default: { pack: typeof pack };
  export default _default;
}
