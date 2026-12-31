import { useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import { translateMessage, translationLanguages } from '../api/chats.ts';
import type { TranslationLanguage } from '../api/chats.ts';
import { MarkdownCodeBlock } from './MarkdownCodeBlock.tsx';

const LANGUAGE_STORAGE_KEY = 'quietchat.lastTranslationLanguage';

function isTranslationLanguage(value: string): value is TranslationLanguage {
  return Object.hasOwn(translationLanguages, value);
}

function getLastLanguage(): TranslationLanguage {
  try {
    const language = localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (language && isTranslationLanguage(language)) return language;
  } catch {
    // Translation remains available when browser storage is disabled.
  }
  return 'en';
}

type Props = {
  conversationId: string;
  messageId: string;
  translations?: Partial<Record<TranslationLanguage, string>>;
};

/** Adds an on-device language selector and renders a cached translation below its answer. */
export function TranslateMenu({ conversationId, messageId, translations = {} }: Props) {
  const [language, setLanguage] = useState<TranslationLanguage>(getLastLanguage);
  const [generated, setGenerated] = useState<Partial<Record<TranslationLanguage, string>>>({});
  const [showTranslation, setShowTranslation] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const inFlight = useRef(false);
  const translation = generated[language] ?? translations[language];
  const languageName = translationLanguages[language];

  function changeLanguage(nextLanguage: TranslationLanguage) {
    setLanguage(nextLanguage);
    setShowTranslation(false);
    setError('');
    try {
      localStorage.setItem(LANGUAGE_STORAGE_KEY, nextLanguage);
    } catch {
      // Keep the current selection for this component if browser storage is disabled.
    }
  }

  async function translate() {
    if (inFlight.current || loading) return;
    inFlight.current = true;
    setLoading(true);
    setError('');

    try {
      const result = await translateMessage(conversationId, messageId, language);
      setGenerated((current) => ({ ...current, [language]: result }));
      setShowTranslation(true);
    } catch {
      setError('Could not translate this answer. Please try again.');
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  }

  return (
    <div className="mt-2">
      <div className="flex flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor={`translation-language-${messageId}`}>Translation language</label>
        <select
          id={`translation-language-${messageId}`}
          aria-label="Translation language"
          value={language}
          disabled={loading}
          onChange={(event) => {
            if (isTranslationLanguage(event.target.value)) changeLanguage(event.target.value);
          }}
          className="rounded-full bg-surface px-3 py-2 text-sm text-text enabled:cursor-pointer enabled:hover:bg-hover"
        >
          {Object.entries(translationLanguages).map(([code, label]) => (
            <option key={code} value={code}>{label}</option>
          ))}
        </select>
        {translation ? (
          <button
            type="button"
            onClick={() => setShowTranslation((shown) => !shown)}
            className="rounded-full px-3 py-2 text-sm text-muted hover:bg-hover hover:text-text"
          >
            {showTranslation ? 'Show original' : `Show ${languageName} translation`}
          </button>
        ) : (
          <button
            type="button"
            disabled={loading}
            onClick={() => void translate()}
            className="rounded-full px-3 py-2 text-sm text-muted hover:bg-hover hover:text-text disabled:opacity-50"
          >
            Translate
          </button>
        )}
        {loading && <span role="status" className="text-sm text-muted">Translating…</span>}
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
      {showTranslation && translation && (
        <div
          lang={language}
          dir={language === 'ur' ? 'rtl' : 'ltr'}
          className="markdown-content mt-4 leading-8"
        >
          <ReactMarkdown
            rehypePlugins={[rehypeHighlight]}
            components={{
              pre: ({ children }) => <MarkdownCodeBlock>{children}</MarkdownCodeBlock>,
              code: ({ children, className }) => (
                <code dir="ltr" className={className}>{children}</code>
              ),
              img: () => null,
            }}
          >
            {translation}
          </ReactMarkdown>
        </div>
      )}
    </div>
  );
}
