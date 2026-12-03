import { describe, expect, it, vi } from 'vitest';

const { streamTextMock, getAIProviderMock } = vi.hoisted(() => ({
  streamTextMock: vi.fn(),
  getAIProviderMock: vi.fn(),
}));

vi.mock('ai', () => ({
  streamText: streamTextMock,
}));

vi.mock('@/services/ai/providers', () => ({
  getAIProvider: getAIProviderMock,
}));

import { buildContextExplanationRequest, streamChatText } from '@/services/ai/selectionChat';
import type { AISettings } from '@/services/ai/types';

const settings: AISettings = {
  enabled: true,
  provider: 'ollama',
  ollamaBaseUrl: 'http://127.0.0.1:11434',
  ollamaModel: 'llama3.2',
  ollamaEmbeddingModel: 'nomic-embed-text',
  spoilerProtection: true,
  maxContextChunks: 5,
  indexingMode: 'on-demand',
};

describe('streamChatText', () => {
  it('uses the configured provider and streams its response', async () => {
    const model = { id: 'configured-model' };
    getAIProviderMock.mockReturnValue({ getModel: () => model });
    streamTextMock.mockReturnValue({
      textStream: (async function* () {
        yield 'First';
        yield ' answer';
      })(),
    });

    const chunks: string[] = [];
    for await (const chunk of streamChatText({
      settings,
      system: 'Use the selected text as context.',
      messages: [{ role: 'user', content: 'What does this mean?' }],
    })) {
      chunks.push(chunk);
    }

    expect(chunks).toEqual(['First', ' answer']);
    expect(getAIProviderMock).toHaveBeenCalledWith(settings);
    expect(streamTextMock).toHaveBeenCalledWith({
      model,
      system: 'Use the selected text as context.',
      messages: [{ role: 'user', content: 'What does this mean?' }],
      abortSignal: undefined,
    });
  });

  it('builds an explanation request with both the selection and its context sentence', () => {
    const request = buildContextExplanationRequest('bright', 'The bright sun rose today.');

    expect(request.system).toContain('解释选中的词语或句子');
    expect(request.system).not.toContain('始终使用简体中文回答');
    expect(request.message).toContain('<selected_text>\nbright\n</selected_text>');
    expect(request.message).toContain(
      '<context_sentence>\nThe bright sun rose today.\n</context_sentence>',
    );
  });
});
