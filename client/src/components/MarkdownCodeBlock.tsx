import { isValidElement, useRef, useState, type ReactNode } from 'react';
import { codeFilename } from '../utils/codeFilename.ts';
import { Icon } from './Icon.tsx';
import { IconButton } from './IconButton.tsx';

export function MarkdownCodeBlock({ children }: { children: ReactNode }) {
  const [copied, setCopied] = useState(false);
  const codeRef = useRef<HTMLPreElement>(null);
  const className = isValidElement<{ className?: string }>(children) ? children.props.className : '';
  const language = className?.match(/(?:^|\s)language-(\S+)/)?.[1] ?? 'text';

  async function copy() {
    try {
      await navigator.clipboard.writeText(codeRef.current?.textContent ?? '');
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error('Failed to copy code: ', err);
    }
  }

  function download() {
    const code = codeRef.current?.textContent ?? '';
    const blob = new Blob([code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = codeFilename(language);
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="my-5 overflow-hidden rounded-card">
      <div className="flex items-center gap-2 bg-hover px-4 py-1">
        <span className="mr-auto truncate font-mono text-sm">{language}</span>
        <IconButton label={copied ? 'Copied' : 'Copy code'} onClick={() => void copy()} className="size-8">
          <Icon name={copied ? 'check' : 'copy'} />
        </IconButton>
        <IconButton label="Download code" onClick={download} className="size-8">
          <Icon name="download" />
        </IconButton>
      </div>
      <pre ref={codeRef} dir="ltr">{children}</pre>
    </div>
  );
}
