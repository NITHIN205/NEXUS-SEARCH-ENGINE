/** A small, dependency-free syntax highlighter for the languages answers usually contain. */
export type TokenKind = 'kw' | 'str' | 'com' | 'num' | 'type' | 'fn' | 'plain' | 'punct' | 'attr';
export interface Token {
  kind: TokenKind;
  text: string;
}

const C_LIKE = 'abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for goto if implements import instanceof int interface long native new package private protected public return short static strictfp super switch synchronized this throw throws transient try void volatile while var let function async await yield typeof delete in of from export as null true false undefined struct union typedef unsigned signed sizeof namespace using template typename virtual override operator friend inline constexpr auto nullptr fn mut impl trait pub crate mod match loop where func go defer chan select type map range fallthrough val fun object when is internal sealed data suspend record readonly get set string bool decimal lock foreach elif then'.split(' ');
const PY = 'and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return True try while with yield self print len range int str float list dict set tuple'.split(' ');
const SQL = 'select from where and or not insert into values update set delete create table drop alter add primary key foreign references join inner left right outer full on group by order having limit offset as distinct union all index view null is in between like exists case when then else end count sum avg min max default unique check constraint begin commit rollback transaction varchar int integer text boolean date timestamp serial'.split(' ');
const SH = 'if then else elif fi for while do done case esac function in echo export cd ls rm cp mv mkdir sudo apt npm pip git curl grep sed awk cat chmod return local source'.split(' ');

function langOf(lang: string): 'c' | 'py' | 'sql' | 'sh' | 'json' | 'html' | 'plain' {
  const l = lang.toLowerCase();
  if (['py', 'python', 'python3'].includes(l)) return 'py';
  if (['sql', 'postgresql', 'mysql', 'sqlite', 'plsql'].includes(l)) return 'sql';
  if (['sh', 'bash', 'shell', 'zsh', 'console', 'powershell', 'ps'].includes(l)) return 'sh';
  if (['json', 'jsonc'].includes(l)) return 'json';
  if (['html', 'xml', 'svg', 'jsx-html'].includes(l)) return 'html';
  if (['', 'text', 'txt', 'plaintext', 'output'].includes(l)) return 'plain';
  return 'c';
}

export function highlight(code: string, lang: string): Token[] {
  const kind = langOf(lang);
  if (kind === 'plain') return [{ kind: 'plain', text: code }];
  if (kind === 'html') return highlightHtml(code);
  const kws = new Set(kind === 'py' ? PY : kind === 'sql' ? SQL : kind === 'sh' ? SH : kind === 'json' ? ['true', 'false', 'null'] : C_LIKE);
  const lineComment = kind === 'py' || kind === 'sh' ? '#' : kind === 'sql' ? '--' : kind === 'json' ? null : '//';
  const out: Token[] = [];
  let i = 0;
  const push = (k: TokenKind, t: string) => {
    const last = out[out.length - 1];
    if (last && last.kind === k && (k === 'plain' || k === 'punct')) last.text += t;
    else out.push({ kind: k, text: t });
  };
  while (i < code.length) {
    const c = code[i];
    const rest = code.slice(i);
    if (lineComment && rest.startsWith(lineComment)) {
      const end = code.indexOf('\n', i);
      const t = end < 0 ? rest : code.slice(i, end);
      push('com', t);
      i += t.length;
      continue;
    }
    if (kind !== 'py' && kind !== 'sh' && rest.startsWith('/*')) {
      const end = code.indexOf('*/', i + 2);
      const t = end < 0 ? rest : code.slice(i, end + 2);
      push('com', t);
      i += t.length;
      continue;
    }
    if (kind === 'py' && (rest.startsWith('"""') || rest.startsWith("'''"))) {
      const q = rest.slice(0, 3);
      const end = code.indexOf(q, i + 3);
      const t = end < 0 ? rest : code.slice(i, end + 3);
      push('str', t);
      i += t.length;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      while (j < code.length && code[j] !== c) {
        if (code[j] === '\\') j++;
        if (code[j] === '\n' && c !== '`') break;
        j++;
      }
      const t = code.slice(i, Math.min(j + 1, code.length));
      push(kind === 'json' && /^\s*:/.test(code.slice(j + 1)) ? 'attr' : 'str', t);
      i += t.length;
      continue;
    }
    const num = /^(0x[0-9a-fA-F_]+|\d[\d_]*(\.\d+)?([eE][+-]?\d+)?[lLfFdD]?)/.exec(rest);
    if (num && !/[\w$]/.test(code[i - 1] ?? '')) {
      push('num', num[0]);
      i += num[0].length;
      continue;
    }
    const word = /^[A-Za-z_$@][\w$]*/.exec(rest);
    if (word) {
      const w = word[0];
      const lower = kind === 'sql' ? w.toLowerCase() : w;
      if (kws.has(lower)) push('kw', w);
      else if (/^\s*\(/.test(code.slice(i + w.length))) push('fn', w);
      else if (kind === 'c' && /^[A-Z][a-z0-9]/.test(w)) push('type', w);
      else if (w.startsWith('@')) push('attr', w);
      else push('plain', w);
      i += w.length;
      continue;
    }
    push(/[{}()[\];,.:<>=+\-*/%!&|^~?]/.test(c) ? 'punct' : 'plain', c);
    i++;
  }
  return out;
}

function highlightHtml(code: string): Token[] {
  const out: Token[] = [];
  const re = /(<!--[\s\S]*?-->)|(<\/?[\w:-]+)|(\s[\w:-]+)(?==)|("[^"]*"|'[^']*')|(\/?>)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(code))) {
    if (m.index > last) out.push({ kind: 'plain', text: code.slice(last, m.index) });
    if (m[1]) out.push({ kind: 'com', text: m[1] });
    else if (m[2]) out.push({ kind: 'kw', text: m[2] });
    else if (m[3]) out.push({ kind: 'attr', text: m[3] });
    else if (m[4]) out.push({ kind: 'str', text: m[4] });
    else out.push({ kind: 'kw', text: m[5] });
    last = re.lastIndex;
  }
  if (last < code.length) out.push({ kind: 'plain', text: code.slice(last) });
  return out;
}

export const TOKEN_CLASS: Record<TokenKind, string> = {
  kw: 'text-[#ff7ab2]',
  str: 'text-[#a5e07a]',
  com: 'text-[#6b7a89] italic',
  num: 'text-[#f5b971]',
  type: 'text-[#5fd7f5]',
  fn: 'text-[#82aaff]',
  attr: 'text-[#c3a6ff]',
  punct: 'text-[#9aa7b4]',
  plain: 'text-[#e8edf3]',
};
