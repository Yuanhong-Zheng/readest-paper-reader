import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { streamChatTextMock } = vi.hoisted(() => ({
  streamChatTextMock: vi.fn(),
}));

vi.mock('@/components/Popup', () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (value: string) => value,
}));

vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: () => ({
    settings: {
      aiSettings: {
        enabled: true,
        provider: 'ollama',
        ollamaBaseUrl: 'http://127.0.0.1:11434',
        ollamaModel: 'llama3.2',
        ollamaEmbeddingModel: 'nomic-embed-text',
        spoilerProtection: true,
        maxContextChunks: 5,
        indexingMode: 'on-demand',
      },
    },
  }),
}));

vi.mock('@/services/ai/selectionChat', () => ({
  streamChatText: streamChatTextMock,
  buildContextExplanationRequest: (selectedText: string, contextSentence: string) => ({
    system: '解释选中的词语或句子。',
    message: `<selected_text>\n${selectedText}\n</selected_text>\n\n<context_sentence>\n${contextSentence}\n</context_sentence>`,
  }),
}));

import AIAssistantPopup from '@/app/reader/components/annotator/AIAssistantPopup';

describe('AIAssistantPopup', () => {
  afterEach(cleanup);

  beforeEach(() => {
    streamChatTextMock.mockReset();
    streamChatTextMock.mockReturnValue(
      (async function* () {
        yield '**Formatted** answer';
      })(),
    );
  });

  it('clears the sent question and renders the streamed answer as Markdown', async () => {
    render(
      <AIAssistantPopup
        text='A selected passage.'
        contextText='A complete sentence containing the selected passage.'
        position={{ dir: 'up', point: { x: 10, y: 10 } }}
        trianglePosition={{ dir: 'up', point: { x: 10, y: 10 } }}
        popupWidth={400}
        popupHeight={300}
        onDismiss={vi.fn()}
      />,
    );

    const question = screen.getByPlaceholderText('Ask about this text...');
    fireEvent.change(question, { target: { value: 'What does this mean?' } });
    fireEvent.submit(question.closest('form')!);

    await waitFor(() => expect((question as HTMLInputElement).value).toBe(''));
    await waitFor(() => expect(screen.getByText('Formatted', { selector: 'strong' })).toBeTruthy());
    expect(streamChatTextMock.mock.calls[0]![0].system).not.toContain('始终使用简体中文回答');
    expect(
      screen.getByText('Formatted', { selector: 'strong' }).closest('.aui-md')?.className,
    ).toContain('not-eink:prose-invert');
    expect(streamChatTextMock.mock.calls[0]![0].messages[0].content).toContain(
      '<context_sentence>\nA complete sentence containing the selected passage.\n</context_sentence>',
    );
  });

  it('explains the selection in its paragraph without a typed question', async () => {
    render(
      <AIAssistantPopup
        text='bright'
        contextText='The bright sun rose today.'
        position={{ dir: 'up', point: { x: 10, y: 10 } }}
        trianglePosition={{ dir: 'up', point: { x: 10, y: 10 } }}
        popupWidth={400}
        popupHeight={300}
        onDismiss={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Explain in context' }));

    await waitFor(() => expect(streamChatTextMock).toHaveBeenCalledTimes(1));
    const call = streamChatTextMock.mock.calls[0]![0] as {
      system: string;
      messages: Array<{ content: string }>;
    };
    expect(call.system).toContain('解释选中的词语或句子');
    expect(call.system).not.toContain('始终使用简体中文回答');
    expect(call.messages[0]?.content).toContain('<selected_text>\nbright\n</selected_text>');
    expect(call.messages[0]?.content).toContain(
      '<context_sentence>\nThe bright sun rose today.\n</context_sentence>',
    );
  });

  it('starts an explanation for every selection shortcut request, including a reused popup', async () => {
    const { rerender } = render(
      <AIAssistantPopup
        text='bright'
        contextText='The bright sun rose today.'
        position={{ dir: 'up', point: { x: 10, y: 10 } }}
        trianglePosition={{ dir: 'up', point: { x: 10, y: 10 } }}
        popupWidth={400}
        popupHeight={300}
        autoExplainRequestId={1}
        onDismiss={vi.fn()}
      />,
    );

    await waitFor(() => expect(streamChatTextMock).toHaveBeenCalledTimes(1));
    expect(streamChatTextMock.mock.calls[0]![0].messages[0].content).toContain(
      '<context_sentence>\nThe bright sun rose today.\n</context_sentence>',
    );

    rerender(
      <AIAssistantPopup
        text='sun'
        contextText='The bright sun rose today.'
        position={{ dir: 'up', point: { x: 10, y: 10 } }}
        trianglePosition={{ dir: 'up', point: { x: 10, y: 10 } }}
        popupWidth={400}
        popupHeight={300}
        autoExplainRequestId={2}
        onDismiss={vi.fn()}
      />,
    );

    await waitFor(() => expect(streamChatTextMock).toHaveBeenCalledTimes(2));
    expect(streamChatTextMock.mock.calls[1]![0].messages[0].content).toContain(
      '<selected_text>\nsun\n</selected_text>',
    );
  });

  it('keeps the automatic explanation alive after development Strict Mode replays effects', async () => {
    render(
      <React.StrictMode>
        <AIAssistantPopup
          text='bright'
          contextText='The bright sun rose today.'
          position={{ dir: 'up', point: { x: 10, y: 10 } }}
          trianglePosition={{ dir: 'up', point: { x: 10, y: 10 } }}
          popupWidth={400}
          popupHeight={300}
          autoExplainRequestId={1}
          onDismiss={vi.fn()}
        />
      </React.StrictMode>,
    );

    await waitFor(() => expect(streamChatTextMock).toHaveBeenCalledTimes(1));
    expect(streamChatTextMock.mock.calls[0]![0].abortSignal.aborted).toBe(false);
  });
});
