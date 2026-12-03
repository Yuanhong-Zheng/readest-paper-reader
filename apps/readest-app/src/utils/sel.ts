export interface Frame {
  top: number;
  left: number;
}

export interface Rect {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface Point {
  x: number;
  y: number;
}

export type PositionDir = 'up' | 'down' | 'left' | 'right';

export interface Position {
  point: Point;
  dir?: PositionDir;
}

export interface TextSelection {
  key: string;
  text: string;
  page: number;
  range: Range;
  index: number;
  cfi?: string;
  href?: string;
  annotated?: boolean;
  rect?: Rect;
  // Native Android selection handles were suppressed for this selection
  // (Blink hyphen bounds bug, issue #1553) — the app draws its own handles.
  handlesSuppressed?: boolean;
}

const frameRect = (frame: Frame, rect?: Rect, sx = 1, sy = 1) => {
  if (!rect) return { left: 0, right: 0, top: 0, bottom: 0 };
  const left = sx * rect.left + frame.left;
  const right = sx * rect.right + frame.left;
  const top = sy * rect.top + frame.top;
  const bottom = sy * rect.bottom + frame.top;
  return { left, right, top, bottom };
};

const pointIsInView = ({ x, y }: Point) =>
  x > 0 && y > 0 && x < window.innerWidth && y < window.innerHeight;

const getIframeElement = (nodeElement: Range | Element): HTMLIFrameElement | null => {
  let node: Node | null;
  if (nodeElement && typeof nodeElement === 'object' && 'tagName' in nodeElement) {
    node = nodeElement as Element;
  } else if (nodeElement && typeof nodeElement === 'object' && 'collapse' in nodeElement) {
    node = nodeElement.commonAncestorContainer;
  } else {
    node = nodeElement;
  }
  while (node) {
    if (node.nodeType === Node.DOCUMENT_NODE) {
      const doc = node as Document;
      if (doc.defaultView && doc.defaultView.frameElement) {
        return doc.defaultView.frameElement as HTMLIFrameElement;
      }
    }
    node = node.parentNode;
  }

  return null;
};

const constrainPointWithinRect = (point: Point, rect: Rect, padding: number) => {
  return {
    x: Math.max(padding, Math.min(point.x, rect.right - rect.left - padding)),
    y: Math.max(padding, Math.min(point.y, rect.bottom - rect.top - padding)),
  };
};

export const isPointInRect = (point: Point, rect: Rect, padding: number = 1): boolean => {
  return (
    point.x >= rect.left + padding &&
    point.x <= rect.right - padding &&
    point.y >= rect.top + padding &&
    point.y <= rect.bottom - padding
  );
};

/**
 * Resolve the bounding rect of a {@link Range} in the OUTER webview's
 * viewport coordinate system (CSS pixels, top-down).
 *
 * Foliate renders book pages inside an iframe with a CSS transform
 * (its column-pagination layout uses non-identity `matrix(...)` to
 * shift columns). A naive `range.getBoundingClientRect()` returns
 * coordinates in the iframe's local viewport, which won't line up
 * with anything outside the iframe. This helper applies the iframe's
 * transform scale and offset, mirroring the math in {@link getPosition}.
 *
 * Returns `null` when the range is detached (no iframe ancestor) or
 * has no client rects (collapsed / off-screen).
 */
export const getRangeRectInWebview = (range: Range): Rect | null => {
  const rect = range.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return null;
  const frameElement = getIframeElement(range);
  // No iframe ancestor — range lives directly in the host document
  // (e.g. fixed-layout PDF). Pass through the rect as-is.
  if (!frameElement) {
    return { top: rect.top, right: rect.right, bottom: rect.bottom, left: rect.left };
  }
  const transform = getComputedStyle(frameElement).transform;
  const match = transform.match(/matrix\((.+)\)/);
  const [sx, , , sy] = match?.[1]?.split(/\s*,\s*/)?.map((x) => parseFloat(x)) ?? [];
  const scaleX = Number.isFinite(sx) ? sx! : 1;
  const scaleY = Number.isFinite(sy) ? sy! : 1;
  const frame = frameElement.getBoundingClientRect();
  return {
    top: scaleY * rect.top + frame.top,
    bottom: scaleY * rect.bottom + frame.top,
    left: scaleX * rect.left + frame.left,
    right: scaleX * rect.right + frame.left,
  };
};

/**
 * Sample the visual style (font size / family / color) of the text
 * underneath a {@link Range}. Used by the macOS system-dictionary
 * bridge so the inline HUD label matches the original paragraph's
 * typography — `-[NSView showDefinitionForAttributedString:atPoint:]`
 * re-draws the word using whatever attributes we hand in, and a plain
 * unattributed string falls back to AppKit's small system font.
 *
 * The font-size is scaled by the iframe's vertical transform so the
 * value is in **outer webview** CSS pixels (matching what AppKit
 * receives via the contentView, which itself reports its bounds in
 * CSS pixels on standard Tauri/macOS).
 *
 * Returns `null` when the range has no element parent we can sample.
 */
export interface RangeTextStyle {
  fontSize: number;
  fontFamily: string;
  color: string;
}

export const getRangeTextStyleInWebview = (range: Range): RangeTextStyle | null => {
  const node: Node | null =
    range.startContainer.nodeType === Node.ELEMENT_NODE
      ? range.startContainer
      : range.startContainer.parentElement;
  if (!node || node.nodeType !== Node.ELEMENT_NODE) return null;
  const element = node as Element;
  const style = element.ownerDocument?.defaultView?.getComputedStyle(element);
  if (!style) return null;

  const frameElement = getIframeElement(range);
  let scaleY = 1;
  if (frameElement) {
    const transform = getComputedStyle(frameElement).transform;
    const match = transform.match(/matrix\((.+)\)/);
    const parts = match?.[1]?.split(/\s*,\s*/)?.map((x) => parseFloat(x));
    const sy = parts?.[3];
    if (Number.isFinite(sy)) scaleY = sy!;
  }

  // Cross-check the declared font-size against the range's actual
  // visual height. In typical EPUB layout the inline box is roughly
  // `font-size × line-height` tall (≈1.2× by default), so a declared
  // font-size noticeably *larger* than the rendered height means the
  // value isn't a real CSS pixel measurement we can hand to NSFont —
  // pdf.js's text layer is the canonical offender: each glyph span
  // can carry an intrinsic `font-size` that reflects the document's
  // unit-em size before `transform: scale(...)` shrinks it back to
  // page-coordinate pixels, leaving `getComputedStyle(...).fontSize`
  // many times bigger than the on-screen glyph. Without compensation
  // the macOS HUD lays out a giant attributed string and the yellow
  // highlight rectangle behind it engulfs neighbouring paragraphs.
  //
  // Fix: when the declared size exceeds the inline box height by
  // more than 30 %, treat the inline box height as the source of
  // truth and back out a plausible font-size. 0.85 is the typical
  // ratio of cap-height-ish font-size to a 1.2 line-height box; it
  // matches normal EPUB body text (the common case) within a few
  // percent and converges PDF text layers onto something AppKit can
  // render at a sensible scale. Below the threshold (the common
  // EPUB case) we leave the declared value alone.
  const declaredFontSize = (parseFloat(style.fontSize) || 0) * scaleY;
  let fontSize = declaredFontSize;
  const renderedHeight = range.getBoundingClientRect().height;
  if (renderedHeight > 0 && declaredFontSize > renderedHeight * 1.3) {
    fontSize = renderedHeight * 0.85;
  }

  return {
    fontSize,
    fontFamily: style.fontFamily,
    color: style.color,
  };
};

export const isPointerInsideSelection = (selection: Selection, ev: PointerEvent) => {
  if (selection.rangeCount === 0) return false;
  const range = selection.getRangeAt(0);
  const rects = range.getClientRects();
  const padding = 50;
  for (let i = 0; i < rects.length; i++) {
    const rect = rects[i]!;
    if (
      ev.clientX >= rect.left - padding &&
      ev.clientX <= rect.right + padding &&
      ev.clientY >= rect.top - padding &&
      ev.clientY <= rect.bottom + padding
    ) {
      return true;
    }
  }
  return false;
};

export const getPosition = (
  targetElement: Range | Element | TextSelection,
  rect: Rect,
  paddingPx: number,
  isVertical: boolean = false,
) => {
  const { range: target, rect: targetRect } =
    targetElement && 'range' in targetElement
      ? targetElement
      : { range: targetElement, rect: undefined };
  const frameElement = getIframeElement(target);
  const transform = frameElement ? getComputedStyle(frameElement).transform : '';
  const match = transform.match(/matrix\((.+)\)/);
  const [sx, , , sy] = match?.[1]?.split(/\s*,\s*/)?.map((x) => parseFloat(x)) ?? [];

  const frame = frameElement?.getBoundingClientRect() ?? { top: 0, left: 0 };
  let padding = { top: 0, right: 0, bottom: 0, left: 0 };
  if ('nodeType' in target && target.nodeType === 1) {
    const computedStyle = window.getComputedStyle(target);
    padding = {
      top: parseInt(computedStyle.paddingTop, 10) || 0,
      right: parseInt(computedStyle.paddingRight, 10) || 0,
      bottom: parseInt(computedStyle.paddingBottom, 10) || 0,
      left: parseInt(computedStyle.paddingLeft, 10) || 0,
    };
  }
  const rects = Array.from(target.getClientRects()).map((rect) => {
    return {
      top: rect.top + padding.top,
      right: rect.right - padding.right,
      bottom: rect.bottom - padding.bottom,
      left: rect.left + padding.left,
    };
  });
  const first = targetRect
    ? frameRect(frame, targetRect, sx, sy)
    : frameRect(frame, rects[0], sx, sy);
  const last = targetRect
    ? frameRect(frame, targetRect, sx, sy)
    : frameRect(frame, rects.at(-1), sx, sy);

  if (isVertical) {
    const leftSpace = first.left - rect.left;
    const rightSpace = rect.right - first.right;
    const dir = leftSpace > rightSpace ? 'left' : 'right';
    const position = {
      point: constrainPointWithinRect(
        {
          x: dir === 'left' ? first.left - rect.left - 6 : first.right - rect.left + 6,
          y: (first.top + first.bottom) / 2 - rect.top,
        },
        rect,
        paddingPx,
      ),
      dir,
    } as Position;
    const inView = pointIsInView(position.point);
    return inView ? position : ({ point: { x: 0, y: 0 }, dir } as Position);
  }

  const start = {
    point: constrainPointWithinRect(
      { x: (first.left + first.right) / 2 - rect.left, y: first.top - rect.top - 12 },
      rect,
      paddingPx,
    ),
    dir: 'up',
  } as Position;
  const end = {
    point: constrainPointWithinRect(
      { x: (last.left + last.right) / 2 - rect.left, y: last.bottom - rect.top + 6 },
      rect,
      paddingPx,
    ),
    dir: 'down',
  } as Position;
  // Decide which selection end is on-screen by testing its UNCLAMPED line-rect
  // midpoint against the READING FRAME (`rect`) — not the window. A cross-page
  // selection's off-screen start maps to a negative/sidebar x that is still
  // inside the window, so a window-based check would wrongly read it "in view"
  // and pin the popup off the visible page (#1354).
  const midX = (r: Rect) => (r.left + r.right) / 2;
  const midY = (r: Rect) => (r.top + r.bottom) / 2;
  const inFrame = (px: number, py: number) =>
    px > rect.left && px < rect.right && py > rect.top && py < rect.bottom;
  const startInView = inFrame(midX(first), midY(first));
  const endInView = inFrame(midX(last), midY(last));
  if (!startInView && !endInView) {
    // Multi-page selection: both ends are off the visible page, but the middle
    // may cross it. Anchor to the last on-screen line so the popup tracks the
    // visible part of the selection.
    const v = rects
      .map((r) => frameRect(frame, r, sx, sy))
      .filter((r) => inFrame(midX(r), midY(r)))
      .at(-1);
    if (v) {
      return {
        point: constrainPointWithinRect(
          { x: midX(v) - rect.left, y: v.bottom - rect.top + 6 },
          rect,
          paddingPx,
        ),
        dir: 'down',
      } as Position;
    }
    // Otherwise fall through and anchor to an end so the popup still shows
    // (the constrained points are always within the frame, never {0,0}).
  }
  if (!startInView) return end;
  if (!endInView) return start;
  return start.point.y > window.innerHeight - end.point.y ? start : end;
};

// The popup will be positioned based on the triangle position and the direction
// up: above the triangle
// down: below the triangle
// left: to the left of the triangle
// right: to the right of the triangle
export const getPopupPosition = (
  position: Position,
  boundingReact: Rect,
  popupWidthPx: number,
  popupHeightPx: number,
  popupPaddingPx: number,
) => {
  const popupPoint = { x: 0, y: 0 };
  if (position.dir === 'up') {
    popupPoint.x = position.point.x - popupWidthPx / 2;
    popupPoint.y = position.point.y - popupHeightPx;
  } else if (position.dir === 'down') {
    popupPoint.x = position.point.x - popupWidthPx / 2;
    popupPoint.y = position.point.y + 6;
  } else if (position.dir === 'left') {
    popupPoint.x = position.point.x - popupWidthPx;
    popupPoint.y = position.point.y - popupHeightPx / 2;
  } else if (position.dir === 'right') {
    popupPoint.x = position.point.x + 6;
    popupPoint.y = position.point.y - popupHeightPx / 2;
  }

  if (popupPoint.x < popupPaddingPx) {
    popupPoint.x = popupPaddingPx;
  }
  if (popupPoint.y < popupPaddingPx) {
    popupPoint.y = popupPaddingPx;
  }
  if (popupPoint.x + popupWidthPx > boundingReact.right - boundingReact.left - popupPaddingPx) {
    popupPoint.x = boundingReact.right - boundingReact.left - popupPaddingPx - popupWidthPx;
  }
  if (popupPoint.y + popupHeightPx > boundingReact.bottom - boundingReact.top - popupPaddingPx) {
    popupPoint.y = boundingReact.bottom - boundingReact.top - popupPaddingPx - popupHeightPx;
  }

  return { point: popupPoint, dir: position.dir } as Position;
};

// Standard desktop text-selection shortcuts (#4728): extend the active
// selection with the keyboard. Pure key→intent mapping so it stays testable.
//
// - Shift+←/→            → extend by character
// - Ctrl/Alt+Shift+←/→   → extend by word (Ctrl on Windows/Linux, Option on macOS)
//
// `direction` is visual ('left'/'right') so it matches the arrow key pressed and
// reads correctly in RTL text. Meta/Cmd is left alone so the browser's native
// line-boundary selection (Cmd+Shift+←/→ on macOS) still works.
export interface KeyModifiers {
  key: string;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  metaKey?: boolean;
}

export interface SelectionAdjustment {
  direction: 'left' | 'right';
  granularity: 'character' | 'word';
}

export const getKeyboardSelectionAdjustment = (ev: KeyModifiers): SelectionAdjustment | null => {
  if (!ev.shiftKey || ev.metaKey) return null;
  const direction = ev.key === 'ArrowLeft' ? 'left' : ev.key === 'ArrowRight' ? 'right' : null;
  if (!direction) return null;
  const granularity = ev.ctrlKey || ev.altKey ? 'word' : 'character';
  return { direction, granularity };
};

// Locate the active (non-collapsed) selection across the rendered section
// documents (foliate's `renderer.getContents()`) and, in `extend` mode, grow or
// shrink it per the keyboard adjustment (#4728). Returns whether a selection was
// found, so the caller can suppress page-turn navigation. With `extend` false it
// only reports presence — used when the iframe itself held focus and the browser
// already extended the selection natively.
export const extendSelectionFromContents = (
  contents: { doc: Document }[],
  ev: KeyModifiers,
  extend: boolean,
): boolean => {
  const adjustment = getKeyboardSelectionAdjustment(ev);
  if (!adjustment) return false;
  for (const { doc } of contents) {
    const sel = doc.defaultView?.getSelection();
    if (sel && !sel.isCollapsed) {
      if (extend) sel.modify('extend', adjustment.direction, adjustment.granularity);
      return true;
    }
  }
  return false;
};

export const snapRangeToWords = (range: Range): void => {
  if (typeof Intl === 'undefined' || !Intl.Segmenter) return;

  const isPunctuation = (ch: string) => /^\p{P}|\p{S}$/u.test(ch);

  const snapStartToWordBoundary = () => {
    const node = range.startContainer;
    if (node.nodeType !== Node.TEXT_NODE) return;
    const text = node.textContent ?? '';
    const offset = range.startOffset;
    if (offset === 0 || offset >= text.length) return;

    const charAtOffset = text[offset] ?? '';
    if (isPunctuation(charAtOffset)) return;

    const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });
    for (const seg of segmenter.segment(text)) {
      if (seg.isWordLike && seg.index < offset && seg.index + seg.segment.length > offset) {
        range.setStart(node, seg.index);
        break;
      }
    }
  };

  const snapEndToWordBoundary = () => {
    const node = range.endContainer;
    if (node.nodeType !== Node.TEXT_NODE) return;
    const text = node.textContent ?? '';
    const offset = range.endOffset;
    if (offset === 0 || offset >= text.length) return;

    const charBeforeOffset = text[offset - 1] ?? '';
    if (isPunctuation(charBeforeOffset)) return;

    const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });
    for (const seg of segmenter.segment(text)) {
      if (seg.isWordLike && seg.index < offset && seg.index + seg.segment.length > offset) {
        range.setEnd(node, seg.index + seg.segment.length);
        break;
      }
    }
  };

  snapStartToWordBoundary();
  snapEndToWordBoundary();
};

