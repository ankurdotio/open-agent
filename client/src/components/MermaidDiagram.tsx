import { isValidElement, useEffect, useId, useState, type ReactNode } from 'react';
import { useTheme } from '../theme/ThemeProvider.tsx';
import { Icon } from './Icon.tsx';
import { MarkdownCodeBlock } from './MarkdownCodeBlock.tsx';

type Drawing = { src: string; fileUrl: string; width: number; height: number };

const MAX_CODE_LENGTH = 10_000;

/** Returns the code of a ```mermaid block, or null for any other code block. */
function mermaidCode(block: ReactNode): string | null {
  if (!isValidElement<{ className?: string; children?: ReactNode }>(block)) return null;
  const { className, children } = block.props;
  if (!/\blanguage-mermaid\b/i.test(className ?? '') || typeof children !== 'string') return null;
  return children.replace(/\n$/, '');
}

const svgUrl = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

/** Loads Mermaid on first use and turns the code into an image. Rejects when the code is invalid. */
async function draw(id: string, code: string, theme: 'light' | 'dark'): Promise<Drawing> {
  const { default: mermaid } = await import('mermaid');
  // Mermaid 13 draws labels as plain SVG text, never as HTML. The code can't change `securityLevel`
  // or any `secure` key, so a diagram always follows the theme of the app.
  const render = (name: 'default' | 'dark') => mermaid.render(id, code, {
    config: { securityLevel: 'strict', theme: name, secure: ['theme', 'themeVariables'] },
  });
  const light = await render('default');
  const { svg, width, height } = theme === 'dark' ? await render('dark') : light;
  // A downloaded file is usually opened on a white page, so it always has the light colors.
  return { src: svgUrl(svg), fileUrl: svgUrl(light.svg), width: Math.ceil(width), height: Math.ceil(height) };
}

/** A code block in a finished answer: mermaid code becomes a diagram, everything else stays code. */
export function AnswerCodeBlock({ children }: { children?: ReactNode }) {
  const code = mermaidCode(children);
  if (code === null || code.length > MAX_CODE_LENGTH) return <MarkdownCodeBlock>{children}</MarkdownCodeBlock>;
  // A regenerated answer keeps its message id. The key makes sure an old diagram is never shown for new code.
  return <MermaidDiagram key={code} code={code}>{children}</MermaidDiagram>;
}

/** Shows the code until its diagram is ready, then lets the user switch between the two. */
function MermaidDiagram({ code, children }: { code: string; children: ReactNode }) {
  const { theme } = useTheme();
  const id = useId();
  const [drawing, setDrawing] = useState<Drawing | 'failed' | null>(null);
  const [showCode, setShowCode] = useState(false);

  useEffect(() => {
    let current = true;
    draw(id, code, theme).then(
      (result) => { if (current) setDrawing(result); },
      () => { if (current) setDrawing('failed'); },
    );
    return () => { current = false; };
  }, [id, code, theme]);

  const codeBlock = <MarkdownCodeBlock>{children}</MarkdownCodeBlock>;
  if (!drawing) return codeBlock;
  if (drawing === 'failed') {
    return (
      <>
        <p className="mt-5 text-sm text-muted">This diagram can’t be drawn, so here is its code.</p>
        {codeBlock}
      </>
    );
  }

  return (
    <div className="my-5">
      <div className="mb-2 flex items-center justify-between gap-2 print:hidden">
        <div role="group" aria-label="Diagram view" className="flex items-center gap-1">
          {[false, true].map((isCode) => (
            <button key={String(isCode)} type="button" aria-pressed={showCode === isCode} onClick={() => setShowCode(isCode)}
              className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${showCode === isCode ? 'bg-accent text-accent-text' : 'text-muted hover:bg-hover'}`}>
              {isCode ? 'Code' : 'Diagram'}
            </button>
          ))}
        </div>
        {!showCode && (
          <a href={drawing.fileUrl} download="diagram.svg" aria-label="Download diagram" title="Download diagram"
            className="inline-grid size-8 place-items-center rounded-full text-muted transition-colors hover:bg-hover hover:text-text">
            <Icon name="download" />
          </a>
        )}
      </div>
      {showCode ? codeBlock : (
        <div className="overflow-x-auto">
          {/* Inside an <img>, a browser never runs scripts or loads other files, whatever the SVG contains. */}
          <img src={drawing.src} width={drawing.width} height={drawing.height} alt="Diagram. Switch to Code to read it as text."
            // Paper is white, so a dark diagram is printed with its light and dark colors swapped.
            className={`mx-auto max-w-none print:h-auto print:max-w-full ${theme === 'dark' ? 'print:hue-rotate-180 print:invert' : ''}`} />
        </div>
      )}
    </div>
  );
}
