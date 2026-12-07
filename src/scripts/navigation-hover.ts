// Reference-style character scramble reveal using ANIK identity alphabet.
const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
const links = document.querySelectorAll<HTMLAnchorElement>(
  '.reference-nav a, .studio-header nav a, .curve-more-works, .site-footer a[data-scramble]',
);

links.forEach((link) => {
  const text = [...link.childNodes].find(
    (node) => node.nodeType === Node.TEXT_NODE && Boolean(node.textContent?.trim()),
  );
  if (!text?.textContent) return;
  const original = text.textContent;
  if (!link.hasAttribute('aria-label')) {
    link.setAttribute('aria-label', link.textContent?.replace(/[↗→]/g, '').trim() ?? original.trim());
  }
  let frame = 0;
  const restore = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    text.textContent = original;
    link.style.removeProperty('width');
  };
  const animate = () => {
    restore();
    if (reduced.matches) return;
    link.style.width = `${Math.ceil(link.getBoundingClientRect().width)}px`;
    const start = performance.now();
    let lastStep = -1;
    const tick = (now: number) => {
      const elapsed = now - start;
      if (elapsed >= 380) {
        restore();
        return;
      }
      const step = Math.floor(elapsed / 48);
      if (step !== lastStep) {
        const reveal = Math.max(0, (elapsed - 180) / 200);
        const count = Math.floor(original.length * (1 - (1 - reveal) ** 3));
        text.textContent = [...original]
          .map((char, index) =>
            index < count || /\s/.test(char) ? char : 'AnikANIK'[(step * 3 + index * 5) % 8] ?? char,
          )
          .join('');
        lastStep = step;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
  };
  link.addEventListener('pointerenter', animate);
  link.addEventListener('focus', animate);
  link.addEventListener('blur', restore);
  window.addEventListener('pagehide', restore);
});
