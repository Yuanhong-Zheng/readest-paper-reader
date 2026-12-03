import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, renderHook } from '@testing-library/react';

import { useSentenceHoverHighlight } from '@/app/reader/hooks/useSentenceHoverHighlight';
import { getSentenceRangeFromPoint } from '@/utils/sel';

const h = vi.hoisted(() => ({
  highlight: vi.fn(() => document.createElementNS('http://www.w3.org/2000/svg', 'g')),
}));

vi.mock('foliate-js/overlayer.js', () => ({
  Overlayer: { highlight: h.highlight },
}));

const makeDoc = (caretOffset: number) => {
  const doc = document.implementation.createHTMLDocument('book');
  const paragraph = doc.createElement('p');
  const text = doc.createTextNode('First sentence. Second sentence!');
  paragraph.append(text);
  doc.body.append(paragraph);
  Object.assign(doc, {
    getSelection: () => ({ isCollapsed: true, toString: () => '' }),
    caretRangeFromPoint: () => {
      const range = doc.createRange();
      range.setStart(text, caretOffset);
      range.collapse(true);
      return range;
    },
  });
  return { doc, text };
};

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
});

describe('useSentenceHoverHighlight', () => {
  test('draws the sentence under the mouse without creating a native selection', () => {
    const { doc } = makeDoc(19); // "Second sentence!"
    const overlayer = { add: vi.fn(), remove: vi.fn() };
    const view = {
      renderer: {
        getContents: () => [{ doc, index: 0, overlayer }],
      },
    };
    const isTextSelected = { current: false };
    const isInstantAnnotating = { current: false };
    const { result } = renderHook(() =>
      useSentenceHoverHighlight(view as never, isTextSelected, isInstantAnnotating, false),
    );

    result.current.handleMouseMove(doc, 0, { buttons: 0, clientX: 12, clientY: 8 } as MouseEvent);

    expect(overlayer.add).toHaveBeenCalledTimes(1);
    const [, range] = overlayer.add.mock.calls[0]!;
    expect((range as Range).toString()).toBe('Second sentence!');
    expect(doc.getSelection()?.isCollapsed).toBe(true);
  });

  test('exposes the hovered sentence range and section for a keyboard action', () => {
    const { doc } = makeDoc(19); // "Second sentence!"
    const overlayer = { add: vi.fn(), remove: vi.fn() };
    const view = {
      renderer: {
        getContents: () => [{ doc, index: 7, overlayer }],
      },
    };
    const { result } = renderHook(() =>
      useSentenceHoverHighlight(view as never, { current: false }, { current: false }, false),
    );

    result.current.handleMouseMove(doc, 7, { buttons: 0, clientX: 12, clientY: 8 } as MouseEvent);

    const hovered = result.current.getHoveredSentence();
    expect(hovered?.index).toBe(7);
    expect(hovered?.range.toString()).toBe('Second sentence!');

    result.current.clearSentenceHoverHighlight();
    expect(result.current.getHoveredSentence()).toBeNull();
  });

  test('exposes the word under the mouse separately from the sentence preview', () => {
    const { doc } = makeDoc(19); // "Second sentence!"
    const overlayer = { add: vi.fn(), remove: vi.fn() };
    const view = {
      renderer: {
        getContents: () => [{ doc, index: 7, overlayer }],
      },
    };
    const { result } = renderHook(() =>
      useSentenceHoverHighlight(view as never, { current: false }, { current: false }, false),
    );

    result.current.handleMouseMove(doc, 7, { buttons: 0, clientX: 12, clientY: 8 } as MouseEvent);

    const hovered = result.current.getHoveredWord();
    expect(hovered?.index).toBe(7);
    expect(hovered?.range.toString()).toBe('Second');
  });

  test('updates the keyboard target when the mouse moves to another sentence', () => {
    const { doc, text } = makeDoc(3); // "First sentence."
    const overlayer = { add: vi.fn(), remove: vi.fn() };
    const view = {
      renderer: {
        getContents: () => [{ doc, index: 0, overlayer }],
      },
    };
    const { result } = renderHook(() =>
      useSentenceHoverHighlight(view as never, { current: false }, { current: false }, false),
    );

    result.current.handleMouseMove(doc, 0, { buttons: 0, clientX: 12, clientY: 8 } as MouseEvent);
    expect(result.current.getHoveredSentence()?.range.toString()).toBe('First sentence.');

    Object.assign(doc, {
      caretRangeFromPoint: () => {
        const range = doc.createRange();
        range.setStart(text, 19);
        range.collapse(true);
        return range;
      },
    });
    result.current.handleMouseMove(doc, 0, { buttons: 0, clientX: 18, clientY: 8 } as MouseEvent);

    expect(result.current.getHoveredSentence()?.range.toString()).toBe('Second sentence!');
  });

  test('turns a short single-finger touch into a temporary sentence target on mobile', () => {
    const { doc } = makeDoc(19); // "Second sentence!"
    const overlayer = { add: vi.fn(), remove: vi.fn() };
    const view = {
      renderer: {
        getContents: () => [{ doc, index: 2, overlayer }],
      },
    };
    const { result } = renderHook(() =>
      useSentenceHoverHighlight(view as never, { current: false }, { current: false }, false, true),
    );
    const touch = { identifier: 1, clientX: 12, clientY: 8 };

    result.current.handleTouchStart({ touches: [touch] } as unknown as TouchEvent);
    const handled = result.current.handleTouchEnd(doc, 2, {
      changedTouches: [touch],
      touches: [],
    } as unknown as TouchEvent);

    expect(handled).toBe(true);
    expect(result.current.getHoveredSentence()?.index).toBe(2);
    expect(result.current.getHoveredSentence()?.range.toString()).toBe('Second sentence!');
    expect(overlayer.add).toHaveBeenCalledTimes(1);
  });

  test('leaves a moved touch available for the reader scroll or page-turn gesture', () => {
    const { doc } = makeDoc(19);
    const overlayer = { add: vi.fn(), remove: vi.fn() };
    const view = { renderer: { getContents: () => [{ doc, index: 0, overlayer }] } };
    const { result } = renderHook(() =>
      useSentenceHoverHighlight(view as never, { current: false }, { current: false }, false, true),
    );
    const start = { identifier: 1, clientX: 12, clientY: 8 };
    const end = { identifier: 1, clientX: 40, clientY: 8 };

    result.current.handleTouchStart({ touches: [start] } as unknown as TouchEvent);
    result.current.handleTouchMove({ touches: [end] } as unknown as TouchEvent);
    const handled = result.current.handleTouchEnd(doc, 0, {
      changedTouches: [end],
      touches: [],
    } as unknown as TouchEvent);

    expect(handled).toBe(false);
    expect(overlayer.add).not.toHaveBeenCalled();
  });

  test('clears its temporary overlay before a pointer drag can select text', () => {
    const { doc } = makeDoc(3);
    const overlayer = { add: vi.fn(), remove: vi.fn() };
    const view = {
      renderer: {
        getContents: () => [{ doc, index: 0, overlayer }],
      },
    };
    const { result } = renderHook(() =>
      useSentenceHoverHighlight(view as never, { current: false }, { current: false }, false),
    );

    result.current.handleMouseMove(doc, 0, { buttons: 0, clientX: 12, clientY: 8 } as MouseEvent);
    result.current.handlePointerDown();

    expect(overlayer.remove).toHaveBeenCalledTimes(1);
    expect(doc.getSelection()?.isCollapsed).toBe(true);
  });

  test('keeps a sentence intact when it crosses inline document markup', () => {
    const doc = document.implementation.createHTMLDocument('book');
    const paragraph = doc.createElement('p');
    const first = doc.createTextNode('First ');
    const emphasis = doc.createElement('em');
    const second = doc.createTextNode('sentence.');
    emphasis.append(second);
    paragraph.append(first, emphasis);
    doc.body.append(paragraph);
    Object.assign(doc, {
      getSelection: () => ({ isCollapsed: true, toString: () => '' }),
      caretRangeFromPoint: () => {
        const range = doc.createRange();
        range.setStart(second, 2);
        range.collapse(true);
        return range;
      },
    });
    const overlayer = { add: vi.fn(), remove: vi.fn() };
    const view = {
      renderer: { getContents: () => [{ doc, index: 0, overlayer }] },
    };
    const { result } = renderHook(() =>
      useSentenceHoverHighlight(view as never, { current: false }, { current: false }, false),
    );

    result.current.handleMouseMove(doc, 0, { buttons: 0, clientX: 12, clientY: 8 } as MouseEvent);

    const [, range] = overlayer.add.mock.calls[0]!;
    expect((range as Range).toString()).toBe('First sentence.');
  });

  test('keeps the paper title separate from the author and abstract text in a PDF text layer', () => {
    const doc = document.implementation.createHTMLDocument('paper');
    const textLayer = doc.createElement('div');
    textLayer.className = 'textLayer';
    doc.body.append(textLayer);
    const addSpan = (text: string, left: number, top: number) => {
      const span = doc.createElement('span');
      const node = doc.createTextNode(text);
      span.append(node);
      span.getBoundingClientRect = () =>
        ({ left, top, right: left + 240, bottom: top + 12, width: 240, height: 12 }) as DOMRect;
      textLayer.append(span);
      return node;
    };
    // Page 1 of "Efficient Multi-Person Motion Prediction by Lightweight
    // Spatial and Temporal Interactions". PDF.js emits these as adjacent spans
    // with neither a DOM whitespace node nor a paragraph wrapper.
    const titleStart = addSpan(
      'Efficient Multi-Person Motion Prediction by Lightweight Spatial and Temporal',
      64,
      20,
    );
    const titleEnd = addSpan('Interactions', 269, 38);
    addSpan('Alex Chen', 189, 76);
    addSpan('Abstract', 154, 156);
    addSpan('3D multi-person motion prediction is a highly complex task,', 58, 180);
    Object.assign(doc, {
      caretRangeFromPoint: () => {
        const range = doc.createRange();
        range.setStart(titleEnd, 4);
        range.collapse(true);
        return range;
      },
    });

    const range = getSentenceRangeFromPoint(doc, 270, 40);

    expect(range?.startContainer).toBe(titleStart);
    expect(range?.endContainer).toBe(titleEnd);
    expect(range?.endOffset).toBe(titleEnd.data.length);
  });

  test('restores the missing PDF line-break space before segmenting a sentence', () => {
    const doc = document.implementation.createHTMLDocument('paper');
    const textLayer = doc.createElement('div');
    textLayer.className = 'textLayer';
    doc.body.append(textLayer);
    const addSpan = (text: string, top: number) => {
      const span = doc.createElement('span');
      const node = doc.createTextNode(text);
      span.append(node);
      span.getBoundingClientRect = () =>
        ({ left: 58, top, right: 294, bottom: top + 12, width: 236, height: 12 }) as DOMRect;
      textLayer.append(span);
      return node;
    };
    const first = addSpan('The agents interact.', 100);
    const second = addSpan('Moreover, they share motion context.', 112);
    Object.assign(doc, {
      caretRangeFromPoint: () => {
        const range = doc.createRange();
        range.setStart(second, 3);
        range.collapse(true);
        return range;
      },
    });

    const range = getSentenceRangeFromPoint(doc, 80, 114);

    expect(range?.startContainer).toBe(second);
    expect(range?.endContainer).toBe(second);
    expect(range?.endOffset).toBe(second.data.length);
    expect(range?.toString()).not.toContain(first.data);
  });

  test('does not join two PDF columns that share a visual row', () => {
    const doc = document.implementation.createHTMLDocument('paper');
    const textLayer = doc.createElement('div');
    textLayer.className = 'textLayer';
    doc.body.append(textLayer);
    const addSpan = (text: string, left: number) => {
      const span = doc.createElement('span');
      const node = doc.createTextNode(text);
      span.append(node);
      span.getBoundingClientRect = () =>
        ({ left, top: 100, right: left + 236, bottom: 112, width: 236, height: 12 }) as DOMRect;
      textLayer.append(span);
      return node;
    };
    const leftColumn = addSpan('Left column sentence fragment', 58);
    const rightColumn = addSpan('Right column sentence.', 317);
    Object.assign(doc, {
      caretRangeFromPoint: () => {
        const range = doc.createRange();
        range.setStart(leftColumn, 6);
        range.collapse(true);
        return range;
      },
    });

    const range = getSentenceRangeFromPoint(doc, 80, 104);

    expect(range?.startContainer).toBe(leftColumn);
    expect(range?.endContainer).toBe(leftColumn);
    expect(range?.toString()).not.toContain(rightColumn.data);
  });

  test('keeps a common English title abbreviation with the following name', () => {
    const doc = document.implementation.createHTMLDocument('paper');
    const textLayer = doc.createElement('div');
    textLayer.className = 'textLayer';
    doc.body.append(textLayer);
    const addSpan = (text: string, top: number) => {
      const span = doc.createElement('span');
      const node = doc.createTextNode(text);
      span.append(node);
      span.getBoundingClientRect = () =>
        ({ left: 58, top, right: 294, bottom: top + 12, width: 236, height: 12 }) as DOMRect;
      textLayer.append(span);
      return node;
    };
    const first = addSpan('Dr. Smith proposes a lightweight model.', 100);
    const second = addSpan('The model uses spatial interactions.', 112);
    Object.assign(doc, {
      caretRangeFromPoint: () => {
        const range = doc.createRange();
        range.setStart(first, 1);
        range.collapse(true);
        return range;
      },
    });

    const range = getSentenceRangeFromPoint(doc, 60, 104);

    expect(range?.startContainer).toBe(first);
    expect(range?.endContainer).toBe(first);
    expect(range?.toString()).toBe('Dr. Smith proposes a lightweight model.');
    expect(range?.toString()).not.toContain(second.data);
  });

  test('keeps CJK PDF spans within their punctuation-delimited sentence', () => {
    const doc = document.implementation.createHTMLDocument('paper');
    const textLayer = doc.createElement('div');
    textLayer.className = 'textLayer';
    textLayer.lang = 'zh-CN';
    doc.body.append(textLayer);
    const addSpan = (text: string, top: number) => {
      const span = doc.createElement('span');
      const node = doc.createTextNode(text);
      span.append(node);
      span.getBoundingClientRect = () =>
        ({ left: 58, top, right: 294, bottom: top + 12, width: 236, height: 12 }) as DOMRect;
      textLayer.append(span);
      return node;
    };
    const first = addSpan('这是第一', 100);
    const firstEnd = addSpan('句话。', 112);
    const second = addSpan('这是第二句话。', 124);
    Object.assign(doc, {
      caretRangeFromPoint: () => {
        const range = doc.createRange();
        range.setStart(firstEnd, 1);
        range.collapse(true);
        return range;
      },
    });

    const range = getSentenceRangeFromPoint(doc, 80, 114);

    expect(range?.startContainer).toBe(first);
    expect(range?.endContainer).toBe(firstEnd);
    expect(range?.toString()).not.toContain(second.data);
  });

  test('rebuilds cached PDF runs after PDF.js replaces a text layer during zoom', () => {
    const doc = document.implementation.createHTMLDocument('paper');
    const textLayer = doc.createElement('div');
    textLayer.className = 'textLayer';
    doc.body.append(textLayer);
    const addSpan = (text: string) => {
      const span = doc.createElement('span');
      const node = doc.createTextNode(text);
      span.append(node);
      span.getBoundingClientRect = () =>
        ({ left: 58, top: 100, right: 294, bottom: 112, width: 236, height: 12 }) as DOMRect;
      textLayer.append(span);
      return node;
    };
    const first = addSpan('Old page sentence.');
    Object.assign(doc, {
      caretRangeFromPoint: () => {
        const range = doc.createRange();
        range.setStart(first, 2);
        range.collapse(true);
        return range;
      },
    });
    expect(getSentenceRangeFromPoint(doc, 80, 104)?.toString()).toBe('Old page sentence.');

    textLayer.replaceChildren();
    const refreshed = addSpan('New zoomed sentence.');
    Object.assign(doc, {
      caretRangeFromPoint: () => {
        const range = doc.createRange();
        range.setStart(refreshed, 2);
        range.collapse(true);
        return range;
      },
    });

    expect(getSentenceRangeFromPoint(doc, 80, 104)?.toString()).toBe('New zoomed sentence.');
  });

  test('joins ordinary same-line PDF fragments that make up one sentence', () => {
    const doc = document.implementation.createHTMLDocument('paper');
    const textLayer = doc.createElement('div');
    textLayer.className = 'textLayer';
    doc.body.append(textLayer);
    const addSpan = (text: string, left: number, width: number) => {
      const span = doc.createElement('span');
      const node = doc.createTextNode(text);
      span.append(node);
      span.getBoundingClientRect = () =>
        ({ left, top: 100, right: left + width, bottom: 112, width, height: 12 }) as DOMRect;
      textLayer.append(span);
      return node;
    };
    const first = addSpan('The lightweight', 58, 86);
    const second = addSpan(' model predicts motion.', 148, 124);
    Object.assign(doc, {
      caretRangeFromPoint: () => {
        const range = doc.createRange();
        range.setStart(second, 4);
        range.collapse(true);
        return range;
      },
    });

    const range = getSentenceRangeFromPoint(doc, 150, 104);

    expect(range?.startContainer).toBe(first);
    expect(range?.endContainer).toBe(second);
    expect(range?.toString()).toBe('The lightweight model predicts motion.');
  });

  test('keeps a hyphenated word together across adjacent PDF lines', () => {
    const doc = document.implementation.createHTMLDocument('paper');
    const textLayer = doc.createElement('div');
    textLayer.className = 'textLayer';
    doc.body.append(textLayer);
    const addSpan = (text: string, top: number) => {
      const span = doc.createElement('span');
      const node = doc.createTextNode(text);
      span.append(node);
      span.getBoundingClientRect = () =>
        ({ left: 58, top, right: 294, bottom: top + 12, width: 236, height: 12 }) as DOMRect;
      textLayer.append(span);
      return node;
    };
    const first = addSpan('The interaction is compu-', 100);
    const second = addSpan('tationally efficient.', 112);
    Object.assign(doc, {
      caretRangeFromPoint: () => {
        const range = doc.createRange();
        range.setStart(second, 4);
        range.collapse(true);
        return range;
      },
    });

    const range = getSentenceRangeFromPoint(doc, 80, 114);

    expect(range?.startContainer).toBe(first);
    expect(range?.endContainer).toBe(second);
    expect(range?.toString()).toBe('The interaction is compu-tationally efficient.');
  });

  test('does not cross a large PDF paragraph gap even without terminal punctuation', () => {
    const doc = document.implementation.createHTMLDocument('paper');
    const textLayer = doc.createElement('div');
    textLayer.className = 'textLayer';
    doc.body.append(textLayer);
    const addSpan = (text: string, top: number) => {
      const span = doc.createElement('span');
      const node = doc.createTextNode(text);
      span.append(node);
      span.getBoundingClientRect = () =>
        ({ left: 58, top, right: 294, bottom: top + 12, width: 236, height: 12 }) as DOMRect;
      textLayer.append(span);
      return node;
    };
    const first = addSpan('A caption fragment without punctuation', 100);
    const nextParagraph = addSpan('The next paragraph starts here.', 150);
    Object.assign(doc, {
      caretRangeFromPoint: () => {
        const range = doc.createRange();
        range.setStart(first, 3);
        range.collapse(true);
        return range;
      },
    });

    const range = getSentenceRangeFromPoint(doc, 80, 104);

    expect(range?.startContainer).toBe(first);
    expect(range?.endContainer).toBe(first);
    expect(range?.toString()).not.toContain(nextParagraph.data);
  });

  test('keeps prose before a display equation out of the formula and following explanation', () => {
    const doc = document.implementation.createHTMLDocument('paper');
    const textLayer = doc.createElement('div');
    textLayer.className = 'textLayer';
    doc.body.append(textLayer);
    const addSpan = (text: string, left: number, top: number, width: number, height = 12) => {
      const span = doc.createElement('span');
      const node = doc.createTextNode(text);
      span.append(node);
      span.getBoundingClientRect = () =>
        ({ left, top, right: left + width, bottom: top + height, width, height }) as DOMRect;
      textLayer.append(span);
      return node;
    };
    const introduction = addSpan('The model uses the following structured representation:', 58, 100, 236);
    addSpan('Z', 104, 120, 9);
    addSpan('=', 116, 120, 8);
    addSpan('X', 127, 120, 9);
    addSpan('′′', 137, 124, 8, 8);
    addSpan('W', 148, 120, 10);
    addSpan('0', 160, 119, 6, 8);
    addSpan('∈', 172, 120, 10);
    addSpan('C', 187, 120, 10);
    addSpan('(1)', 282, 120, 14);
    addSpan('where', 58, 140, 28);
    addSpan('W', 90, 140, 10);
    addSpan('0', 101, 139, 6, 8);
    addSpan('and C are learnable parameters.', 111, 140, 160);
    Object.assign(doc, {
      caretRangeFromPoint: () => {
        const range = doc.createRange();
        range.setStart(introduction, 12);
        range.collapse(true);
        return range;
      },
    });

    const range = getSentenceRangeFromPoint(doc, 100, 104);

    expect(range?.toString()).toBe(introduction.data);
  });

  test('highlights a display equation and its number without swallowing adjacent prose', () => {
    const doc = document.implementation.createHTMLDocument('paper');
    const textLayer = doc.createElement('div');
    textLayer.className = 'textLayer';
    doc.body.append(textLayer);
    const addSpan = (text: string, left: number, top: number, width: number, height = 12) => {
      const span = doc.createElement('span');
      const node = doc.createTextNode(text);
      span.append(node);
      span.getBoundingClientRect = () =>
        ({ left, top, right: left + width, bottom: top + height, width, height }) as DOMRect;
      textLayer.append(span);
      return node;
    };
    const introduction = addSpan('The model uses the following structured representation:', 58, 100, 236);
    const formulaStart = addSpan('Z', 104, 120, 9);
    addSpan('=', 116, 120, 8);
    addSpan('X', 127, 120, 9);
    addSpan('′′', 137, 124, 8, 8);
    addSpan('W', 148, 120, 10);
    addSpan('0', 160, 119, 6, 8);
    addSpan('∈', 172, 120, 10);
    addSpan('C', 187, 120, 10);
    const equationNumber = addSpan('(1)', 282, 120, 14);
    const explanation = addSpan('where W', 58, 140, 42);
    addSpan('0', 101, 139, 6, 8);
    addSpan(' and C are learnable parameters.', 108, 140, 164);
    Object.assign(doc, {
      caretRangeFromPoint: () => {
        const range = doc.createRange();
        range.setStart(formulaStart, 0);
        range.collapse(true);
        return range;
      },
    });

    const range = getSentenceRangeFromPoint(doc, 106, 124);

    expect(range?.startContainer).toBe(formulaStart);
    expect(range?.endContainer).toBe(equationNumber);
    expect(range?.endOffset).toBe(equationNumber.data.length);
    expect(range?.toString()).not.toContain(introduction.data);
    expect(range?.toString()).not.toContain(explanation.data);
  });

  test('keeps inline mathematical notation inside its surrounding prose sentence', () => {
    const doc = document.implementation.createHTMLDocument('paper');
    const textLayer = doc.createElement('div');
    textLayer.className = 'textLayer';
    doc.body.append(textLayer);
    const addSpan = (text: string, left: number, width: number, height = 12) => {
      const span = doc.createElement('span');
      const node = doc.createTextNode(text);
      span.append(node);
      span.getBoundingClientRect = () =>
        ({ left, top: 100, right: left + width, bottom: 100 + height, width, height }) as DOMRect;
      textLayer.append(span);
      return node;
    };
    const start = addSpan('The projected state ', 58, 104);
    const x = addSpan('X', 164, 9);
    addSpan('=', 176, 8);
    addSpan('f', 187, 7);
    addSpan('(', 196, 6);
    addSpan('x', 205, 7);
    addSpan(')', 215, 6);
    const end = addSpan(' improves accuracy. The next sentence stays separate.', 224, 250);
    Object.assign(doc, {
      caretRangeFromPoint: () => {
        const range = doc.createRange();
        range.setStart(x, 0);
        range.collapse(true);
        return range;
      },
    });

    const range = getSentenceRangeFromPoint(doc, 166, 104);

    expect(range?.startContainer).toBe(start);
    expect(range?.endContainer).toBe(end);
    expect(range?.toString()).toBe('The projected state X=f(x) improves accuracy.');
  });

  test('does not absorb neighbouring-column prose into a numbered display equation', () => {
    const doc = document.implementation.createHTMLDocument('paper');
    const textLayer = doc.createElement('div');
    textLayer.className = 'textLayer';
    doc.body.append(textLayer);
    const addSpan = (text: string, left: number, width: number, height = 12) => {
      const span = doc.createElement('span');
      const node = doc.createTextNode(text);
      span.append(node);
      span.getBoundingClientRect = () =>
        ({ left, top: 100, right: left + width, bottom: 100 + height, width, height }) as DOMRect;
      textLayer.append(span);
      return node;
    };
    addSpan('Z', 104, 9);
    addSpan('=', 116, 8);
    addSpan('X', 127, 9);
    addSpan('′′', 137, 8, 8);
    addSpan('∈', 150, 10);
    addSpan('C', 165, 10);
    addSpan('(1)', 282, 14);
    const rightColumn = addSpan('The right column remains a separate sentence.', 317, 236);
    Object.assign(doc, {
      caretRangeFromPoint: () => {
        const range = doc.createRange();
        range.setStart(rightColumn, 8);
        range.collapse(true);
        return range;
      },
    });

    const range = getSentenceRangeFromPoint(doc, 330, 104);

    expect(range?.startContainer).toBe(rightColumn);
    expect(range?.endContainer).toBe(rightColumn);
    expect(range?.toString()).toBe(rightColumn.data);
  });

  test('continues a mathematical explanation onto the next left-aligned PDF line', () => {
    const doc = document.implementation.createHTMLDocument('paper');
    const textLayer = doc.createElement('div');
    textLayer.className = 'textLayer';
    doc.body.append(textLayer);
    const addSpan = (text: string, left: number, top: number, width: number) => {
      const span = doc.createElement('span');
      const node = doc.createTextNode(text);
      span.append(node);
      span.getBoundingClientRect = () =>
        ({ left, top, right: left + width, bottom: top + 12, width, height: 12 }) as DOMRect;
      textLayer.append(span);
      return node;
    };
    const first = addSpan('where W₀ ∈ R³ are learnable parame-', 206, 100, 88);
    const second = addSpan('ters shared across all individuals.', 58, 112, 136);
    Object.assign(doc, {
      caretRangeFromPoint: () => {
        const range = doc.createRange();
        range.setStart(first, 8);
        range.collapse(true);
        return range;
      },
    });

    const range = getSentenceRangeFromPoint(doc, 220, 104);

    expect(range?.startContainer).toBe(first);
    expect(range?.endContainer).toBe(second);
    expect(range?.toString()).toBe(`${first.data}${second.data}`);
  });

  test('keeps a multiline display equation with a lower equation number separate from its explanation', () => {
    const doc = document.implementation.createHTMLDocument('paper');
    const textLayer = doc.createElement('div');
    textLayer.className = 'textLayer';
    doc.body.append(textLayer);
    const addSpan = (text: string, left: number, top: number, width: number, height = 12) => {
      const span = doc.createElement('span');
      const node = doc.createTextNode(text);
      span.append(node);
      span.getBoundingClientRect = () =>
        ({ left, top, right: left + width, bottom: top + height, width, height }) as DOMRect;
      textLayer.append(span);
      return node;
    };
    const formulaStart = addSpan('L', 104, 100, 9);
    addSpan('=', 116, 100, 8);
    addSpan('∥', 128, 100, 8);
    addSpan('X', 140, 100, 9);
    addSpan('−', 153, 100, 8);
    addSpan('X', 165, 100, 9);
    addSpan('∥', 178, 100, 8);
    addSpan('2', 188, 104, 6, 8);
    const equationNumber = addSpan('(15)', 278, 124, 17);
    const explanation = addSpan('where the loss is computed as follows:', 58, 140, 236);
    Object.assign(doc, {
      caretRangeFromPoint: () => {
        const range = doc.createRange();
        range.setStart(equationNumber, 2);
        range.collapse(true);
        return range;
      },
    });

    const range = getSentenceRangeFromPoint(doc, 282, 128);

    expect(range?.startContainer).toBe(formulaStart);
    expect(range?.endContainer).toBe(equationNumber);
    expect(range?.endOffset).toBe(equationNumber.data.length);
    expect(range?.toString()).not.toContain(explanation.data);
  });

  test('recognizes adjacent symbolic assignments as one display equation rather than prose words', () => {
    const doc = document.implementation.createHTMLDocument('paper');
    const textLayer = doc.createElement('div');
    textLayer.className = 'textLayer';
    doc.body.append(textLayer);
    const addSpan = (text: string, left: number, width: number, height = 12) => {
      const span = doc.createElement('span');
      const node = doc.createTextNode(text);
      span.append(node);
      span.getBoundingClientRect = () =>
        ({ left, top: 100, right: left + width, bottom: 100 + height, width, height }) as DOMRect;
      textLayer.append(span);
      return node;
    };
    const formulaStart = addSpan('S', 96, 8);
    addSpan('=', 106, 8);
    addSpan('Z', 117, 8);
    addSpan('g', 126, 5, 8);
    addSpan('W', 133, 10);
    addSpan('S', 143, 6, 8);
    addSpan('+', 152, 8);
    addSpan('b', 163, 6);
    addSpan('S', 169, 6, 8);
    addSpan(',', 177, 4);
    addSpan('H', 190, 9);
    addSpan('=', 202, 8);
    addSpan('Z', 213, 8);
    addSpan('g', 222, 5, 8);
    addSpan('W', 229, 10);
    addSpan('H', 239, 7, 8);
    addSpan('+', 249, 8);
    addSpan('b', 260, 6);
    addSpan('H', 266, 7, 8);
    addSpan(',', 276, 4);
    const equationNumber = addSpan('(4)', 303, 12);
    Object.assign(doc, {
      caretRangeFromPoint: () => {
        const range = doc.createRange();
        range.setStart(equationNumber, 1);
        range.collapse(true);
        return range;
      },
    });

    const range = getSentenceRangeFromPoint(doc, 306, 104);

    expect(range?.startContainer).toBe(formulaStart);
    expect(range?.endContainer).toBe(equationNumber);
    expect(range?.toString()).toContain('H=ZgWH+bH,');
  });

  test('keeps a vertically split formula tail with addition attached to its equation number', () => {
    const doc = document.implementation.createHTMLDocument('paper');
    const textLayer = doc.createElement('div');
    textLayer.className = 'textLayer';
    doc.body.append(textLayer);
    const addSpan = (text: string, left: number, top: number, width: number, height = 12) => {
      const span = doc.createElement('span');
      const node = doc.createTextNode(text);
      span.append(node);
      span.getBoundingClientRect = () =>
        ({ left, top, right: left + width, bottom: top + height, width, height }) as DOMRect;
      textLayer.append(span);
      return node;
    };
    const formulaStart = addSpan('Z', 392, 100, 8);
    addSpan('∗', 401, 104, 5, 8);
    addSpan('l', 407, 100, 5, 8);
    addSpan('=', 414, 100, 8);
    addSpan('Z', 425, 100, 8);
    addSpan('′', 434, 104, 4, 8);
    addSpan('l', 444, 112, 5, 8);
    addSpan('+', 451, 108, 8);
    addSpan('τ', 462, 108, 6);
    addSpan('(', 471, 108, 5);
    addSpan('D', 478, 108, 8);
    addSpan('))', 488, 108, 8);
    addSpan(',', 498, 108, 4);
    const equationNumber = addSpan('(8)', 542, 108, 12);
    Object.assign(doc, {
      caretRangeFromPoint: () => {
        const range = doc.createRange();
        range.setStart(equationNumber, 1);
        range.collapse(true);
        return range;
      },
    });

    const range = getSentenceRangeFromPoint(doc, 546, 112);

    expect(range?.startContainer).toBe(formulaStart);
    expect(range?.endContainer).toBe(equationNumber);
    expect(range?.toString()).toContain('l+τ(D)),');
  });

  test('keeps a non-operator formula suffix between a display equation and its number', () => {
    const doc = document.implementation.createHTMLDocument('paper');
    const textLayer = doc.createElement('div');
    textLayer.className = 'textLayer';
    doc.body.append(textLayer);
    const addSpan = (text: string, left: number, top: number, width: number, height = 12) => {
      const span = doc.createElement('span');
      const node = doc.createTextNode(text);
      span.append(node);
      span.getBoundingClientRect = () =>
        ({ left, top, right: left + width, bottom: top + height, width, height }) as DOMRect;
      textLayer.append(span);
      return node;
    };
    const formulaStart = addSpan('v', 188, 100, 6);
    addSpan('=', 198, 100, 8);
    addSpan('y', 210, 100, 6);
    addSpan('t', 217, 104, 5, 8);
    const suffix = addSpan('.', 258, 118, 4);
    const equationNumber = addSpan('(16)', 283, 118, 17);
    Object.assign(doc, {
      caretRangeFromPoint: () => {
        const range = doc.createRange();
        range.setStart(equationNumber, 2);
        range.collapse(true);
        return range;
      },
    });

    const range = getSentenceRangeFromPoint(doc, 287, 122);

    expect(range?.startContainer).toBe(formulaStart);
    expect(range?.endContainer).toBe(equationNumber);
    expect(range?.toString()).toContain(suffix.data);
  });

  test('does not draw a hover sentence while a native text selection exists', () => {
    const { doc } = makeDoc(19);
    const overlayer = { add: vi.fn(), remove: vi.fn() };
    const view = { renderer: { getContents: () => [{ doc, index: 0, overlayer }] } };
    Object.assign(doc, {
      getSelection: () => ({ isCollapsed: false, toString: () => 'selected text' }),
    });
    const { result } = renderHook(() =>
      useSentenceHoverHighlight(view as never, { current: false }, { current: false }, false),
    );

    result.current.handleMouseMove(doc, 0, { buttons: 0, clientX: 12, clientY: 8 } as MouseEvent);

    expect(overlayer.add).not.toHaveBeenCalled();
  });
});
