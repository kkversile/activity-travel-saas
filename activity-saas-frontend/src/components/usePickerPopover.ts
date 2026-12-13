import { useLayoutEffect, type RefObject } from 'react';

export const supportsPickerPopover = typeof HTMLElement !== 'undefined' && typeof HTMLElement.prototype.showPopover === 'function';

export function usePickerPopover(open: boolean, setOpen: (open: boolean) => void, trigger: RefObject<HTMLButtonElement | null>, wrapper: RefObject<HTMLDivElement | null>, panel: RefObject<HTMLDivElement | null>) {
  useLayoutEffect(() => {
    const anchor = trigger.current;
    const popover = panel.current;
    if (!open || !anchor || !popover) return;

    // The top layer keeps this usable inside scrollable tables and dialogs.
    popover.showPopover?.();
    function place() {
      if (!anchor || !popover) return;
      const { left, top, bottom } = anchor.getBoundingClientRect();
      const { offsetWidth, offsetHeight } = popover;
      const gutter = 8;
      const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
      const viewportHeight = document.documentElement.clientHeight || window.innerHeight;
      const below = viewportHeight - bottom - gutter;
      const above = top - gutter;
      const preferredTop = below < offsetHeight && above > below ? top - offsetHeight - gutter : bottom + gutter;
      popover.style.left = Math.max(gutter, Math.min(left, viewportWidth - offsetWidth - gutter)) + 'px';
      popover.style.top = Math.max(gutter, Math.min(preferredTop, viewportHeight - offsetHeight - gutter)) + 'px';
    }

    place();
    const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(place) : undefined;
    resize?.observe(popover);
    popover.focus({ preventScroll: true });
    const dismissOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !wrapper.current?.contains(event.target)) setOpen(false);
    };
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    document.addEventListener('pointerdown', dismissOutside);
    return () => {
      resize?.disconnect();
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      document.removeEventListener('pointerdown', dismissOutside);
      if (popover.isConnected && typeof popover.hidePopover === 'function') popover.hidePopover();
    };
  }, [open, setOpen, trigger, wrapper, panel]);
}