// Expand a caret position (a text node + offset) to the word-like segment that
// contains it — the same word a native double-click would select. Returns null
// when the position isn't inside word-like text (whitespace, punctuation, a
// non-text node). CJK is segmented via Intl.Segmenter, matching snapRangeToWords.
export const getWordRangeAt = (node: Node, offset: number): Range | null => {
  if (node.nodeType !== Node.TEXT_NODE) return null;
  if (typeof Intl === 'undefined' || !Intl.Segmenter) return null;
  const text = node.textContent ?? '';
  if (!text) return null;
  const doc = node.ownerDocument;
  if (!doc) return null;
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });
  for (const seg of segmenter.segment(text)) {
    if (!seg.isWordLike) continue;
    const start = seg.index;
    const end = seg.index + seg.segment.length;
    // The caret falls inside this word, or sits exactly on either edge (a
    // caret-from-point at a word boundary should still select the adjacent word).
    if (offset >= start && offset <= end) {
      const range = doc.createRange();
      try {
        range.setStart(node, start);
        range.setEnd(node, end);
      } catch {
        return null;
      }
      return range.collapsed ? null : range;
    }
  }
  return null;
};

// The word range under a point (in `doc` viewport coordinates), like a native
// double-click. Returns null when the point isn't on word-like text.
export const getWordRangeFromPoint = (doc: Document, x: number, y: number): Range | null => {
  let node: Node | null = null;
  let offset = 0;
  if (doc.caretPositionFromPoint) {
    const pos = doc.caretPositionFromPoint(x, y);
    if (pos) {
      node = pos.offsetNode;
      offset = pos.offset;
    }
  } else if (doc.caretRangeFromPoint) {
    const range = doc.caretRangeFromPoint(x, y);
    if (range) {
      node = range.startContainer;
      offset = range.startOffset;
    }
  }
  if (!node) return null;
  return getWordRangeAt(node, offset);
};

