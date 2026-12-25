import { useEffect, useRef, useState, type FormEvent } from 'react';
import { askMatch } from '../api';

export interface Exchange {
  id: number;
  question: string;
  /** null while we wait. */
  answer: string | null;
  failed?: boolean;
}

interface Props {
  matchId: string;
  exchanges: Exchange[];
  onChange: (update: (old: Exchange[]) => Exchange[]) => void;
}

const EXAMPLES = ['Who is the top scorer?', 'Who has the most wickets?', 'Which over was the most expensive?'];

export default function AskPanel({ matchId, exchanges, onChange }: Props) {
  const [text, setText] = useState('');
  const list = useRef<HTMLDivElement>(null);
  const waiting = exchanges.some((e) => e.answer === null);

  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [exchanges]);

  async function ask(question: string) {
    if (!question || waiting) return;
    const id = Date.now();
    const finish = (result: Partial<Exchange>) =>
      onChange((old) => old.map((e) => (e.id === id ? { ...e, ...result } : e)));
    onChange((old) => [...old, { id, question, answer: null }]);
    setText('');
    try {
      finish({ answer: await askMatch(matchId, question) });
    } catch (err) {
      finish({ answer: (err as Error).message, failed: true });
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void ask(text.trim());
  }

  return (
    <div>
      <div
        ref={list}
        role="log"
        aria-label="Questions and answers"
        tabIndex={0}
        className="h-96 overflow-y-auto px-5 py-4 lg:h-[30rem]"
      >
        {exchanges.length === 0 ? (
          <>
            <p className="text-lg font-medium">Ask about this match</p>
            <p className="mt-1 text-neutral-300">Answers come only from the balls bowled so far.</p>
            <ul className="mt-4 space-y-2">
              {EXAMPLES.map((example) => (
                <li key={example}>
                  <button
                    type="button"
                    onClick={() => ask(example)}
                    className="min-h-12 w-full rounded-lg bg-neutral-700 px-4 text-left hover:bg-primary-900"
                  >
                    {example}
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <ul className="space-y-5">
            {exchanges.map((e) => (
              <li key={e.id}>
                <p className="text-sm text-neutral-300 wrap-anywhere">{e.question}</p>
                {e.answer === null ? (
                  <p className="mt-1 text-neutral-300">Checking the scorecard…</p>
                ) : (
                  <p
                    className={
                      e.failed
                        ? 'mt-1 rounded-lg bg-error-900 px-3 py-2 text-sm text-error-200'
                        : 'mt-1 text-lg leading-snug'
                    }
                  >
                    {e.answer}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      <form onSubmit={submit} className="flex gap-2 border-t border-white/10 p-3">
        <input
          value={text}
          onChange={(event) => setText(event.target.value)}
          maxLength={200}
          aria-label="Your question"
          placeholder="Ask a question"
          autoComplete="off"
          className="min-h-12 min-w-0 flex-1 rounded-lg border border-neutral-400 bg-neutral-950/70 px-3 text-base placeholder:text-neutral-300"
        />
        <button type="submit" disabled={waiting} className="button button-main px-5">
          Ask
        </button>
      </form>
    </div>
  );
}
