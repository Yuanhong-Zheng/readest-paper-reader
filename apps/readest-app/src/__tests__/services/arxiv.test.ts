import { describe, expect, it, vi } from 'vitest';
import { downloadArxivPdf, getArxivPdfUrl } from '@/services/arxiv';

describe('getArxivPdfUrl', () => {
  it.each([
    ['abstract page', 'https://arxiv.org/abs/2507.09446v1'],
    ['PDF page', 'https://arxiv.org/pdf/2507.09446v1'],
    ['PDF filename', 'https://arxiv.org/pdf/2507.09446v1.pdf'],
    ['www host', 'https://www.arxiv.org/abs/2507.09446v1'],
  ])('normalizes an arXiv %s URL to its PDF download', (_kind, source) => {
    expect(getArxivPdfUrl(source)).toBe('https://arxiv.org/pdf/2507.09446v1');
  });

  it('keeps a legacy arXiv identifier intact', () => {
    expect(getArxivPdfUrl('https://arxiv.org/abs/math.GT/0309136v2')).toBe(
      'https://arxiv.org/pdf/math.GT/0309136v2',
    );
  });

  it.each([
    'https://arxiv.org/html/2507.09446v1',
    'https://arxiv.org/abs/not-an-arxiv-id',
    'https://export.arxiv.org/abs/2507.09446v1',
    'https://example.com/abs/2507.09446v1',
    'not a URL',
  ])('does not handle unrelated URLs: %s', (url) => {
    expect(getArxivPdfUrl(url)).toBeNull();
  });

  it('downloads a recognized arXiv URL with its abstract-page title', async () => {
    const httpFetch = vi.fn(async (url: string) =>
      url.includes('/abs/')
        ? new Response('<meta name="citation_title" content="A Precise arXiv Paper Title" />', {
            status: 200,
          })
        : new Response('%PDF-1.7', { status: 200 }),
    );

    const paper = await downloadArxivPdf('https://arxiv.org/abs/2507.09446v1', httpFetch);

    expect(httpFetch).toHaveBeenCalledWith('https://arxiv.org/pdf/2507.09446v1');
    expect(httpFetch).toHaveBeenCalledWith('https://arxiv.org/abs/2507.09446v1');
    expect(paper).toMatchObject({
      title: 'A Precise arXiv Paper Title',
      file: { name: '2507.09446v1.pdf', type: 'application/pdf' },
    });
    await expect(paper?.file.text()).resolves.toBe('%PDF-1.7');
  });

  it('rejects an HTML response from the arXiv PDF endpoint', async () => {
    const httpFetch = vi.fn(async () => new Response('<html>not a PDF</html>', { status: 200 }));

    await expect(downloadArxivPdf('https://arxiv.org/pdf/2507.09446v1', httpFetch)).rejects.toThrow(
      'arXiv did not return a PDF file',
    );
  });
});
