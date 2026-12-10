import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { Check, Copy } from 'lucide-react';
import { highlight, TOKEN_CLASS } from './highlight';

/* ------------------------------------------------------------------ maths (KaTeX, loaded on demand) */

type Katex = { renderToString: (tex: string, opts: Record<string, unknown>) => string };
let katexPromise: Promise<Katex | null> | null = null;
const KATEX = 'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist';

function loadKatex(): Promise<Katex | null> {
  if (!katexPromise) {
    if (!document.querySelector('link[data-katex]')) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = `${KATEX}/katex.min.css`;
      link.dataset.katex = '1';
      document.head.appendChild(link);
    }
    katexPromise = import(/* @vite-ignore */ `${KATEX}/katex.mjs`)
      .then((m: { default: Katex }) => m.default)
      .catch(() => null);
  }
  return katexPromise;
}

function MathTex({ tex, display }: { tex: string; display: boolean }) {
  const [html, setHtml] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void loadKatex().then((k) => {
      if (!live || !k) return;
      try {
        setHtml(k.renderToString(tex, { displayMode: display, throwOnError: false, trust: false, strict: 'ignore', output: 'htmlAndMathml' }));
      } catch {
        setHtml(null);
      }
    });
    return () => {
      live = false;
    };
  }, [tex, display]);
  if (html == null) {
    return display ? (
      <code className="my-3 block overflow-x-auto font-mono text-[13px] text-cyan/90">{tex}</code>
    ) : (
      <code className="font-mono text-[0.92em] text-cyan/90">{tex}</code>
    );
  }
  return display ? (
    <div className="my-4 overflow-x-auto py-1 text-ink" data-testid="math-display" dangerouslySetInnerHTML={{ __html: html }} />
  ) : (
    <span className="text-ink" data-testid="math-inline" dangerouslySetInnerHTML={{ __html: html }} />
  );
}

/* ------------------------------------------------------------------ code blocks */

export function CodeBlock({ code, lang }: { code: string; lang: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      /* clipboard blocked */
    }
  };
  const tokens = highlight(code, lang);
  return (
    <div className="group my-4 overflow-hidden border border-line/70 bg-[#05080b]" data-testid="code-block">
      <div className="flex items-center justify-between border-b border-line/60 bg-black/40 px-3 py-1.5">
        <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-ink-3">{lang || 'code'}</span>
        <button type="button" onClick={() => void copy()} className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-ink-2 hover:text-cyan" data-testid="code-copy">
          {copied ? <Check className="h-3 w-3 text-emerald-300" aria-hidden /> : <Copy className="h-3 w-3" aria-hidden />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="overflow-x-auto p-4 font-mono text-[12.5px] leading-[1.65]">
        <code>
          {tokens.map((t, i) => (
            <span key={i} className={TOKEN_CLASS[t.kind]}>
              {t.text}
            </span>
          ))}
        </code>
      </pre>
    </div>
  );
}

/* ------------------------------------------------------------------ inline */

const INLINE =
  /(`+)([^`]+?)\1|\$\$([^$]+?)\$\$|\\\((.+?)\\\)|\$([^\s$](?:[^$\n]*?[^\s$\\])?)\$(?!\d)|\*\*(.+?)\*\*|__(.+?)__|~~(.+?)~~|\*([^*\s](?:[^*]*?[^*\s])?)\*|(?<![\w])_([^_\s](?:[^_]*?[^_\s])?)_(?![\w])|\[([DW]\d{1,2})\]|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<)\]]+[^\s<)\].,;:!?'"])/g;

export interface MdContext {
  onCite?: (id: string) => void;
  validCites?: Set<string>;
}

