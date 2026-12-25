let receiptEmblemPrefetched = false;

/**
 * Prefetches the @2x borderless Session Lifecycle emblem on Start Live Session hover/focus
 * so SessionLifecycleModal paints with naturalWidth === 240 on frame 1 without adding cold-boot wire cost.
 */
export function prefetchSessionReceiptEmblem(): void {
  if (receiptEmblemPrefetched || typeof window === 'undefined' || typeof Image === 'undefined') {
    return;
  }
  receiptEmblemPrefetched = true;
  const img = new Image();
  img.decoding = 'async';
  img.src = '/plates/session-receipt-emblem.webp';
}