type TextPosition = {
  node: Text;
  offset: number;
};

const getTextPositionFromPoint = (doc: Document, x: number, y: number): TextPosition | null => {
  let node: Node | null = null;
  let offset = 0;
  if (doc.caretPositionFromPoint) {
    const pos = doc.caretPositionFromPoint(x, y);
    if (pos) {
      node = pos.offsetNode;
      offset = pos.offset;
    }
  } else if (doc.caretRangeFromPoint) {
    const range = doc.caretRangeFromPoint(x, y);
    if (range) {
      node = range.startContainer;
      offset = range.startOffset;
    }
  }
  if (node?.nodeType === Node.TEXT_NODE) {
    return { node: node as Text, offset };
  }
  return null;
};

const SENTENCE_BLOCK_SELECTOR = [
  'p',
  'li',
  'blockquote',
  'figcaption',
  'caption',
  'td',
  'th',
  'pre',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  '.textLayer',
  'div',
].join(', ');

const getSentenceTextNodes = (block: Element): Text[] => {
  const doc = block.ownerDocument;
  const walker = doc.createTreeWalker(block, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => {
      if (!node.textContent) return NodeFilter.FILTER_REJECT;
      const parent = node.parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;
      if (parent.closest('rt, rp, script, style, noscript')) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  const nodes: Text[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    nodes.push(node as Text);
  }
  return nodes;
};

type TextPiece = TextPosition & {
  start: number;
  end: number;
};

type SentenceTextSource = {
  text: string;
  caretOffset: number;
  positionAt: (offset: number) => TextPosition | null;
  isDisplayMath?: boolean;
};

const getPositionAt = (pieces: TextPiece[], offset: number): TextPosition | null => {
  let previous: TextPiece | null = null;
  for (const piece of pieces) {
    if (offset >= piece.start && offset <= piece.end) {
      return { node: piece.node, offset: offset - piece.start };
    }
    if (offset < piece.start) {
      return previous
        ? { node: previous.node, offset: previous.node.data.length }
        : { node: piece.node, offset: 0 };
    }
    previous = piece;
  }
  return previous ? { node: previous.node, offset: previous.node.data.length } : null;
};

const getTextSource = (nodes: Text[], caret: TextPosition): SentenceTextSource | null => {
  const caretNodeIndex = nodes.indexOf(caret.node);
  if (caretNodeIndex === -1) return null;
  const pieces: TextPiece[] = [];
  let text = '';
  let caretOffset = 0;
  for (const node of nodes) {
    const start = text.length;
    text += node.data;
    pieces.push({ node, offset: 0, start, end: text.length });
    if (node === caret.node) caretOffset = start + caret.offset;
  }
  return {
    text,
    caretOffset,
    positionAt: (offset) => getPositionAt(pieces, offset),
  };
};

type PDFTextRun = {
  node: Text;
  rect: DOMRect;
  isDisplayMath: boolean;
};

type PDFTextRunsCache = {
  firstChild: ChildNode | null;
  lastChild: ChildNode | null;
  runs: PDFTextRun[];
};

const pdfTextRunsCache = new WeakMap<Element, PDFTextRunsCache>();

const EQUATION_NUMBER_PATTERN = /^\(\d+(?:\.\d+)*\)$/u;
const MATH_SYMBOL_PATTERN = /[=+\-−≠≈≤≥∈∉∑∏√±×÷→←↔∥∂∇^′″]/u;
const LETTER_WORD_PATTERN = /\p{L}{3,}/gu;

const arePDFRunsOnSameLine = (previous: PDFTextRun, next: PDFTextRun): boolean => {
  const lineHeight = Math.max(previous.rect.height, next.rect.height);
  const previousCenter = previous.rect.top + previous.rect.height / 2;
  const nextCenter = next.rect.top + next.rect.height / 2;
  return Math.abs(previousCenter - nextCenter) <= lineHeight * 0.7;
};

const arePDFRunsInSameCluster = (previous: PDFTextRun, next: PDFTextRun): boolean => {
  if (!arePDFRunsOnSameLine(previous, next)) return false;
  const horizontalGap = next.rect.left - previous.rect.right;
  const lineHeight = Math.max(previous.rect.height, next.rect.height);
  return horizontalGap <= Math.max(12, lineHeight * 1.4) && next.rect.right > previous.rect.left;
};

const getPDFProseWordCount = (runs: PDFTextRun[]): number =>
  runs.reduce(
    (count, { node }) => count + (node.data.match(LETTER_WORD_PATTERN)?.length ?? 0),
    0,
  );

const isLikelyDisplayMathCluster = (runs: PDFTextRun[]): boolean => {
  const text = runs.map(({ node }) => node.data).join('');
  const hasMathSymbol = MATH_SYMBOL_PATTERN.test(text);
  if (!hasMathSymbol) return false;

  // Count word-shaped text per PDF run rather than on the concatenated row:
  // PDF.js emits variables as adjacent glyphs, so `Z` + `g` + `W` would
  // otherwise look like the ordinary prose word "ZgW".
  const proseWordCount = getPDFProseWordCount(runs);
  const tallestRun = Math.max(...runs.map(({ rect }) => rect.height));
  const hasSubOrSuperscript = runs.some(({ rect }) => rect.height < tallestRun * 0.85);
  // Displayed equations in PDF.js are usually a row of individual symbols,
  // variables, and smaller super/subscripts, often with a right-aligned
  // equation number. A prose row containing inline notation still has several
  // ordinary words, so keep it part of its surrounding sentence.
  return (
    (hasSubOrSuperscript && proseWordCount <= 1) ||
    (proseWordCount === 0 && text.trim().length <= 32)
  );
};

const markPDFDisplayMathRuns = (runs: PDFTextRun[]): void => {
  const clusters: Array<{ start: number; end: number }> = [];
  let start = 0;
  while (start < runs.length) {
    let end = start + 1;
    while (end < runs.length && arePDFRunsInSameCluster(runs[end - 1]!, runs[end]!)) {
      end += 1;
    }
    clusters.push({ start, end });
    if (isLikelyDisplayMathCluster(runs.slice(start, end))) {
      for (let index = start; index < end; index += 1) {
        runs[index]!.isDisplayMath = true;
      }
    }
    start = end;
  }

  for (const cluster of clusters) {
    const isEquationNumber =
      cluster.end - cluster.start === 1 &&
      EQUATION_NUMBER_PATTERN.test(runs[cluster.start]!.node.data.trim());
    if (!isEquationNumber) continue;
    for (let previous = cluster.start - 1; previous >= 0; previous -= 1) {
      const previousRun = runs[previous]!;
      const numberRun = runs[cluster.start]!;
      const lineHeight = Math.max(previousRun.rect.height, numberRun.rect.height);
      const previousCenter = previousRun.rect.top + previousRun.rect.height / 2;
      const numberCenter = numberRun.rect.top + numberRun.rect.height / 2;
      // A multiline formula can place its number a row below the final glyph.
      // Keep the search local so a reference number cannot attach to a formula
      // from an earlier paragraph, while allowing the equation layout used by
      // PDF.js for aligned loss functions.
      if (Math.abs(previousCenter - numberCenter) > Math.max(30, lineHeight * 3)) break;
      if (numberCenter < previousCenter - lineHeight * 0.7) continue;
      if (!previousRun.isDisplayMath) continue;
      const gapRuns = runs.slice(previous + 1, cluster.start);
      // PDF.js can split the tail of a formula into a separate glyph cluster
      // (a subscript, closing punctuation, or a `+ …` term) before the number.
      // Bridge that small formula-shaped gap, but never bridge a prose clause.
      if (getPDFProseWordCount(gapRuns) > 1) continue;
      for (let index = previous + 1; index < cluster.end; index += 1) {
        runs[index]!.isDisplayMath = true;
      }
      break;
    }
  }
};

const getPDFTextRuns = (textLayer: Element): PDFTextRun[] => {
  const cached = pdfTextRunsCache.get(textLayer);
  if (
    cached &&
    cached.firstChild === textLayer.firstChild &&
    cached.lastChild === textLayer.lastChild
  ) {
    return cached.runs;
  }
  const doc = textLayer.ownerDocument;
  const walker = doc.createTreeWalker(textLayer, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => {
      if (!node.textContent?.trim()) return NodeFilter.FILTER_REJECT;
      return node.parentElement?.closest('span')
        ? NodeFilter.FILTER_ACCEPT
        : NodeFilter.FILTER_REJECT;
    },
  });
  const runs: PDFTextRun[] = [];
  for (let current = walker.nextNode(); current; current = walker.nextNode()) {
    const node = current as Text;
    const span = node.parentElement?.closest('span');
    if (!span) continue;
    const rect = span.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    runs.push({ node, rect, isDisplayMath: false });
  }
  markPDFDisplayMathRuns(runs);
  pdfTextRunsCache.set(textLayer, {
    firstChild: textLayer.firstChild,
    lastChild: textLayer.lastChild,
    runs,
  });
  return runs;
};

// PDF.js emits one absolutely positioned span per text item, with no paragraph
// wrapper and often no whitespace between adjacent items. Consecutive visible
// runs belong to one reading block only when they remain on the same line or
// the next overlapping column line. This keeps title/author, figure, and the
// second paper column out of the sentence beneath the cursor.
const arePDFRunsConnected = (previous: PDFTextRun, next: PDFTextRun): boolean => {
  const lineHeight = Math.max(previous.rect.height, next.rect.height);
  const smallerHeight = Math.min(previous.rect.height, next.rect.height);
  const centerDelta = Math.abs(
    previous.rect.top + previous.rect.height / 2 - (next.rect.top + next.rect.height / 2),
  );
  const horizontalOverlap =
    next.rect.left < previous.rect.right && next.rect.right > previous.rect.left;
  if (centerDelta <= lineHeight * 0.65) {
    const horizontalGap = next.rect.left - previous.rect.right;
    // A normal word gap is small relative to its glyph height. A larger gap on
    // the same baseline is usually the gutter between paper columns, an axis
    // label, or another independently positioned PDF fragment.
    return horizontalGap <= Math.max(12, lineHeight * 1.4) && next.rect.right > previous.rect.left;
  }
  // A larger, short heading immediately above a body paragraph is a distinct
  // block even when its baseline happens to be only one-and-a-half lines away.
  if (lineHeight > smallerHeight * 1.1 && centerDelta > Math.max(16, smallerHeight * 1.5)) {
    return false;
  }
  // A PDF line can finish with a short right-aligned fragment while the next
  // line starts again at the column's left edge. Those rectangles do not
  // overlap, even though they are consecutive lines of one paragraph (for
  // example, a hyphenated "parame-" / "ters" explanation beneath an equation).
  // Moving left while the previous fragment reaches materially farther right
  // is a normal line wrap; a jump right is more likely the next paper column.
  const wrapsToColumnStart =
    next.rect.left <= previous.rect.left + lineHeight * 0.5 &&
    previous.rect.right > next.rect.right + lineHeight * 0.5;
  return centerDelta <= Math.max(20, lineHeight * 1.8) && (horizontalOverlap || wrapsToColumnStart);
};

const needsPDFSpace = (previous: string, next: string): boolean => {
  if (!previous || !next || /\s$/.test(previous) || /^\s/.test(next)) return false;
  if (/[-‐‑]/.test(previous.at(-1) ?? '')) return false;
  if (/^[,.;:!?%\)\]\}]/.test(next)) return false;
  return true;
};