function inline(text: string, ctx: MdContext, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let k = 0;
  INLINE.lastIndex = 0;
  const re = new RegExp(INLINE.source, 'g');
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const key = `${keyBase}-${k++}`;
    if (m[2] !== undefined) out.push(<code key={key} className="border border-line/60 bg-black/40 px-1.5 py-0.5 font-mono text-[0.86em] text-cyan">{m[2]}</code>);
    else if (m[3] !== undefined) out.push(<MathTex key={key} tex={m[3]} display />);
    else if (m[4] !== undefined) out.push(<MathTex key={key} tex={m[4]} display={false} />);
    else if (m[5] !== undefined) out.push(<MathTex key={key} tex={m[5]} display={false} />);
    else if (m[6] !== undefined) out.push(<strong key={key} className="font-semibold text-ice">{inline(m[6], ctx, key)}</strong>);
    else if (m[7] !== undefined) out.push(<strong key={key} className="font-semibold text-ice">{inline(m[7], ctx, key)}</strong>);
    else if (m[8] !== undefined) out.push(<del key={key}>{inline(m[8], ctx, key)}</del>);
    else if (m[9] !== undefined) out.push(<em key={key}>{inline(m[9], ctx, key)}</em>);
    else if (m[10] !== undefined) out.push(<em key={key}>{inline(m[10], ctx, key)}</em>);
    else if (m[11] !== undefined) {
      const id = m[11];
      if (!ctx.validCites || ctx.validCites.has(id)) {
        out.push(
          <button
            key={key}
            type="button"
            onClick={() => ctx.onCite?.(id)}
            className={`mx-0.5 inline-flex h-[18px] min-w-[22px] -translate-y-px items-center justify-center border px-1 align-middle font-mono text-[10px] leading-none transition-colors ${
              id.startsWith('W') ? 'border-cyan/50 text-cyan hover:bg-cyan/10' : 'border-amber/60 text-amber hover:bg-amber/10'
            }`}
            data-testid="chat-citation"
            title={id.startsWith('W') ? 'Web source' : 'Your document'}
          >
            {id}
          </button>,
        );
      }
    } else if (m[12] !== undefined) {
      out.push(
        <a key={key} href={m[13]} target="_blank" rel="noopener noreferrer nofollow" className="text-cyan underline decoration-cyan/40 underline-offset-2 hover:decoration-cyan">
          {m[12]}
        </a>,
      );
    } else if (m[14] !== undefined) {
      out.push(
        <a key={key} href={m[14]} target="_blank" rel="noopener noreferrer nofollow" className="break-all text-cyan underline decoration-cyan/40 underline-offset-2">
          {m[14]}
        </a>,
      );
    }
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/* ------------------------------------------------------------------ blocks */

type Block =
  | { t: 'code'; lang: string; code: string }
  | { t: 'math'; tex: string }
  | { t: 'h'; level: number; text: string }
  | { t: 'hr' }
  | { t: 'quote'; lines: string[] }
  | { t: 'table'; head: string[]; align: ('left' | 'center' | 'right')[]; rows: string[][] }
  | { t: 'list'; items: ListItem[]; ordered: boolean; start: number }
  | { t: 'p'; text: string };

interface ListItem {
  text: string;
  children: Block[];
}

const LIST_RE = /^(\s*)([-*+]|\d{1,3}[.)])\s+(.*)$/;

function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
}

