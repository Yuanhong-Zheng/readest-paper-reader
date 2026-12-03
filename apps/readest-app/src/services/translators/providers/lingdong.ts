import { fetch as tauriFetch } from '@tauri-apps/plugin-http';
import { isTauriAppPlatform } from '@/services/environment';
import { normalizeToShortLang } from '@/utils/lang';
import { TranslationProvider } from '../types';

const LINGDONG_API_ENDPOINT = 'https://ldfy.cc/translation/language/batchTranslate';

interface LingDongResponse {
  code?: number;
  msg?: string;
  data?: {
    translations?: Array<{
      translatedText?: string;
    }>;
  };
}

export const lingDongProvider: TranslationProvider = {
  name: 'lingdong',
  label: 'LingDong',
  translate: async (
    texts: string[],
    sourceLang: string,
    targetLang: string,
    _token?: string | null,
    _useCache?: boolean,
    apiKey?: string,
  ): Promise<string[]> => {
    if (!texts.length) return [];

    const key = apiKey?.trim();
    if (!key) {
      throw new Error('LingDong API key is required');
    }

    const fetchImpl = isTauriAppPlatform() ? tauriFetch : window.fetch;
    const response = await fetchImpl(LINGDONG_API_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        text: texts,
        sourceLang: normalizeToShortLang(sourceLang).toLowerCase() || 'auto',
        targetLang: normalizeToShortLang(targetLang).toLowerCase(),
        type: '1',
      }),
    });

    const data = (await response.json()) as LingDongResponse;
    if (!response.ok || data.code !== 200) {
      throw new Error(data.msg || `LingDong translation failed with status ${response.status}`);
    }

    const translations = data.data?.translations;
    if (!translations) {
      throw new Error('Invalid response from LingDong translation service');
    }

    return texts.map((text, index) => translations[index]?.translatedText ?? text);
  },
};
