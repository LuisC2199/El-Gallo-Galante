// Injected by the public-images integration. No filesystem access on Workers.
declare const __PUBLIC_IMAGES__: Record<string, { width: number; height: number; srcset: string }>;

export function imageProps(src: string, sizes: string) {
  const image = __PUBLIC_IMAGES__[src];
  return image ? { ...image, sizes } : {};
}
