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
  offline: boolean;
}

const EXAMPLES = ['Who is the top scorer?', 'Who has the most wickets?', 'Which over was the most expensive?'];

/* The Web Speech API is not in TypeScript's DOM types yet, so the small
 * slice we use is declared here. */
interface SpeechAlternative {
  transcript: string;
}
interface SpeechResult {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechAlternative;
}
interface SpeechResultEvent {
  results: ArrayLike<SpeechResult>;
}
interface SpeechErrorEvent {
  error: string;
}
interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: SpeechResultEvent) => void) | null;
  onerror: ((event: SpeechErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}
type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function speechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export default function AskPanel({ matchId, exchanges, onChange, offline }: Props) {
  const [text, setText] = useState('');
  const [listening, setListening] = useState(false);
  const [voiceError, setVoiceError] = useState('');
  const [voiceSupported] = useState(() => speechRecognitionCtor() !== null);
  const recognition = useRef<SpeechRecognitionLike | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const waiting = exchanges.some((e) => e.answer === null);

  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [exchanges]);

  // Never leave the mic running behind the fan's back.
  useEffect(() => {
    if (offline) recognition.current?.stop();
  }, [offline]);
  useEffect(
    () => () => {
      recognition.current?.stop();
      recognition.current = null;
    },
    [],
  );

  async function ask(question: string) {
    if (!question || waiting || offline) return;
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

  /** Fill the question box by voice. The fan still presses Ask to send it. */
  function toggleVoice() {
    if (listening) {
      recognition.current?.stop();
      return;
    }
    const Ctor = speechRecognitionCtor();
    if (!Ctor || offline || waiting) return;
    setVoiceError('');
    const rec = new Ctor();
    rec.lang = 'en-IN';
    rec.interimResults = true;
    rec.continuous = false;
    rec.onresult = (event) => {
      const transcript = Array.from(event.results, (result) => result[0]?.transcript ?? '')
        .join(' ')
        .trim();
      if (transcript) setText(transcript.slice(0, 200));
    };
    rec.onerror = (event) => {
      setListening(false);
      if (event.error === 'aborted') return;
      setVoiceError(
        event.error === 'not-allowed' || event.error === 'service-not-allowed'
          ? 'Microphone permission was denied. Allow mic access, or type your question.'
          : event.error === 'no-speech'
            ? "Didn't catch that — try again, or type your question."
            : 'Voice input did not work. Please type your question.',
      );
    };
    rec.onend = () => setListening(false);
    recognition.current = rec;
    try {
      rec.start();
      setListening(true);
    } catch {
      setListening(false);
      setVoiceError('Voice input did not work. Please type your question.');
    }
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
                    disabled={offline || waiting}
                    onClick={() => ask(example)}
                    className="min-h-12 w-full rounded-lg bg-neutral-700 px-4 text-left enabled:hover:bg-primary-900 disabled:text-neutral-300"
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
      <div className="border-t border-white/10 p-3">
        {offline && (
          <p role="status" className="offline-note mb-3">
            You're offline — asking will work when connection returns.
          </p>
        )}
        <div role="alert">
          {voiceError && (
            <p className="mb-3 rounded-lg bg-error-900 px-3 py-2 text-sm text-error-200">{voiceError}</p>
          )}
        </div>
        {listening && (
          <p role="status" className="mb-3 text-sm text-neutral-100">
            Listening… speak your question.
          </p>
        )}
        <form onSubmit={submit} className="flex gap-2">
          <input
            value={text}
            onChange={(event) => setText(event.target.value)}
            maxLength={200}
            aria-label="Your question"
            placeholder="Ask a question"
            autoComplete="off"
            className="min-h-12 min-w-0 flex-1 rounded-lg border border-neutral-400 bg-neutral-950/70 px-3 text-base placeholder:text-neutral-300"
          />
          {voiceSupported && (
            <button
              type="button"
              onClick={toggleVoice}
              disabled={offline || waiting}
              aria-pressed={listening}
              aria-label={listening ? 'Stop listening' : 'Ask by voice'}
              className={`button shrink-0 px-3 text-sm sm:px-4 ${
                listening ? 'bg-primary-500 text-neutral-950' : 'button-quiet'
              }`}
            >
              {listening ? 'Stop' : 'Mic'}
            </button>
          )}
          <button type="submit" disabled={waiting || offline} className="button button-main shrink-0 px-4 sm:px-5">
            Ask
          </button>
        </form>
      </div>
    </div>
  );
}
