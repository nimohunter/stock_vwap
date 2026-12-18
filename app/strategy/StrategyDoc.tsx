import type { ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { stpAnchor } from '@/app/lib/stp';

/** Plain text of rendered children (for heading ids). */
function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (node && typeof node === 'object' && 'props' in node) return textOf((node.props as { children?: ReactNode }).children);
  return '';
}

/** "4.3 回调深度" → "s4-3"; "5. Setup A" → "s5"; headings without a number get no id. */
export function headingId(text: string): string | undefined {
  const m = text.trim().match(/^(\d+)(?:\.(\d+))?/);
  return m ? stpAnchor(m[2] ? `${m[1]}.${m[2]}` : m[1]) : undefined;
}

/** Node labels of a Mermaid flowchart, in order: "A[市场环境：QQQ] --> B[...]" → ["市场环境：QQQ", ...]. */
export function mermaidSteps(src: string): string[] {
  const seen = new Map<string, string>();
  for (const m of src.matchAll(/(\w+)\[([^\]]+)\]/g)) if (!seen.has(m[1])) seen.set(m[1], m[2]);
  return [...seen.values()];
}

const components: Components = {
  h1: ({ children }) => <h1 className="text-2xl font-bold text-white mt-2 mb-3">{children}</h1>,
  h2: ({ children }) => (
    <h2 id={headingId(textOf(children))} className="scroll-mt-4 text-xl font-semibold text-white mt-10 mb-3 pb-1 border-b border-slate-700">
      {children}
    </h2>
  ),
  h3: ({ children }) => (
    <h3 id={headingId(textOf(children))} className="scroll-mt-4 text-base font-semibold text-blue-200 mt-6 mb-2">
      {children}
    </h3>
  ),
  p: ({ children }) => <p className="text-slate-300 leading-7 my-2">{children}</p>,
  ul: ({ children, className }) => (
    <ul className={`my-2 space-y-1 text-slate-300 ${className?.includes('contains-task-list') ? 'list-none pl-1' : 'list-disc pl-6'}`}>{children}</ul>
  ),
  ol: ({ children }) => <ol className="my-2 space-y-1 text-slate-300 list-decimal pl-6">{children}</ol>,
  li: ({ children }) => <li className="leading-7">{children}</li>,
  input: (props) => <input {...props} disabled className="mr-2 accent-blue-500 align-middle" />,
  blockquote: ({ children }) => (
    <blockquote className="border-l-4 border-amber-500/60 bg-amber-500/5 px-4 py-1 my-3 text-slate-300">{children}</blockquote>
  ),
  strong: ({ children }) => <strong className="text-white font-semibold">{children}</strong>,
  hr: () => <hr className="border-slate-700 my-6" />,
  a: ({ href, children }) => (
    <a href={href} className="text-blue-300 underline">
      {children}
    </a>
  ),
  table: ({ children }) => (
    <div className="overflow-x-auto my-3">
      <table className="text-sm border-collapse min-w-[50%]">{children}</table>
    </div>
  ),
  th: ({ children, style }) => (
    <th style={style} className="border border-slate-700 bg-slate-800 px-3 py-1.5 text-left font-semibold text-slate-200">
      {children}
    </th>
  ),
  td: ({ children, style }) => (
    <td style={style} className="border border-slate-700 px-3 py-1.5 text-slate-300 tabular-nums">
      {children}
    </td>
  ),
  code: ({ className, children }) => {
    const lang = /language-(\w+)/.exec(className ?? '')?.[1];
    const src = String(children ?? '').replace(/\n$/, '');
    if (lang === 'mermaid') {
      // The flowchart is a simple chain, so draw it as numbered steps instead of loading a diagram library.
      return (
        <span className="flex flex-wrap items-center gap-2 not-prose">
          {mermaidSteps(src).map((s, i, all) => (
            <span key={s} className="flex items-center gap-2">
              <span className="rounded border border-blue-500/40 bg-blue-500/10 px-3 py-1.5 text-sm text-blue-100">
                <span className="text-blue-400 mr-1.5">{i + 1}</span>
                {s}
              </span>
              {i < all.length - 1 && <span className="text-slate-500">→</span>}
            </span>
          ))}
        </span>
      );
    }
    if (!lang && !src.includes('\n')) {
      return <code className="rounded bg-slate-800 px-1.5 py-0.5 text-[0.9em] text-amber-200">{children}</code>;
    }
    return <code className="text-[13px] leading-6 text-emerald-200">{children}</code>;
  },
  pre: ({ children }) => {
    // Mermaid renders its own block; every other fenced block becomes a dark code box.
    const child = Array.isArray(children) ? children[0] : children;
    const cls = (child as { props?: { className?: string } } | undefined)?.props?.className ?? '';
    if (cls.includes('language-mermaid')) return <div className="my-3">{children}</div>;
    return <pre className="my-3 overflow-x-auto rounded-lg border border-slate-700 bg-slate-950 px-4 py-3">{children}</pre>;
  },
};

export default function StrategyDoc({ markdown }: { markdown: string }) {
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
      {markdown}
    </ReactMarkdown>
  );
}
