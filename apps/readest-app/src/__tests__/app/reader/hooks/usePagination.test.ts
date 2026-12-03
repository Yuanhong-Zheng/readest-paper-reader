import { describe, expect, test, vi } from 'vitest';
import { viewPagination } from '@/app/reader/hooks/usePagination';
import { ViewSettings } from '@/types/book';

describe('viewPagination', () => {
  test('does not turn a scrolled view for a click', () => {
    const view = {
      next: vi.fn(),
      prev: vi.fn(),
      renderer: {
        scrolled: true,
        size: 600,
        getContents: () => [],
      },
    };
    const settings = {
      scrolled: true,
      scrollingOverlap: 0,
      vertical: false,
    } as ViewSettings;

    viewPagination(view as never, settings, 'right', 'click' as never);

    expect(view.next).not.toHaveBeenCalled();
    expect(view.prev).not.toHaveBeenCalled();
  });

  test('continues to page-scroll a scrolled view for an explicit page turn', () => {
    const view = {
      next: vi.fn(),
      prev: vi.fn(),
      renderer: {
        scrolled: true,
        size: 600,
        getContents: () => [],
      },
    };
    const settings = {
      scrolled: true,
      scrollingOverlap: 0,
      vertical: false,
    } as ViewSettings;

    viewPagination(view as never, settings, 'right');

    expect(view.next).toHaveBeenCalledWith(600);
    expect(view.prev).not.toHaveBeenCalled();
  });
});