const getPDFTextSource = (textLayer: Element, caret: TextPosition): SentenceTextSource | null => {
  const runs = getPDFTextRuns(textLayer);
  const targetIndex = runs.findIndex((run) => run.node === caret.node);
  if (targetIndex === -1) return null;

  let start = targetIndex;
  let end = targetIndex;
  if (runs[targetIndex]!.isDisplayMath) {
    // A display equation is its own hover target. Its number may be far to
    // the right, beyond the ordinary word-gap threshold, so include every
    // neighbouring formula run from the same PDF text sequence.
    while (start > 0 && runs[start - 1]!.isDisplayMath) start -= 1;
    while (end < runs.length - 1 && runs[end + 1]!.isDisplayMath) end += 1;
  } else {
    while (
      start > 0 &&
      !runs[start - 1]!.isDisplayMath &&
      arePDFRunsConnected(runs[start - 1]!, runs[start]!)
    ) {
      start -= 1;
    }
    while (
      end < runs.length - 1 &&
      !runs[end + 1]!.isDisplayMath &&
      arePDFRunsConnected(runs[end]!, runs[end + 1]!)
    ) {
      end += 1;
    }
  }

  const pieces: TextPiece[] = [];
  let text = '';
  let caretOffset = 0;
  let previous = '';
  for (const run of runs.slice(start, end + 1)) {
    if (needsPDFSpace(previous, run.node.data)) text += ' ';
    const pieceStart = text.length;
    text += run.node.data;
    pieces.push({ node: run.node, offset: 0, start: pieceStart, end: text.length });
    if (run.node === caret.node) caretOffset = pieceStart + caret.offset;
    previous = run.node.data;
  }
  return {
    text,
    caretOffset,
    positionAt: (offset) => getPositionAt(pieces, offset),
    isDisplayMath: runs[targetIndex]!.isDisplayMath,
  };
};