export function parseBlocks(src: string): Block[] {
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const fence = /^\s*(```+|~~~+)\s*([\w+#.-]*)/.exec(line);
    if (fence) {
      const marker = fence[1];
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(marker)) body.push(lines[i++]);
      i++; // closing fence (or end while streaming)
      blocks.push({ t: 'code', lang: fence[2] || '', code: body.join('\n') });
      continue;
    }
    if (/^\s*(\$\$|\\\[)\s*$/.test(line) || (/^\s*\$\$/.test(line) && !/\$\$.*\$\$/.test(line.trim()))) {
      const close = line.trim().startsWith('\\[') ? '\\]' : '$$';
      const body: string[] = [line.trim().replace(/^(\$\$|\\\[)/, '')];
      i++;
      while (i < lines.length && !lines[i].includes(close)) body.push(lines[i++]);
      if (i < lines.length) body.push(lines[i].slice(0, lines[i].indexOf(close)));
      i++;
      blocks.push({ t: 'math', tex: body.join('\n').trim() });
      continue;
    }
    const single = /^\s*(?:\$\$(.+)\$\$|\\\[(.+)\\\])\s*$/.exec(line);
    if (single) {
      blocks.push({ t: 'math', tex: (single[1] ?? single[2]).trim() });
      i++;
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      blocks.push({ t: 'h', level: h[1].length, text: h[2].replace(/\s+#+\s*$/, '') });
      i++;
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      blocks.push({ t: 'hr' });
      i++;
      continue;
    }
    if (line.includes('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1])) {
      const head = splitRow(line);
      const align = splitRow(lines[i + 1]).map((c) => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : 'left')) as ('left' | 'center' | 'right')[];
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) rows.push(splitRow(lines[i++]));
      blocks.push({ t: 'table', head, align, rows });
      continue;
    }
    if (/^\s*>/.test(line)) {
      const q: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) q.push(lines[i++].replace(/^\s*>\s?/, ''));
      blocks.push({ t: 'quote', lines: q });
      continue;
    }
    if (LIST_RE.test(line)) {
      const [list, next] = parseList(lines, i);
      blocks.push(list);
      i = next;
      continue;
    }
    const para: string[] = [line.trim()];
    i++;
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^(#{1,6})\s/.test(lines[i]) &&
      !/^\s*(```|~~~|\$\$|\\\[|>)/.test(lines[i]) &&
      !LIST_RE.test(lines[i]) &&
      !(lines[i].includes('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1]))
    ) {
      para.push(lines[i++].trim());
    }
    blocks.push({ t: 'p', text: para.join('\n') });
  }
  return blocks;
}

function parseList(lines: string[], start: number): [Block, number] {
  const first = LIST_RE.exec(lines[start])!;
  const indent = first[1].length;
  const ordered = /\d/.test(first[2]);
  const items: ListItem[] = [];
  let i = start;
  while (i < lines.length) {
    const m = LIST_RE.exec(lines[i]);
    if (m && m[1].length === indent && /\d/.test(m[2]) === ordered) {
      items.push({ text: m[3], children: [] });
      i++;
      continue;
    }
    if (m && m[1].length > indent && items.length) {
      const [child, next] = parseList(lines, i);
      items[items.length - 1].children.push(child);
      i = next;
      continue;
    }
    if (!m && lines[i].trim() && /^\s+/.test(lines[i]) && items.length && !/^\s*```/.test(lines[i])) {
      items[items.length - 1].text += '\n' + lines[i].trim();
      i++;
      continue;
    }
    if (!lines[i].trim() && i + 1 < lines.length) {
      const nm = LIST_RE.exec(lines[i + 1]);
      if (nm && nm[1].length >= indent) {
        i++;
        continue;
      }
    }
    if (/^\s+```/.test(lines[i]) && items.length) {
      // a code block inside a list item
      const sub: string[] = [];
      const pad = /^(\s*)/.exec(lines[i])![1].length;
      sub.push(lines[i++].slice(pad));
      while (i < lines.length && !/^\s*```/.test(lines[i])) {
        const l = lines[i++];
        sub.push(/^\s*/.exec(l)![0].length >= pad ? l.slice(pad) : l.trimStart());
      }
      if (i < lines.length) sub.push(lines[i++].trim());
      items[items.length - 1].children.push(...parseBlocks(sub.join('\n')));
      continue;
    }
    break;
  }
  return [{ t: 'list', items, ordered, start: ordered ? parseInt(first[2], 10) || 1 : 1 }, i];
}

function renderBlock(b: Block, ctx: MdContext, key: string): ReactNode {
  switch (b.t) {
    case 'code':
      return <CodeBlock key={key} code={b.code} lang={b.lang} />;
    case 'math':
      return <MathTex key={key} tex={b.tex} display />;
    case 'h': {
      const cls = ['mt-7 mb-3 font-display text-[1.45rem] font-semibold text-ice', 'mt-7 mb-3 font-display text-[1.22rem] font-semibold text-ice', 'mt-5 mb-2 font-display text-[1.05rem] font-semibold text-ice', 'mt-4 mb-2 text-[0.98rem] font-semibold text-ice'][Math.min(b.level, 4) - 1];
      const Tag = (`h${Math.min(b.level + 1, 6)}` as 'h2');
      return <Tag key={key} className={cls}>{inline(b.text, ctx, key)}</Tag>;
    }
    case 'hr':
      return <hr key={key} className="my-6 border-line/60" />;
    case 'quote':
      return (
        <blockquote key={key} className="my-4 border-l-2 border-cyan/50 pl-4 text-ink-2">
          {parseBlocks(b.lines.join('\n')).map((c, i) => renderBlock(c, ctx, `${key}-${i}`))}
        </blockquote>
      );
    case 'table':
      return (
        <div key={key} className="my-4 overflow-x-auto border border-line/60" data-testid="md-table">
          <table className="w-full border-collapse text-left text-[13.5px]">
            <thead className="bg-cyan/[0.06]">
              <tr>
                {b.head.map((c, i) => (
                  <th key={i} style={{ textAlign: b.align[i] ?? 'left' }} className="border-b border-line/70 px-3 py-2 font-semibold text-ice">
                    {inline(c, ctx, `${key}-h${i}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.rows.map((r, ri) => (
                <tr key={ri} className="border-b border-line/30 last:border-b-0 even:bg-white/[0.015]">
                  {b.head.map((_, ci) => (
                    <td key={ci} style={{ textAlign: b.align[ci] ?? 'left' }} className="px-3 py-2 align-top text-ink">
                      {inline(r[ci] ?? '', ctx, `${key}-${ri}-${ci}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case 'list': {
      const Tag = b.ordered ? 'ol' : 'ul';
      return (
        <Tag key={key} start={b.ordered ? b.start : undefined} className={`my-3 space-y-1.5 pl-6 ${b.ordered ? 'list-decimal marker:text-cyan/80' : 'list-disc marker:text-cyan/70'}`}>
          {b.items.map((it, i) => (
            <li key={i} className="pl-1">
              {it.text.split('\n').map((l, j) => (
                <Fragment key={j}>
                  {j > 0 && <br />}
                  {inline(l, ctx, `${key}-${i}-${j}`)}
                </Fragment>
              ))}
              {it.children.map((c, j) => renderBlock(c, ctx, `${key}-${i}-c${j}`))}
            </li>
          ))}
        </Tag>
      );
    }
    case 'p':
      return (
        <p key={key} className="my-3 leading-[1.75]">
          {b.text.split('\n').map((l, j) => (
            <Fragment key={j}>
              {j > 0 && <br />}
              {inline(l, ctx, `${key}-${j}`)}
            </Fragment>
          ))}
        </p>
      );
  }
}

/** Renders an AI answer: Markdown, tables, highlighted code with copy, LaTeX maths and [W1]/[D1] citations. */
export function Markdown({ text, ctx = {} }: { text: string; ctx?: MdContext }) {
  const blocks = parseBlocks(text);
  return <div className="chat-md text-[15px] text-ink">{blocks.map((b, i) => renderBlock(b, ctx, `b${i}`))}</div>;
}
