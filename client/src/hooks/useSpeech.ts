import { useEffect, useRef, useState } from 'react';

type ActiveSpeech = {
  messageId: string;
  utterance: SpeechSynthesisUtterance;
};

export function useSpeech(busy = false, chatId?: string) {
  const [readingId, setReadingId] = useState<string | null>(null);
  const active = useRef<ActiveSpeech | null>(null);

  const synthesis =
    typeof window === 'undefined'
      ? undefined
      : window.speechSynthesis;

  const supported =
    Boolean(synthesis) &&
    typeof window.SpeechSynthesisUtterance === 'function';

  function toggle(messageId: string, text: string) {
    if (!supported || !synthesis) return;

    const previous = active.current;

    if (previous) {
      active.current = null;
      synthesis.cancel();
      setReadingId(null);

      if (previous.messageId === messageId) return;
    }

    const utterance = new SpeechSynthesisUtterance(text);

    function finish() {
      if (active.current?.utterance !== utterance) return;

      active.current = null;
      setReadingId(null);
    }

    utterance.onend = finish;
    utterance.onerror = finish;

    active.current = { messageId, utterance };
    setReadingId(messageId);

    try {
      synthesis.speak(utterance);
    } catch {
      finish();
    }
  }

 // Reset speech when switching chats without remounting the message list.
useEffect(() => {
  setReadingId(null);
  return () => {
    if (active.current) {
      active.current = null;
      synthesis?.cancel();
    }
  };
}, [synthesis, chatId]);

  useEffect(() => {
    if (busy && active.current) {
      active.current = null;
      synthesis?.cancel();
      setReadingId(null);
    }
  }, [busy, synthesis]);

  return { supported, readingId, toggle };
}