type SentenceSegment = {
  index: number;
  segment: string;
};

// ICU correctly handles most prose, but it intentionally exposes a boundary
// after title/reference abbreviations such as "Dr.". In technical papers that
// makes a hover over the person's name highlight only the title. Merge the
// small, unambiguous set that commonly occurs in scholarly PDFs.
const endsWithInlineAbbreviation = (text: string): boolean =>
  /\b(?:mr|mrs|ms|dr|prof|sr|jr|st|mt|fig|eq|ref|sec|no|vs)\.\s*$/iu.test(text) ||
  /\b(?:e|i)\.(?:g|e)\.\s*$/iu.test(text);

const mergeAbbreviatedSentenceSegments = (segments: SentenceSegment[]): SentenceSegment[] => {
  const merged: SentenceSegment[] = [];
  for (const current of segments) {
    const previous = merged.at(-1);
    if (previous && endsWithInlineAbbreviation(previous.segment)) {
      previous.segment += current.segment;
    } else {
      merged.push({ ...current });
    }
  }
  return merged;
};

const getSentenceRangeFromTextPosition = (doc: Document, caret: TextPosition): Range | null => {
  if (typeof Intl === 'undefined' || !Intl.Segmenter) return null;
  const block = caret.node.parentElement?.closest(SENTENCE_BLOCK_SELECTOR) ?? doc.body;
  if (!block) return null;
  const source = block.classList.contains('textLayer')
    ? getPDFTextSource(block, caret)
    : getTextSource(getSentenceTextNodes(block), caret);
  if (!source?.text.trim()) return null;

  let start = 0;
  let end = source.text.length;
  if (!source.isDisplayMath) {
    const language = block.closest('[lang]')?.getAttribute('lang') || undefined;
    const segmenter = new Intl.Segmenter(language, { granularity: 'sentence' });
    const segments = mergeAbbreviatedSentenceSegments(
      Array.from(segmenter.segment(source.text), ({ index, segment }) => ({ index, segment })),
    );
    const segment =
      segments.find(({ index, segment: value }) => {
        const segmentEnd = index + value.length;
        return source.caretOffset >= index && source.caretOffset < segmentEnd;
      }) ?? segments.at(-1);
    if (!segment) return null;
    const leadingWhitespace = segment.segment.length - segment.segment.trimStart().length;
    const trailingWhitespace = segment.segment.length - segment.segment.trimEnd().length;
    start = segment.index + leadingWhitespace;
    end = segment.index + segment.segment.length - trailingWhitespace;
  }
  if (start >= end) return null;
  const startPosition = source.positionAt(start);
  const endPosition = source.positionAt(end);
  if (!startPosition || !endPosition) return null;

  const range = doc.createRange();
  range.setStart(startPosition.node, startPosition.offset);
  range.setEnd(endPosition.node, endPosition.offset);
  return range.collapsed ? null : range;
};

