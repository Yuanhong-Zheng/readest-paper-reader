import { useCallback, useEffect, useRef } from 'react';
import { Overlayer } from 'foliate-js/overlayer.js';
import { FoliateView } from '@/types/view';
import { getSentenceRangeFromPoint, getWordRangeFromPoint } from '@/utils/sel';

const SENTENCE_HOVER_KEY = 'readest-sentence-hover';
const MOBILE_TAP_MAX_DURATION_MS = 350;
const MOBILE_TAP_MAX_MOVEMENT_PX = 12;

type BoolRef = { current: boolean };

type OverlayerLike = {
  add: (key: string, range: Range, draw: typeof Overlayer.highlight) => void;
  remove: (key: string) => void;
};

type ActiveHighlight = {
  overlayer: OverlayerLike;
  range: Range;
  index: number;
};

type HoveredPoint = {
  doc: Document;
  index: number;
  x: number;
  y: number;
};

type TouchStart = {
  identifier: number;
  clientX: number;
  clientY: number;
  timestamp: number;
  moved: boolean;
};

const isSameRange = (a: Range, b: Range): boolean =>
  a.startContainer === b.startContainer &&
  a.startOffset === b.startOffset &&
  a.endContainer === b.endContainer &&
  a.endOffset === b.endOffset;

/**
 * Draw a non-persistent sentence overlay under the desktop mouse cursor.
 * It deliberately never writes to `document.getSelection()`, leaving native
 * drag selection and the annotation toolbar entirely under their existing
 * event handlers.
 */
