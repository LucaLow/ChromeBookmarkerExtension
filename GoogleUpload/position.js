// Chrome serializes this function for executeScript, including its helpers.
// Only restorePosition supplies a fingerprint to search the document.
function capturePosition(withText = false, target) {
  const { scrollY, innerHeight, innerWidth } = window;
  const range = (document.scrollingElement || document.documentElement).scrollHeight - innerHeight;
  const progress = range > 0 ? Math.max(0, Math.min(100, Math.round(scrollY * 100 / range))) : 0;
  const position = { url: location.href, scrollY, progress };
  if (!withText) return position;

  function* visibleParagraphs() {
    const paragraphs = new Set();
    for (const y of [0.25, 0.4, 0.12, 0.55, 0.68, 0.85]) {
      for (const x of [0.5, 0.3, 0.7]) {
        const paragraph = document.elementFromPoint(innerWidth * x, innerHeight * y)?.closest('p');
        if (paragraph && !paragraphs.has(paragraph)) {
          paragraphs.add(paragraph);
          yield paragraph;
        }
      }
    }
  }

  function fingerprint(paragraph) {
    const controls = 'form, input, textarea, select, [contenteditable], [role="textbox"]';
    if (paragraph.isContentEditable || paragraph.closest(controls) || paragraph.querySelector(controls)) return;
    const raw = paragraph.textContent;
    if (raw.length > 4096) return;
    const text = raw.trim().replace(/\s+/g, ' ');
    if (text.length < 20) return;

    // Combine two independent 32-bit hashes. No page text leaves this function.
    let fnv = 2166136261;
    let djb = 5381;
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      fnv = Math.imul(fnv ^ code, 16777619);
      djb = Math.imul(djb, 33) ^ code;
    }
    return `${fnv >>> 0}-${djb >>> 0}`;
  }

  function movesWithPage(paragraph) {
    for (let node = paragraph; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.position === 'fixed' || style.position === 'sticky' ||
          style.visibility !== 'visible' || style.opacity === '0') return false;
    }
    return true;
  }

  // A partial search cannot establish uniqueness. Bound both paragraphs and text.
  const paragraphs = target ? document.getElementsByTagName('p') : visibleParagraphs();
  if (target && paragraphs[2000]) return position;

  let anchor;
  for (const paragraph of paragraphs) {
    const key = fingerprint(paragraph);
    if (!key || (target && key !== target)) continue;
    if (!movesWithPage(paragraph)) continue;
    const rect = paragraph.getBoundingClientRect();
    if (!rect.height || !rect.width) continue;

    if (anchor) return position; // Ambiguous match.
    anchor = { fingerprint: key, offset: rect.top };
    if (!target) break;
  }
  if (anchor) position.anchor = anchor;
  return position;
}

function restorePosition(resume) {
  const { anchor, scrollY, url } = resume;
  if (!anchor?.fingerprint || !Number.isFinite(anchor.offset) || url !== location.href) return scrollY;
  const current = capturePosition(true, anchor.fingerprint);
  if (!current.anchor) return scrollY;
  return Math.max(0, current.scrollY + current.anchor.offset - anchor.offset);
}
