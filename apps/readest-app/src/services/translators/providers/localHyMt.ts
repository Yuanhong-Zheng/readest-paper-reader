import { fetch as tauriFetch } from '@tauri-apps/plugin-http';
import { isTauriAppPlatform } from '@/services/environment';
import { useSettingsStore } from '@/store/settingsStore';
import { normalizeToShortLang } from '@/utils/lang';
import { TranslationProvider } from '../types';

export const DEFAULT_LOCAL_HY_MT_ENDPOINT = 'http://127.0.0.1:8088/v1/chat/completions';
// `default_model` is mlx-lm's alias for the model configured on the server.
export const DEFAULT_LOCAL_HY_MT_MODEL = 'default_model';

const HY_MT_LANGUAGE_NAMES: Record<string, string> = {
  ar: '阿拉伯语',
  bn: '孟加拉语',
  bo: '藏语',
  cs: '捷克语',
  de: '德语',
  en: '英语',
  es: '西班牙语',
  fa: '波斯语',
  fr: '法语',
  gu: '古吉拉特语',
  he: '希伯来语',
  hi: '印地语',
  id: '印尼语',
  it: '意大利语',
  ja: '日语',
  kk: '哈萨克语',
  km: '高棉语',
  ko: '韩语',
  mn: '蒙古语',
  mr: '马拉地语',
  ms: '马来语',
  my: '缅甸语',
  nl: '荷兰语',
  pl: '波兰语',
  pt: '葡萄牙语',
  ru: '俄语',
  ta: '泰米尔语',
  te: '泰卢固语',
  th: '泰语',
  tl: '菲律宾语',
  tr: '土耳其语',
  ug: '维吾尔语',
  uk: '乌克兰语',
  ur: '乌尔都语',
  vi: '越南语',
  yue: '粤语',
  zh: '中文',
  'zh-Hans': '中文',
  'zh-Hant': '繁体中文',
  'zh-TW': '繁体中文',
};

interface LocalHyMtResponse {
  choices?: Array<{
    message?: {
      content?: string;
    };
    delta?: {
      content?: string;
    };
  }>;
}

const getTargetLanguageName = (targetLang: string): string => {
  const normalized = normalizeToShortLang(targetLang);
  const targetLanguageName = HY_MT_LANGUAGE_NAMES[normalized];
  if (!targetLanguageName) {
    throw new Error(`Local HY-MT does not support the target language: ${targetLang}`);
  }
  return targetLanguageName;
};

const getChatCompletionsEndpoint = (configuredEndpoint?: string): string => {
  const endpoint = configuredEndpoint?.trim() || DEFAULT_LOCAL_HY_MT_ENDPOINT;
  const withoutTrailingSlash = endpoint.replace(/\/+$/, '');
  if (withoutTrailingSlash.endsWith('/chat/completions')) return withoutTrailingSlash;
  if (withoutTrailingSlash.endsWith('/v1')) return `${withoutTrailingSlash}/chat/completions`;
  return `${withoutTrailingSlash}/v1/chat/completions`;
};

const getRequestedModel = (configuredModel?: string): string => {
  const model = configuredModel?.trim() || DEFAULT_LOCAL_HY_MT_MODEL;
  // Preserve existing settings created before the server-alias default was
  // introduced. Sending this repository ID makes mlx-lm download a second
  // copy instead of using the model supplied to its --model flag.
  return model === 'mlx-community/Hy-MT2-7B-4bit' ? DEFAULT_LOCAL_HY_MT_MODEL : model;
};

const translateText = async (text: string, targetLanguageName: string): Promise<string> => {
  const fetchImpl = isTauriAppPlatform() ? tauriFetch : window.fetch;
  const settings = useSettingsStore.getState().settings;
  const response = await fetchImpl(getChatCompletionsEndpoint(settings.localHyMtEndpoint), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: getRequestedModel(settings.localHyMtModel),
      messages: [
        {
          role: 'user',
          content: `将以下文本翻译为${targetLanguageName}，注意只需要输出翻译后的结果，不要额外解释： ${text}`,
        },
      ],
      temperature: 0.7,
      top_p: 0.6,
      top_k: 20,
      repetition_penalty: 1.05,
      max_tokens: 1024,
    }),
  });

  if (!response.ok) {
    throw new Error(`Local HY-MT translation failed with status ${response.status}`);
  }

  const data = (await response.json()) as LocalHyMtResponse;
  const translation = data.choices?.[0]?.message?.content?.trim();
  if (!translation) {
    throw new Error('Invalid response from local HY-MT translation service');
  }
  return translation;
};

const translateTextStream = async (
  text: string,
  targetLanguageName: string,
  onUpdate: (translation: string) => void,
): Promise<string> => {
  const fetchImpl = isTauriAppPlatform() ? tauriFetch : window.fetch;
  const settings = useSettingsStore.getState().settings;
  const response = await fetchImpl(getChatCompletionsEndpoint(settings.localHyMtEndpoint), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: getRequestedModel(settings.localHyMtModel),
      messages: [
        {
          role: 'user',
          content: `将以下文本翻译为${targetLanguageName}，注意只需要输出翻译后的结果，不要额外解释： ${text}`,
        },
      ],
      temperature: 0.7,
      top_p: 0.6,
      top_k: 20,
      repetition_penalty: 1.05,
      max_tokens: 1024,
      stream: true,
    }),
  });

  if (!response.ok) {
    throw new Error(`Local HY-MT translation failed with status ${response.status}`);
  }
  if (!response.body) {
    throw new Error('Local HY-MT service did not provide a streaming response body');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let translation = '';

  const consumeEvent = (event: string) => {
    const data = event
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart())
      .join('\n');
    if (!data || data === '[DONE]') return;

    const chunk = JSON.parse(data) as LocalHyMtResponse;
    const delta = chunk.choices?.[0]?.delta?.content;
    if (!delta) return;
    translation += delta;
    onUpdate(translation);
  };

  while (true) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    const events = buffer.split(/\r?\n\r?\n/);
    buffer = events.pop() ?? '';
    events.forEach(consumeEvent);
    if (done) break;
  }
  if (buffer.trim()) consumeEvent(buffer);

  const result = translation.trim();
  if (!result) {
    throw new Error('Invalid streaming response from local HY-MT translation service');
  }
  return result;
};

export const localHyMtProvider: TranslationProvider = {
  name: 'local-hy-mt',
  label: 'Local HY-MT',
  translate: async (
    texts: string[],
    _sourceLang: string,
    targetLang: string,
  ): Promise<string[]> => {
    if (!texts.length) return [];

    const targetLanguageName = getTargetLanguageName(targetLang);
    return Promise.all(
      texts.map((text) =>
        text?.trim() ? translateText(text, targetLanguageName) : Promise.resolve(text),
      ),
    );
  },
  translateStream: async (
    text: string,
    _sourceLang: string,
    targetLang: string,
    onUpdate: (translation: string) => void,
  ): Promise<string> => {
    if (!text.trim()) return text;
    return translateTextStream(text, getTargetLanguageName(targetLang), onUpdate);
  },
};