export const useSentenceHoverHighlight = (
  view: FoliateView | null,
  isTextSelected: BoolRef,
  isInstantAnnotating: BoolRef,
  vertical: boolean,
  enableTouchSentenceHighlight = false,
) => {
  const activeRef = useRef<ActiveHighlight | null>(null);
  const hoveredPointRef = useRef<HoveredPoint | null>(null);
  const touchStartRef = useRef<TouchStart | null>(null);

  const clear = useCallback(() => {
    const active = activeRef.current;
    if (!active) return;
    active.overlayer.remove(SENTENCE_HOVER_KEY);
    activeRef.current = null;
    hoveredPointRef.current = null;
  }, []);

  const handlePointerDown = useCallback(() => {
    clear();
  }, [clear]);

  const getHoveredSentence = useCallback(() => {
    const active = activeRef.current;
    return active ? { index: active.index, range: active.range.cloneRange() } : null;
  }, []);

  // Sentence hover is deliberately a broader visual target than explain. Keep
  // the last pointer coordinates so a keyboard explain action can resolve the
  // exact word under the cursor, as if it had been double-clicked.
  const getHoveredWord = useCallback(() => {
    const point = hoveredPointRef.current;
    if (!point) return null;
    const range = getWordRangeFromPoint(point.doc, point.x, point.y);
    return range ? { index: point.index, range } : null;
  }, []);

  const showSentenceHighlight = useCallback(
    (doc: Document, index: number, range: Range): boolean => {
      const contents = (view?.renderer.getContents() ?? []) as Array<{
        doc?: Document;
        index?: number;
        overlayer?: OverlayerLike;
      }>;
      const overlayer = contents.find(
        (content) => content.doc === doc && content.index === index,
      )?.overlayer;
      if (!overlayer) return false;

      const active = activeRef.current;
      if (active?.overlayer === overlayer && isSameRange(active.range, range)) return true;
      clear();

      const draw: typeof Overlayer.highlight = (rects, options) => {
        const element = Overlayer.highlight(rects, {
          ...options,
          color: 'currentColor',
          vertical,
        });
        element.style.opacity = '0.16';
        return element;
      };
      overlayer.add(SENTENCE_HOVER_KEY, range, draw);
      activeRef.current = { overlayer, range, index };
      return true;
    },
    [clear, vertical, view],
  );

  const handleMouseMove = useCallback(
    (doc: Document, index: number, event: MouseEvent) => {
      // A mouse button is down means the existing native selection path owns
      // this gesture. Remove our preview but never cancel or prevent the event.
      const selection = doc.getSelection();
      if (
        event.buttons !== 0 ||
        isTextSelected.current ||
        isInstantAnnotating.current ||
        selection?.toString().trim()
      ) {
        clear();
        return;
      }

      const range = getSentenceRangeFromPoint(doc, event.clientX, event.clientY);
      if (!range) {
        clear();
        return;
      }
      if (showSentenceHighlight(doc, index, range)) {
        hoveredPointRef.current = { doc, index, x: event.clientX, y: event.clientY };
      }
    },
    [clear, isInstantAnnotating, isTextSelected, showSentenceHighlight],
  );

  const handleTouchStartAt = useCallback(
    (identifier: number, clientX: number, clientY: number, pointerCount = 1) => {
      if (!enableTouchSentenceHighlight || pointerCount !== 1) {
        touchStartRef.current = null;
        return;
      }
      touchStartRef.current = {
        identifier,
        clientX,
        clientY,
        timestamp: Date.now(),
        moved: false,
      };
    },
    [enableTouchSentenceHighlight],
  );

  const handleTouchMoveAt = useCallback(
    (identifier: number, clientX: number, clientY: number, pointerCount = 1) => {
      const start = touchStartRef.current;
      if (!start || pointerCount !== 1) {
        if (start) start.moved = true;
        return;
      }
      if (identifier !== start.identifier) {
        start.moved = true;
        return;
      }
      if (Math.hypot(clientX - start.clientX, clientY - start.clientY) > MOBILE_TAP_MAX_MOVEMENT_PX) {
        start.moved = true;
      }
    },
    [],
  );

  const handleTouchEndAt = useCallback(
    (doc: Document, index: number, identifier: number, clientX: number, clientY: number): boolean => {
      const start = touchStartRef.current;
      touchStartRef.current = null;
      if (
        !enableTouchSentenceHighlight ||
        !start ||
        identifier !== start.identifier ||
        start.moved ||
        Date.now() - start.timestamp > MOBILE_TAP_MAX_DURATION_MS ||
        isTextSelected.current ||
        isInstantAnnotating.current ||
        doc.getSelection()?.toString().trim()
      ) {
        return false;
      }
      const range = getSentenceRangeFromPoint(doc, clientX, clientY);
      return range ? showSentenceHighlight(doc, index, range) : false;
    },
    [enableTouchSentenceHighlight, isInstantAnnotating, isTextSelected, showSentenceHighlight],
  );

  const handleTouchStart = useCallback(
    (event: TouchEvent) => {
      const touch = event.touches[0];
      if (!touch) {
        touchStartRef.current = null;
        return;
      }
      handleTouchStartAt(touch.identifier, touch.clientX, touch.clientY, event.touches.length);
    },
    [handleTouchStartAt],
  );

  const handleTouchMove = useCallback(
    (event: TouchEvent) => {
      const start = touchStartRef.current;
      const touch = start
        ? Array.from(event.touches).find(({ identifier }) => identifier === start.identifier)
        : event.touches[0];
      if (!touch) {
        if (start) start.moved = true;
        return;
      }
      handleTouchMoveAt(touch.identifier, touch.clientX, touch.clientY, event.touches.length);
    },
    [handleTouchMoveAt],
  );

  const handleTouchEnd = useCallback(
    (doc: Document, index: number, event: TouchEvent): boolean => {
      const start = touchStartRef.current;
      if (!start) return false;
      const touch = Array.from(event.changedTouches).find(
        ({ identifier }) => identifier === start.identifier,
      );
      return touch
        ? handleTouchEndAt(doc, index, touch.identifier, touch.clientX, touch.clientY)
        : false;
    },
    [handleTouchEndAt],
  );

  useEffect(() => clear, [clear]);

  return {
    clearSentenceHoverHighlight: clear,
    getHoveredSentence,
    getHoveredWord,
    handlePointerDown,
    handleMouseMove,
    handleTouchEnd,
    handleTouchEndAt,
    handleTouchMove,
    handleTouchMoveAt,
    handleTouchStart,
    handleTouchStartAt,
  };
};
