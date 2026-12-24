import { useCallback, useEffect, useRef, useState } from 'react';

function isSpeechSynthesisSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
}

/** One shared controller for the message list: only one message is read at a time. */
export function useSpeech() {
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  // The utterance we own. Events from any other (older, cancelled) utterance are ignored.
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const supported = isSpeechSynthesisSupported();

  const stop = useCallback(() => {
    // Nothing of ours is playing, so leave the browser's speech queue alone.
    if (!utteranceRef.current) return;
    // Clear the ref first, because cancel() can fire onend/onerror for this utterance.
    utteranceRef.current = null;
    window.speechSynthesis.cancel();
    setSpeakingMessageId(null);
  }, []);

  const speak = useCallback((messageId: string, text: string) => {
    if (!isSpeechSynthesisSupported() || !text.trim()) return;

    const utterance = new SpeechSynthesisUtterance(text);
    const finish = () => {
      // cancel() reports events asynchronously, so a previous message can end after a new one starts.
      if (utteranceRef.current !== utterance) return;
      utteranceRef.current = null;
      setSpeakingMessageId(null);
    };
    utterance.onend = finish;
    utterance.onerror = finish;

    utteranceRef.current = utterance;
    window.speechSynthesis.cancel();
    setSpeakingMessageId(messageId);
    try {
      window.speechSynthesis.speak(utterance);
    } catch {
      finish();
    }
  }, []);

  useEffect(() => stop, [stop]);

  return { supported, speakingMessageId, speak, stop };
}