/**
 * Return the sentence under a document-coordinate point without changing the
 * browser selection. Text is collected from the closest readable block, so an
 * EPUB sentence can cross inline markup and a PDF text-layer sentence can span
 * its positioned glyph nodes.
 */
export const getSentenceRangeFromPoint = (doc: Document, x: number, y: number): Range | null => {
  const caret = getTextPositionFromPoint(doc, x, y);
  return caret ? getSentenceRangeFromTextPosition(doc, caret) : null;
};

const getTextPositionFromRange = (range: Range): TextPosition | null => {
  if (range.startContainer.nodeType === Node.TEXT_NODE) {
    return { node: range.startContainer as Text, offset: range.startOffset };
  }

  const container = range.startContainer as Element;
  const child = container.childNodes[range.startOffset] ?? container.lastChild;
  if (!child) return null;
  if (child.nodeType === Node.TEXT_NODE) {
    return { node: child as Text, offset: 0 };
  }
  const walker = container.ownerDocument.createTreeWalker(child, NodeFilter.SHOW_TEXT);
  const text = walker.nextNode() as Text | null;
  return text ? { node: text, offset: 0 } : null;
};

/**
 * Resolves the complete sentence containing a text selection. This shares the
 * same sentence segmentation used by the hover highlight, but survives after
 * the hover overlay is cleared for a native drag selection.
 */
