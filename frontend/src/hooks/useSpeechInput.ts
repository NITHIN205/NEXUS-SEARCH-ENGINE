import { useCallback, useEffect, useRef, useState } from 'react';
import { localVoiceSupported, preloadVoiceModel, record, transcribe, type Recording } from '../services/localVoice';

/* Minimal typings for the Web Speech API (not in TypeScript's DOM lib). */
interface SpeechRecognitionAlternativeLike {
  transcript: string;
}
interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}
interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}
interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}
type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function recognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: SpeechRecognitionCtor; webkitSpeechRecognition?: SpeechRecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const ERRORS: Record<string, string> = {
  'not-allowed': 'Microphone access was blocked. Allow it in your browser’s site settings to search by voice.',
  'service-not-allowed': 'Voice input is not allowed in this browser.',
  'audio-capture': 'No microphone was found.',
};

/**
 * Brave ships the speech-recognition API but has no service behind it, so it always fails with a
 * "network" error. There (and in browsers without the API, or offline) NEXUS uses on-device Whisper.
 */
const LOCAL_KEY = 'nexus.voice.local';
function preferLocal(): boolean {
  if (typeof navigator === 'undefined') return false;
  if ((navigator as unknown as { brave?: unknown }).brave) return true;
  if (!navigator.onLine) return true;
  try {
    return sessionStorage.getItem(LOCAL_KEY) === '1';
  } catch {
    return false;
  }
}
function rememberLocal() {
  try {
    sessionStorage.setItem(LOCAL_KEY, '1');
  } catch {
    /* private mode: just use it this time */
  }
}

function micError(err: unknown): string {
  const name = err instanceof DOMException ? err.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return ERRORS['not-allowed'];
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return ERRORS['audio-capture'];
  return `Voice input failed (${err instanceof Error ? err.message : String(err)}).`;
}

/**
 * Voice input. Uses the browser's built-in speech recognition where it works (Chrome, Edge, Safari)
 * and on-device Whisper elsewhere (Brave, Firefox, offline). Calls onInterim while the user speaks
 * (built-in engine only) and onFinal with the recognised text when they stop.
 */
export function useSpeechInput(onFinal: (text: string) => void, onInterim?: (text: string) => void) {
  const [listening, setListening] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const supported = recognitionCtor() !== null || localVoiceSupported();
  const rec = useRef<SpeechRecognitionLike | null>(null);
  const recording = useRef<Recording | null>(null);
  const finalRef = useRef(onFinal);
  const interimRef = useRef(onInterim);
  finalRef.current = onFinal;
  interimRef.current = onInterim;

  const startLocal = useCallback(() => {
    if (!localVoiceSupported()) {
      setError('Voice input is not available in this browser.');
      return;
    }
    recording.current?.cancel();
    setError(null);
    setListening(true);
    setStatus('Listening… speak now');
    preloadVoiceModel(); // downloads the model (first use only) while the user is speaking
    const r = record(() => setStatus('Listening… stops when you pause'));
    recording.current = r;
    r.done
      .then(async (audio) => {
        if (recording.current !== r) return;
        setListening(false);
        if (!audio) {
          setStatus(null);
          return;
        }
        setTranscribing(true);
        setStatus('Recognising your voice…');
        const text = (
          await transcribe(audio, (pct) => setStatus(`Downloading the voice engine (first time only)… ${pct}%`))
        )
          .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ') // drop Whisper's "[BLANK_AUDIO]", "(music)" tags
          .replace(/\s+/g, ' ')
          .trim();
        if (recording.current !== r) return;
        if (text) {
          interimRef.current?.(text);
          finalRef.current(text);
        } else setError('Didn’t catch that — try again.');
      })
      .catch((err) => {
        if (recording.current !== r) return;
        setError(err instanceof DOMException ? micError(err) : `Voice input failed (${err instanceof Error ? err.message : String(err)}).`);
      })
      .finally(() => {
        if (recording.current !== r) return;
        recording.current = null;
        setListening(false);
        setTranscribing(false);
        setStatus(null);
      });
  }, []);

  const stop = useCallback(() => {
    rec.current?.stop();
    recording.current?.stop();
  }, []);

  const start = useCallback(() => {
    if (transcribing) return;
    const Ctor = recognitionCtor();
    if (!Ctor || preferLocal()) {
      startLocal();
      return;
    }
    rec.current?.abort();
    const r = new Ctor();
    r.lang = navigator.language || 'en-US';
    r.continuous = false;
    r.interimResults = true;
    r.maxAlternatives = 1;
    let finalText = '';
    let switchToLocal = false;
    r.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) finalText += res[0].transcript;
        else interim += res[0].transcript;
      }
      const shown = (finalText + ' ' + interim).replace(/\s+/g, ' ').trim();
      if (shown) interimRef.current?.(shown);
    };
    r.onerror = (e) => {
      if (e.error === 'network' || e.error === 'service-not-allowed') {
        // The browser's speech service is unreachable: use the on-device engine instead.
        switchToLocal = localVoiceSupported();
        if (switchToLocal) {
          rememberLocal();
          return;
        }
      }
      if (e.error !== 'no-speech' && e.error !== 'aborted') setError(ERRORS[e.error] ?? `Voice input failed (${e.error}).`);
    };
    r.onend = () => {
      setListening(false);
      rec.current = null;
      if (switchToLocal) {
        startLocal();
        return;
      }
      const text = finalText.replace(/\s+/g, ' ').trim();
      if (text) finalRef.current(text);
    };
    rec.current = r;
    setError(null);
    try {
      r.start();
      setListening(true);
    } catch {
      setListening(false);
    }
  }, [startLocal, transcribing]);

  useEffect(
    () => () => {
      rec.current?.abort();
      recording.current?.cancel();
    },
    [],
  );

  return { supported, listening, transcribing, status, error, start, stop, clearError: () => setError(null) };
}
