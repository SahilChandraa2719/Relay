import React, { useEffect, useRef, useState } from 'react';
import {
  Sparkles,
  Send,
  Square,
  RotateCcw,
  Copy,
  Check,
  Loader2,
  ArrowUpRight,
} from 'lucide-react';
import { AiChatMessage } from '@/src/types/relay';
import { aiStreamChat } from '@/src/lib/api';
import { useToast } from '@/src/context/ToastContext';

interface AiStudioViewProps {
  onSendToComposer?: (text: string) => void;
}

type AiMode = 'general' | 'writing' | 'research' | 'coding';

const MODE_OPTIONS: Array<{ id: AiMode; label: string; hint: string }> = [
  { id: 'general', label: 'General', hint: 'Quick Q&A and creative brainstorming' },
  { id: 'writing', label: 'Writing Studio', hint: 'Draft posts, threads, essays, and scripts' },
  { id: 'research', label: 'Research', hint: 'Structured breakdowns and comparisons' },
  { id: 'coding', label: 'Engineering', hint: 'Clean code, architecture, and debugging' },
];

const STARTER_PROMPTS = [
  'Draft a sharp, authentic introduction post for my new profile.',
  'Outline a 5-point thread on why end-to-end encryption matters for everyday messaging.',
  'Compare ECDH P-384 and X25519 key agreement in concise plain language.',
  'Help me brainstorm 4 photo series concepts for urban night architecture.',
];

export function AiStudioView({ onSendToComposer }: AiStudioViewProps) {
  const { pushToast } = useToast();
  const [mode, setMode] = useState<AiMode>('general');
  const [messages, setMessages] = useState<AiChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, streaming]);

  const sendMessage = async (textToSend: string) => {
    const clean = textToSend.trim();
    if (!clean || streaming) return;

    const userMsg: AiChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      text: clean,
      createdAt: Date.now(),
    };
    const modelId = `m_${Date.now() + 1}`;
    const placeholder: AiChatMessage = {
      id: modelId,
      role: 'model',
      text: '',
      createdAt: Date.now(),
    };

    const nextHistory = [...messages, userMsg];
    setMessages([...nextHistory, placeholder]);
    setInput('');
    setStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      await aiStreamChat({
        messages: nextHistory.map((m) => ({ role: m.role, text: m.text })),
        systemMode: mode,
        signal: controller.signal,
        onDelta: (delta) => {
          setMessages((prev) =>
            prev.map((m) => (m.id === modelId ? { ...m, text: m.text + delta } : m))
          );
        },
      });
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        // stopped by user
      } else {
        const errMsg = err instanceof Error ? err.message : 'AI request failed.';
        pushToast(errMsg, 'error');
        setMessages((prev) =>
          prev.map((m) =>
            m.id === modelId && !m.text
              ? { ...m, text: `Unable to complete request: ${errMsg}` }
              : m
          )
        );
      }
    } finally {
      setStreaming(false);
      abortRef.current = null;
    }
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1600);
    } catch {
      pushToast('Could not copy text.', 'error');
    }
  };

  return (
    <div className="mx-auto flex h-[calc(100vh-4rem)] lg:h-screen max-w-4xl flex-col border-x border-slate-200 dark:border-[#1E232E]">
      <header className="border-b border-slate-200 dark:border-[#1E232E] bg-white dark:bg-[#0E1117] px-4 py-4 sm:px-6">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-xl font-bold text-slate-900 dark:text-white">
              AI Studio
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Private session · Prompts are never stored on the server
            </p>
          </div>
          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => {
                abortRef.current?.abort();
                setMessages([]);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-[#242934] px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#181C24] transition-colors whitespace-nowrap"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              New chat
            </button>
          )}
        </div>

        <div className="mt-4 flex items-center gap-1 overflow-x-auto pb-0.5">
          {MODE_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setMode(opt.id)}
              title={opt.hint}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                mode === opt.id
                  ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#181C24]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </header>

      <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-6 space-y-6">
        {messages.length === 0 ? (
          <div className="mx-auto max-w-xl py-8">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
              <Sparkles className="h-4 w-4 text-[#2563EB] dark:text-[#3B82F6]" />
              {MODE_OPTIONS.find((m) => m.id === mode)?.label} mode
            </div>
            <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
              {MODE_OPTIONS.find((m) => m.id === mode)?.hint}. Ask anything or try one of the prompts below.
            </p>
            <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-3">
              {STARTER_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => void sendMessage(prompt)}
                  className="rounded-xl border border-slate-200 dark:border-[#242934] bg-white dark:bg-[#12151B] p-4 text-left text-xs leading-relaxed text-slate-700 dark:text-slate-300 hover:border-[#2563EB] dark:hover:border-[#3B82F6] transition-colors"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
            >
              <div
                className={`max-w-[90%] sm:max-w-[80%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                  msg.role === 'user'
                    ? 'bg-[#2563EB] text-white'
                    : 'border border-slate-200 dark:border-[#242934] bg-white dark:bg-[#12151B] text-slate-800 dark:text-slate-200'
                }`}
              >
                {msg.text ? (
                  <p className="whitespace-pre-wrap break-words">{msg.text}</p>
                ) : (
                  <span className="inline-flex items-center gap-2 text-xs text-slate-400">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Thinking…
                  </span>
                )}
              </div>

              {msg.role === 'model' && msg.text && !streaming && (
                <div className="mt-1.5 flex items-center gap-3 px-1 text-xs text-slate-400">
                  <button
                    type="button"
                    onClick={() => void handleCopy(msg.id, msg.text)}
                    className="inline-flex items-center gap-1 hover:text-slate-700 dark:hover:text-slate-200 transition-colors"
                  >
                    {copiedId === msg.id ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-500" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        Copy
                      </>
                    )}
                  </button>
                  {onSendToComposer && (
                    <button
                      type="button"
                      onClick={() => onSendToComposer(msg.text)}
                      className="inline-flex items-center gap-1 hover:text-[#2563EB] dark:hover:text-[#60A5FA] transition-colors"
                    >
                      <ArrowUpRight className="h-3 w-3" />
                      Use as post
                    </button>
                  )}
                </div>
              )}
            </div>
          ))
        )}
        <div ref={endRef} />
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendMessage(input);
        }}
        className="border-t border-slate-200 dark:border-[#1E232E] bg-white dark:bg-[#0E1117] px-4 py-3 sm:px-6"
      >
        <div className="flex items-center gap-2.5">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value.slice(0, 6000))}
            placeholder="Ask Relay AI anything…"
            className="min-w-0 flex-1 rounded-lg border border-slate-200 dark:border-[#242934] bg-slate-50 dark:bg-[#12151B] px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-[#2563EB] focus:outline-none"
          />
          {streaming ? (
            <button
              type="button"
              onClick={() => abortRef.current?.abort()}
              className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg bg-slate-800 dark:bg-slate-200 px-4 text-sm font-medium text-white dark:text-slate-900 whitespace-nowrap"
            >
              <Square className="h-3.5 w-3.5 fill-current" />
              Stop
            </button>
          ) : (
            <button
              type="submit"
              disabled={!input.trim()}
              className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg bg-[#2563EB] px-4 text-sm font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-40 transition-colors whitespace-nowrap"
            >
              <Send className="h-4 w-4" />
              <span className="hidden sm:inline">Send</span>
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