export const getSentenceRangeFromRange = (range: Range): Range | null => {
  const caret = getTextPositionFromRange(range);
  const doc = range.startContainer.ownerDocument;
  return caret && doc ? getSentenceRangeFromTextPosition(doc, caret) : null;
};

// --- Android hyphenation selection-bounds bug (issue #1553) -----------------
//
// Blink's `LayoutSelection::ComputePaintingSelectionStateForCursor` compares
// the selection's paragraph text-content offsets against each fragment's
// `TextOffset()`. Auto/soft-hyphen fragments are layout-generated text whose
// offsets are self-relative ({0,1}), so a touch selection starting at the
// first character of a paragraph marks EVERY hyphen fragment in it as a
// selection start: the native start handle is painted on the paragraph's last
// hyphen and drag gestures re-anchor the selection base there. The helpers
// below detect that condition so the app can repair the range and suppress
// the broken native handles (touch handles are the only consumer of the bogus
// bounds, so mouse/desktop selections are unaffected).

const isInlineDisplay = (el: Element): boolean => {
  const display = el.ownerDocument.defaultView?.getComputedStyle(el).display ?? '';
  return display === 'inline' || display.startsWith('ruby');
};

// The element establishing the inline formatting context the range starts in.
const getBlockAncestor = (node: Node): Element | null => {
  let el: Element | null =
    node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
  while (el && isInlineDisplay(el)) {
    el = el.parentElement;
  }
  return el;
};

// Whether the range starts at the first character of its paragraph's inline
// content (leading collapsed whitespace does not count: it never reaches the
// paragraph's laid-out text, so the selection still maps to offset 0).
export const isRangeStartAtBlockStart = (range: Range): boolean => {
  const block = getBlockAncestor(range.startContainer);
  if (!block) return false;
  const probe = (block.ownerDocument ?? document).createRange();
  try {
    probe.selectNodeContents(block);
    probe.setEnd(range.startContainer, range.startOffset);
  } catch {
    return false;
  }
  return probe.toString().trim().length === 0;
};

// A generated hyphen is the only way a single text node produces two adjacent
// boxes on the same line where the trailing one is sub-glyph narrow.
const HYPHEN_MAX_EM = 0.6;
const HYPHEN_ADJACENCY_PX = 2;

interface RectLike {
  left: number;
  top: number;
  width: number;
  height: number;
}

export const hasTrailingHyphenRectPattern = (
  rects: RectLike[],
  emPx: number,
  vertical: boolean,
): boolean => {
  for (let i = 1; i < rects.length; i++) {
    const a = rects[i - 1]!;
    const b = rects[i]!;
    const sameLine = vertical
      ? Math.abs(a.left - b.left) < Math.max(a.width, b.width) / 2
      : Math.abs(a.top - b.top) < Math.max(a.height, b.height) / 2;
    if (!sameLine) continue;
    const adjacent = vertical
      ? Math.abs(b.top - (a.top + a.height)) <= HYPHEN_ADJACENCY_PX
      : Math.abs(b.left - (a.left + a.width)) <= HYPHEN_ADJACENCY_PX ||
        Math.abs(a.left - (b.left + b.width)) <= HYPHEN_ADJACENCY_PX;
    if (!adjacent) continue;
    const size = vertical ? b.height : b.width;
    if (size > 0 && size <= emPx * HYPHEN_MAX_EM) return true;
  }
  return false;
};

const blockHasGeneratedHyphens = (block: Element, vertical: boolean): boolean => {
  const doc = block.ownerDocument;
  const win = doc.defaultView;
  if (!win) return false;
  const emPx = parseFloat(win.getComputedStyle(block).fontSize) || 16;
  const walker = doc.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  const probe = doc.createRange();
  let node: Node | null;
  while ((node = walker.nextNode())) {
    if (!(node as Text).data.trim()) continue;
    let rects: RectLike[];
    try {
      probe.selectNodeContents(node);
      rects = Array.from(probe.getClientRects());
    } catch {
      return false;
    }
    if (hasTrailingHyphenRectPattern(rects, emPx, vertical)) return true;
  }
  return false;
};

// Whether painting this selection hits the Blink generated-hyphen bounds bug:
// it starts at the first character of a paragraph that renders hyphens.
export const isHyphenHandleBugProneRange = (range: Range, vertical = false): boolean => {
  const block = getBlockAncestor(range.startContainer);
  if (!block) return false;
  const win = block.ownerDocument.defaultView;
  if (!win) return false;
  const style = win.getComputedStyle(block);
  const mayHyphenate =
    style.getPropertyValue('hyphens') === 'auto' ||
    style.getPropertyValue('-webkit-hyphens') === 'auto' ||
    (block.textContent ?? '').includes('­');
  if (!mayHyphenate) return false;
  if (!isRangeStartAtBlockStart(range)) return false;
  return blockHasGeneratedHyphens(block, vertical);
};

