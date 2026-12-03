import type { AnnotationToolType } from '@/types/annotator';

// Canonical order of every annotation tool. Kept in sync with
// `annotationToolButtons` in AnnotationTools.tsx (asserted by a unit test).
export const ALL_ANNOTATION_TOOL_TYPES: AnnotationToolType[] = [
  'copy',
  'highlight',
  'annotate',
  'search',
  'dictionary',
  'translate',
  'tts',
  'proofread',
  'ai',
  'share',
];

// Default toolbar: the standard annotation and reading-assistance tools.
// 'share' starts hidden in the Available tray per the #4014 design.
export const DEFAULT_ANNOTATION_TOOLBAR_ITEMS: AnnotationToolType[] = [
  'copy',
  'highlight',
  'annotate',
  'search',
  'dictionary',
  'translate',
  'tts',
  'proofread',
  'ai',
];

// Toolbar preferences saved before the AI selection action was introduced.
// A list that exactly matches this order was the generated default, not a
// user-customized layout, so it can safely receive the new default action.
const LEGACY_DEFAULT_ANNOTATION_TOOLBAR_ITEMS: AnnotationToolType[] = [
  'copy',
  'highlight',
  'annotate',
  'search',
  'dictionary',
  'translate',
  'tts',
  'proofread',
];

const isLegacyDefaultToolbar = (items: AnnotationToolType[]): boolean =>
  items.length === LEGACY_DEFAULT_ANNOTATION_TOOLBAR_ITEMS.length &&
  items.every((item, index) => item === LEGACY_DEFAULT_ANNOTATION_TOOLBAR_ITEMS[index]);

// `ask-ai` was persisted by an earlier selection-toolbar implementation.
// Keep accepting it so existing user layouts retain the Ask AI action after
// the internal tool identifier changed to `ai`.
const LEGACY_TOOL_TYPE_ALIASES: Readonly<Record<string, AnnotationToolType>> = {
  'ask-ai': 'ai',
};

const isAnnotationToolType = (type: string): type is AnnotationToolType =>
  ALL_ANNOTATION_TOOL_TYPES.includes(type as AnnotationToolType);

// Drop unknown/duplicate entries; fall back to the default when unset (a
// pre-existing per-book config may not carry the field yet).
const sanitize = (items: AnnotationToolType[] | undefined): AnnotationToolType[] => {
  const source: readonly string[] =
    !items || isLegacyDefaultToolbar(items) ? DEFAULT_ANNOTATION_TOOLBAR_ITEMS : items;
  const seen = new Set<AnnotationToolType>();
  const out: AnnotationToolType[] = [];
  for (const rawType of source) {
    const type = LEGACY_TOOL_TYPE_ALIASES[rawType] ?? rawType;
    if (isAnnotationToolType(type) && !seen.has(type)) {
      seen.add(type);
      out.push(type);
    }
  }
  return out;
};

// Visible tools to render in the live selection toolbar, in order.
export const getToolbarToolTypes = (
  items: AnnotationToolType[] | undefined,
  canShare: boolean,
): AnnotationToolType[] => sanitize(items).filter((type) => canShare || type !== 'share');

// Hidden tools (the "Available" tray), in canonical order.
export const getAvailableToolTypes = (
  items: AnnotationToolType[] | undefined,
  canShare: boolean,
): AnnotationToolType[] => {
  const visible = new Set(sanitize(items));
  return ALL_ANNOTATION_TOOL_TYPES.filter(
    (type) => !visible.has(type) && (canShare || type !== 'share'),
  );
};

// Add `type` to the visible list at `atIndex` (default: end). No-op if present.
export const addToolToToolbar = (
  visible: AnnotationToolType[],
  type: AnnotationToolType,
  atIndex?: number,
): AnnotationToolType[] => {
  if (visible.includes(type)) return visible;
  const next = [...visible];
  next.splice(atIndex ?? next.length, 0, type);
  return next;
};

// Remove `type` from the visible list. No-op if absent.
export const removeToolFromToolbar = (
  visible: AnnotationToolType[],
  type: AnnotationToolType,
): AnnotationToolType[] => visible.filter((type_) => type_ !== type);

// Move `fromType` to where `toType` currently sits within the visible list.
export const reorderToolbar = (
  visible: AnnotationToolType[],
  fromType: AnnotationToolType,
  toType: AnnotationToolType,
): AnnotationToolType[] => {
  const from = visible.indexOf(fromType);
  const to = visible.indexOf(toType);
  if (from < 0 || to < 0 || from === to) return visible;
  const next = [...visible];
  const spliced = next.splice(from, 1);
  next.splice(to, 0, spliced[0]!);
  return next;
};
