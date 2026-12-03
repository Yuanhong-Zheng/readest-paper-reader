import { fetch as tauriFetch } from '@tauri-apps/plugin-http';

const ARXIV_HOSTS = new Set(['arxiv.org', 'www.arxiv.org']);
const ARXIV_ID_RE = /^(?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z-]+)?\/\d{7})(?:v\d+)?$/i;

interface ArxivPdfLink {
  id: string;
  url: string;
}

export interface DownloadedArxivPaper {
  file: File;
  title: string;
}

type HttpFetch = (url: string, init?: RequestInit) => Promise<Response>;

function parseArxivPdfLink(source: string): ArxivPdfLink | null {
  let parsed: URL;
  try {
    parsed = new URL(source);
  } catch {
    return null;
  }

  if (!['http:', 'https:'].includes(parsed.protocol) || !ARXIV_HOSTS.has(parsed.hostname)) {
    return null;
  }

  const match = parsed.pathname.match(/^\/(?:abs|pdf)\/(.+?)\/?$/i);
  if (!match) return null;

  const id = match[1]!.replace(/\.pdf$/i, '');
  if (!ARXIV_ID_RE.test(id)) return null;

  return { id, url: `https://arxiv.org/pdf/${id}` };
}

function parseArxivTitle(html: string, id: string): string {
  const document = new DOMParser().parseFromString(html, 'text/html');
  const metaTitle = document
    .querySelector('meta[name="citation_title"], meta[property="og:title"]')
    ?.getAttribute('content')
    ?.trim();
  if (metaTitle) return metaTitle;

  return document.title.replace(/^\[[^\]]+\]\s*/, '').trim() || id;
}

/**
 * Returns arXiv's canonical PDF endpoint for an abstract or PDF link.
 * Other URLs are intentionally left to the regular web-page clipping flow.
 */
export function getArxivPdfUrl(source: string): string | null {
  return parseArxivPdfLink(source)?.url ?? null;
}

/**
 * Downloads a recognized arXiv paper as a real PDF so it goes through the
 * normal document importer rather than being clipped as a web page.
 */
export async function downloadArxivPdf(
  source: string,
  httpFetch: HttpFetch = tauriFetch,
): Promise<DownloadedArxivPaper | null> {
  const link = parseArxivPdfLink(source);
  if (!link) return null;

  const [response, abstractResponse] = await Promise.all([
    httpFetch(link.url),
    httpFetch(`https://arxiv.org/abs/${link.id}`).catch(() => null),
  ]);
  if (!response.ok) {
    throw new Error(`Could not download arXiv PDF: ${response.status} ${response.statusText}`);
  }

  const bytes = new Uint8Array(await response.arrayBuffer());
  const pdfSignature = new TextDecoder().decode(bytes.subarray(0, 5));
  if (pdfSignature !== '%PDF-') {
    throw new Error('arXiv did not return a PDF file');
  }

  const filename = `${link.id.replaceAll('/', '_')}.pdf`;
  const title = abstractResponse?.ok
    ? parseArxivTitle(await abstractResponse.text(), link.id)
    : link.id;
  return { file: new File([bytes], filename, { type: 'application/pdf' }), title };
}