// Window-coordinate position of the selection focus (caret), or null. The book
// content lives in a (possibly very wide, multi-column) iframe translated by the
// pagination offset, so map the caret from iframe space via the iframe element's
// on-screen rect. Used by the corner auto page-turn (the caret is an engagement
// signal) and the keyboard turn-on-cross check.
export const focusCaretWindowPos = (doc: Document, sel: Selection): Point | null => {
  const focusNode = sel.focusNode;
  const win = doc.defaultView;
  if (!focusNode || !win) return null;
  let rect: DOMRect;
  try {
    const range = doc.createRange();
    const offset =
      focusNode.nodeType === Node.TEXT_NODE
        ? Math.min(sel.focusOffset, (focusNode.textContent ?? '').length)
        : sel.focusOffset;
    range.setStart(focusNode, offset);
    range.collapse(true);
    rect = range.getBoundingClientRect();
  } catch {
    return null;
  }
  // An unmeasurable range (e.g. focus on an empty element) collapses to 0,0,0,0.
  if (rect.top === 0 && rect.bottom === 0 && rect.left === 0 && rect.right === 0) return null;
  const feRect = win.frameElement?.getBoundingClientRect();
  return {
    x: (rect.left + rect.right) / 2 + (feRect?.left ?? 0),
    y: (rect.top + rect.bottom) / 2 + (feRect?.top ?? 0),
  };
};

// Rebuild a selection range between a known-good anchor and the caret at a
// point (in `doc` viewport coordinates) — used to restore the range a
// corrupted long-press drag was meant to produce: anchored at the
// gesture-initial position, ending where the finger was. Snapped to word
// boundaries like the native word-granularity drag.
export const rangeFromAnchorToPoint = (
  doc: Document,
  anchorNode: Node,
  anchorOffset: number,
  x: number,
  y: number,
): Range | null => {
  let pointNode: Node | null = null;
  let pointOffset = 0;
  if (doc.caretPositionFromPoint) {
    const pos = doc.caretPositionFromPoint(x, y);
    if (pos) {
      pointNode = pos.offsetNode;
      pointOffset = pos.offset;
    }
  } else if (doc.caretRangeFromPoint) {
    const range = doc.caretRangeFromPoint(x, y);
    if (range) {
      pointNode = range.startContainer;
      pointOffset = range.startOffset;
    }
  }
  if (!pointNode) return null;
  const range = doc.createRange();
  try {
    const anchorPoint = doc.createRange();
    anchorPoint.setStart(anchorNode, anchorOffset);
    anchorPoint.collapse(true);
    const caretPoint = doc.createRange();
    caretPoint.setStart(pointNode, pointOffset);
    caretPoint.collapse(true);
    if (anchorPoint.compareBoundaryPoints(Range.START_TO_START, caretPoint) <= 0) {
      range.setStart(anchorNode, anchorOffset);
      range.setEnd(pointNode, pointOffset);
    } else {
      range.setStart(pointNode, pointOffset);
      range.setEnd(anchorNode, anchorOffset);
    }
  } catch {
    return null;
  }
  if (range.collapsed) return null;
  snapRangeToWords(range);
  return range;
};

// During a long-press drag the bug re-anchors the selection base at the last
// hyphen, dropping the word the gesture started on. If the gesture-initial
// anchor fell out of the final range, rebuild [initial anchor → focus] (the
// focus is where the finger actually went) and snap it to word boundaries
// like the native word-granularity drag would.
export const repairJumpedSelectionRange = (
  sel: Selection,
  initialNode: Node,
  initialOffset: number,
): Range | null => {
  if (sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  const { focusNode, focusOffset } = sel;
  const doc = range.startContainer.ownerDocument;
  if (!focusNode || !doc) return null;
  try {
    if (range.comparePoint(initialNode, initialOffset) === 0) return null;
  } catch {
    return null;
  }
  const repaired = doc.createRange();
  try {
    const initialPoint = doc.createRange();
    initialPoint.setStart(initialNode, initialOffset);
    initialPoint.collapse(true);
    const focusPoint = doc.createRange();
    focusPoint.setStart(focusNode, focusOffset);
    focusPoint.collapse(true);
    if (initialPoint.compareBoundaryPoints(Range.START_TO_START, focusPoint) <= 0) {
      repaired.setStart(initialNode, initialOffset);
      repaired.setEnd(focusNode, focusOffset);
    } else {
      repaired.setStart(focusNode, focusOffset);
      repaired.setEnd(initialNode, initialOffset);
    }
  } catch {
    return null;
  }
  if (repaired.collapsed) return null;
  snapRangeToWords(repaired);
  return repaired;
};

export const getTextFromRange = (range: Range, rejectTags: string[] = []): string => {
  const clonedRange = range.cloneRange();
  const fragment = clonedRange.cloneContents();
  const walker = document.createTreeWalker(
    fragment,
    NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT,
    {
      acceptNode: (node) => {
        const parent = node.parentElement;
        if (rejectTags.includes(parent?.tagName.toLowerCase() || '')) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      },
    },
  );

  // pdf.js inserts <br role="presentation"> between text spans at line endings
  // (see TextLayer#appendText in pdfjs). Without this, multi-line PDF
  // selections collapse adjacent line-final and line-initial words into a
  // single token (e.g. "lastfirst"). Treat <br> as a newline, matching how
  // Selection.toString() handles line breaks in the browser.
  let text = '';
  let node: Node | null;
  while ((node = walker.nextNode())) {
    if (node.nodeType === Node.TEXT_NODE) {
      text += (node as Text).nodeValue ?? '';
    } else if ((node as Element).tagName === 'BR') {
      text += '\n';
    }
  }

  return text;
};

const CONTEXT_PARAGRAPH_SELECTOR = [
  'p',
  'li',
  'blockquote',
  'figcaption',
  'caption',
  'td',
  'th',
  'pre',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
].join(', ');

/**
 * Returns the semantic paragraph containing a selection. EPUBs generally use
 * one of the block elements in {@link CONTEXT_PARAGRAPH_SELECTOR}; when they
 * do not (including PDF text layers), retain the selected text as a safe,
 * bounded fallback rather than treating an entire page as one paragraph.
 */
export const getContextParagraphText = (range: Range): string => {
  const startElement =
    range.startContainer.nodeType === Node.ELEMENT_NODE
      ? (range.startContainer as Element)
      : range.startContainer.parentElement;
  const paragraph = startElement?.closest(CONTEXT_PARAGRAPH_SELECTOR);
  if (!paragraph) return getTextFromRange(range, ['rt', 'rp']).trim();

  const paragraphRange = paragraph.ownerDocument.createRange();
  paragraphRange.selectNodeContents(paragraph);
  return getTextFromRange(paragraphRange, ['rt', 'rp']).trim();
};
