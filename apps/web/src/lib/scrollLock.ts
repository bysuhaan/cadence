let lockCount = 0;
let restore: (() => void) | undefined;

export function lockPageScroll(): () => void {
  if (lockCount === 0) {
    const { body, documentElement } = document;
    const prevBodyOverflow = body.style.overflow;
    const prevBodyOverscroll = body.style.overscrollBehavior;
    const prevHtmlOverflow = documentElement.style.overflow;
    const prevPaddingRight = body.style.paddingRight;
    const scrollbar = Math.max(0, window.innerWidth - documentElement.clientWidth);
    const padding = Number.parseFloat(getComputedStyle(body).paddingRight) || 0;

    documentElement.style.overflow = 'hidden';
    body.style.overflow = 'hidden';
    body.style.overscrollBehavior = 'none';
    if (scrollbar) body.style.paddingRight = `${padding + scrollbar}px`;

    restore = () => {
      documentElement.style.overflow = prevHtmlOverflow;
      body.style.overflow = prevBodyOverflow;
      body.style.overscrollBehavior = prevBodyOverscroll;
      body.style.paddingRight = prevPaddingRight;
    };
  }
  lockCount++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--lockCount === 0) {
      restore?.();
      restore = undefined;
    }
  };
}
