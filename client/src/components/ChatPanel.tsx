import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { ChatMessage } from '../api';

interface Props {
  messages: ChatMessage[] | null;
  error: string;
  onRetry: () => void;
  userId: number | null;
  offline: boolean;
  onSend: (text: string) => Promise<void>;
  onLogin: () => void;
}

const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

export default function ChatPanel({ messages, error, onRetry, userId, offline, onSend, onLogin }: Props) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const atBottom = useRef(true);

  // Follow new messages, but not while the fan is reading older ones.
  useEffect(() => {
    if (atBottom.current && list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [messages]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!text.trim() || busy || offline) return;
    setBusy(true);
    setProblem('');
    atBottom.current = true;
    try {
      await onSend(text);
      setText('');
    } catch (err) {
      setProblem((err as Error).message);
    }
    setBusy(false);
    input.current?.focus();
  }

  return (
    <div>
      <div
        ref={list}
        role="log"
        aria-label="Fan chat"
        tabIndex={0}
        onScroll={(event) => {
          const el = event.currentTarget;
          atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
        }}
        className="h-96 overflow-y-auto px-5 py-4 lg:h-[30rem]"
      >
        {error && !messages ? (
          <div role="alert">
            <p>{offline ? "You're offline — chat will work when connection returns." : error}</p>
            <button
              type="button"
              onClick={onRetry}
              disabled={offline}
              className="button button-main mt-4 px-6"
            >
              Try again
            </button>
          </div>
        ) : !messages ? (
          <p className="text-neutral-300">Loading chat…</p>
        ) : messages.length === 0 ? (
          <p className="text-neutral-300">No messages yet. Say something about the match.</p>
        ) : (
          <ul className="space-y-4">
            {messages.map((message) => (
              <li key={message.id}>
                <p className="text-sm text-neutral-300">
                  <span className="font-medium text-white">
                    {message.userId === userId ? 'You' : message.name}
                  </span>{' '}
                  {time.format(new Date(message.createdAt))}
                </p>
                <p className="mt-0.5 wrap-anywhere">{message.text}</p>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="border-t border-white/10 p-3">
        {offline && (
          <p role="status" className="offline-note mb-3">
            You're offline — chat will work when connection returns.
          </p>
        )}
        <div role="alert">
          {problem && (
            <p className="mb-3 rounded-lg bg-error-900 px-3 py-2 text-sm text-error-200">{problem}</p>
          )}
        </div>
        {userId === null ? (
          <button type="button" onClick={onLogin} disabled={offline} className="button button-main w-full">
            Log in to chat
          </button>
        ) : (
          <form onSubmit={submit} className="flex gap-2">
            <input
              ref={input}
              value={text}
              onChange={(event) => setText(event.target.value)}
              maxLength={300}
              aria-label="Your message"
              placeholder="Write a message"
              autoComplete="off"
              className="min-h-12 min-w-0 flex-1 rounded-lg border border-neutral-400 bg-neutral-950/70 px-3 text-base placeholder:text-neutral-300"
            />
            <button type="submit" disabled={busy || offline} className="button button-main px-5">
              Send
            </button>
          </form>
        )}
        {userId !== null && (
          <p className="mt-2 text-sm text-neutral-300">AI checks messages for abuse. Do not share private details.</p>
        )}
      </div>
    </div>
  );
}
