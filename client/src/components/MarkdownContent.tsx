import { Children, isValidElement, type ReactNode } from 'react';
import { ChartBlock } from './ChartBlock.tsx';
import ReactMarkdown from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';
import { normalizeMath } from '../utils/normalizeMath.ts';
import type { WebSource } from '../api/chats.ts';
import { MarkdownCodeBlock } from './MarkdownCodeBlock.tsx';
import { AnswerCodeBlock } from './MermaidDiagram.tsx';

function markdownText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(markdownText).join('');
  if (isValidElement<{ children?: ReactNode }>(node)) return markdownText(node.props.children);
  return '';
}

function chartJson(children: ReactNode): string | null {
  const [code] = Children.toArray(children);
  if (!isValidElement<{ className?: string; children?: ReactNode }>(code)) return null;
  if (!code.props.className?.split(/\s+/).includes('language-chart')) return null;
  return markdownText(code.props.children);
}

function StreamingCodeBlock({ children }: { children?: ReactNode }) {
  const json = chartJson(children);
  return json === null ? <MarkdownCodeBlock>{children}</MarkdownCodeBlock> : <ChartBlock json={json} streaming />;
}

function FinishedCodeBlock({ children }: { children?: ReactNode }) {
  const json = chartJson(children);
  return json === null ? <AnswerCodeBlock>{children}</AnswerCodeBlock> : <ChartBlock json={json} streaming={false} />;
}

type Props = { content: string; sources?: WebSource[]; streaming?: boolean };

export function MarkdownContent({ content, sources, streaming = false }: Props) {
  const restrictLinks = sources?.some((source) => typeof source.snippet === 'string');
  return (
    <div className="markdown-content leading-8">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, [remarkMath, { singleDollarTextMath: false }]]}
        rehypePlugins={[rehypeKatex, rehypeHighlight]}
        components={{
          table: ({ children }) => (
            <div className="my-4 overflow-x-auto" role="region" aria-label="Scrollable table" tabIndex={0}>
              <table>{children}</table>
            </div>
          ),
          a: ({ href, title, children }) => {
            if (restrictLinks && !sources?.some((source) => source.url === href)) {
              return <>{children}</>;
            }
            return (
              <a href={href} title={title} target="_blank" rel="noopener noreferrer">
                {children}
              </a>
            );
          },
          pre: streaming ? StreamingCodeBlock : FinishedCodeBlock,
          img: () => null,
        }}
      >
        {normalizeMath(content)}
      </ReactMarkdown>
    </div>
  );
}
