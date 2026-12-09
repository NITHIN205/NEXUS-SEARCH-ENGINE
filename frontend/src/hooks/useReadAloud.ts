import { useCallback, useEffect, useState } from 'react';

const KEY = 'nexus.readAloud';

function load(): boolean {
  try {
    return localStorage.getItem(KEY) !== 'off';
  } catch {
    return true;
  }
}

/** Converts model citation styles such as 【1†L1-L9】 into [1]. */
export function normalizeCitations(text: string): string {
  return text.replace(/【\s*(\d{1,2})(?:\s*†[^】]*)?】/g, '[$1]');
}

/** Turns an AI answer (Markdown with [n] citations) into plain sentences for speech. */
export function speakableText(markdown: string): string {
  return normalizeCitations(markdown)
    .replace(/\[\d{1,2}\]/g, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*\s][^*]*)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^#{1,4}\s+/gm, '')
    .replace(/^\s*(?:[-*•]|\d+[.)])\s+/gm, '')
    .replace(/\s*\n+\s*/g, '. ')
    .replace(/\.\s*\./g, '.')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** Reads text aloud with the browser's speech synthesis; the on/off choice is remembered. */
export function useReadAloud() {
  const supported = typeof window !== 'undefined' && 'speechSynthesis' in window;
  const [enabled, setEnabledState] = useState(load);
  const [speaking, setSpeaking] = useState(false);

  const stop = useCallback(() => {
    if (!supported) return;
    window.speechSynthesis.cancel();
    setSpeaking(false);
  }, [supported]);

  const speak = useCallback(
    (text: string) => {
      if (!supported || !text) return;
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = navigator.language || 'en-US';
      const voices = window.speechSynthesis.getVoices();
      const voice =
        voices.find((v) => v.lang === u.lang && v.localService) ??
        voices.find((v) => v.lang.startsWith(u.lang.slice(0, 2)));
      if (voice) u.voice = voice;
      u.rate = 1;
      u.onend = () => setSpeaking(false);
      u.onerror = () => setSpeaking(false);
      setSpeaking(true);
      window.speechSynthesis.speak(u);
    },
    [supported],
  );

  const setEnabled = useCallback(
    (on: boolean) => {
      setEnabledState(on);
      try {
        localStorage.setItem(KEY, on ? 'on' : 'off');
      } catch {
        // storage unavailable: the choice lasts for this page only
      }
      if (!on) stop();
    },
    [stop],
  );

  useEffect(() => () => stop(), [stop]);

  return { supported, enabled, setEnabled, speaking, speak, stop };
}
