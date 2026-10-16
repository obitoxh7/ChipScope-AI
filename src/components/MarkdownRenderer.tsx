import React from 'react';
import ReactMarkdown from 'react-markdown';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { vscDarkPlus } from 'react-syntax-highlighter/dist/esm/styles/prism';

interface Props {
  content: string;
}

export function MarkdownRenderer({ content }: Props) {
  return (
    <div className="prose prose-invert max-w-none prose-pre:bg-transparent prose-pre:p-0">
      <ReactMarkdown
        components={{
          code({ node, inline, className, children, ...props }: any) {
            const match = /language-(\w+)/.exec(className || '');
            return !inline && match ? (
              <div className="relative group overflow-hidden rounded-lg border border-cyan-500/20 my-4 shadow-lg shadow-cyan-950/20">
                <div className="flex items-center justify-between px-4 py-2 bg-slate-900/80 border-b border-cyan-500/20 text-xs text-cyan-400 font-mono">
                  <span>{match[1].toUpperCase()}</span>
                  <button 
                    onClick={() => navigator.clipboard.writeText(String(children))}
                    className="hover:text-cyan-200 transition-colors"
                  >
                    Copy
                  </button>
                </div>
                <SyntaxHighlighter
                  {...props}
                  style={vscDarkPlus}
                  language={match[1]}
                  PreTag="div"
                  className="rounded-b-lg !m-0 !bg-slate-950/50 !p-4"
                >
                  {String(children).replace(/\n$/, '')}
                </SyntaxHighlighter>
              </div>
            ) : (
              <code className={className} {...props}>
                {children}
              </code>
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
