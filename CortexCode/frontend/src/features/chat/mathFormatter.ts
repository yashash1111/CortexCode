const SUPERSCRIPT_MAP: Record<string, string> = {
  '0': '⁰',
  '1': '¹',
  '2': '²',
  '3': '³',
  '4': '⁴',
  '5': '⁵',
  '6': '⁶',
  '7': '⁷',
  '8': '⁸',
  '9': '⁹',
  '+': '⁺',
  '-': '⁻',
  '=': '⁼',
  '(': '⁽',
  ')': '⁾',
  n: 'ⁿ',
  i: 'ⁱ',
};

const LATEX_SYMBOLS: Array<[RegExp, string]> = [
  [/\\times\b/g, '×'],
  [/\\cdot\b/g, '·'],
  [/\\div\b/g, '÷'],
  [/\\pm\b/g, '±'],
  [/\\mp\b/g, '∓'],
  [/\\leq?\b/g, '≤'],
  [/\\geq?\b/g, '≥'],
  [/\\neq?\b/g, '≠'],
  [/\\approx\b/g, '≈'],
  [/\\equiv\b/g, '≡'],
  [/\\sim\b/g, '∼'],
  [/\\propto\b/g, '∝'],
  [/\\leftrightarrow\b/g, '↔'],
  [/\\rightarrow\b|\\to\b/g, '→'],
  [/\\leftarrow\b/g, '←'],
  [/\\Rightarrow\b|\\implies\b/g, '⇒'],
  [/\\Leftarrow\b/g, '⇐'],
  [/\\iff\b|\\Leftrightarrow\b/g, '⇔'],
  [/\\notin\b/g, '∉'],
  [/\\in\b/g, '∈'],
  [/\\subseteq\b/g, '⊆'],
  [/\\supseteq\b/g, '⊇'],
  [/\\subset\b/g, '⊂'],
  [/\\supset\b/g, '⊃'],
  [/\\cup\b/g, '∪'],
  [/\\cap\b/g, '∩'],
  [/\\emptyset\b|\\varnothing\b/g, '∅'],
  [/\\forall\b/g, '∀'],
  [/\\exists\b/g, '∃'],
  [/\\neg\b|\\lnot\b/g, '¬'],
  [/\\land\b|\\wedge\b/g, '∧'],
  [/\\lor\b|\\vee\b/g, '∨'],
  [/\\sum\b/g, '∑'],
  [/\\prod\b/g, '∏'],
  [/\\int\b/g, '∫'],
  [/\\infty\b/g, '∞'],
  [/\\partial\b/g, '∂'],
  [/\\nabla\b/g, '∇'],
  [/\\cdots\b|\\ldots\b|\\dots\b/g, '…'],
  [/\\alpha\b/g, 'α'],
  [/\\beta\b/g, 'β'],
  [/\\gamma\b/g, 'γ'],
  [/\\delta\b/g, 'δ'],
  [/\\epsilon\b|\\varepsilon\b/g, 'ε'],
  [/\\zeta\b/g, 'ζ'],
  [/\\eta\b/g, 'η'],
  [/\\theta\b|\\vartheta\b/g, 'θ'],
  [/\\iota\b/g, 'ι'],
  [/\\kappa\b/g, 'κ'],
  [/\\lambda\b/g, 'λ'],
  [/\\mu\b/g, 'μ'],
  [/\\nu\b/g, 'ν'],
  [/\\xi\b/g, 'ξ'],
  [/\\pi\b/g, 'π'],
  [/\\rho\b/g, 'ρ'],
  [/\\sigma\b/g, 'σ'],
  [/\\tau\b/g, 'τ'],
  [/\\phi\b|\\varphi\b/g, 'φ'],
  [/\\chi\b/g, 'χ'],
  [/\\psi\b/g, 'ψ'],
  [/\\omega\b/g, 'ω'],
  [/\\Gamma\b/g, 'Γ'],
  [/\\Delta\b/g, 'Δ'],
  [/\\Theta\b/g, 'Θ'],
  [/\\Lambda\b/g, 'Λ'],
  [/\\Pi\b/g, 'Π'],
  [/\\Sigma\b/g, 'Σ'],
  [/\\Phi\b/g, 'Φ'],
  [/\\Psi\b/g, 'Ψ'],
  [/\\Omega\b/g, 'Ω'],
];

function toSuperscript(raw: string): string {
  const chars = [...raw];
  if (chars.every((c) => c in SUPERSCRIPT_MAP)) {
    return chars.map((c) => SUPERSCRIPT_MAP[c]).join('');
  }
  return `^(${raw})`;
}

/**
 * Converts a LaTeX math expression into clean, readable Unicode mathematical notation.
 */
export function formatLatexMath(rawExpr: string): string {
  let out = rawExpr.trim();
  if (!out) return '';

  // Unwrap styling/text commands
  out = out
    .replace(/\\mathcal\{O\}/g, 'O')
    .replace(/\\(?:text|mathrm|mathbf|mathit|mathsf|mathtt|operatorname)\{([^{}]*)\}/g, '$1')
    .replace(/\\left\s*([(\[{|])/g, '$1')
    .replace(/\\right\s*([)\]}|])/g, '$1')
    .replace(/\\left\s*\./g, '')
    .replace(/\\right\s*\./g, '')
    .replace(/\\\{/g, '{')
    .replace(/\\\}/g, '}')
    .replace(/\\[,;:]/g, ' ')
    .replace(/\\!/g, '');

  // Handle \frac{a}{b} (iterate up to 3 levels for nested fractions)
  for (let pass = 0; pass < 3; pass++) {
    const next = out.replace(/\\d?frac\{([^{}]+)\}\{([^{}]+)\}/g, (_m, num: string, den: string) => {
      const cleanNum = num.trim();
      const cleanDen = den.trim();
      const fmtNum = /[+\-\s]/.test(cleanNum) ? `(${cleanNum})` : cleanNum;
      const fmtDen = /[+\-\s]/.test(cleanDen) ? `(${cleanDen})` : cleanDen;
      return `${fmtNum} / ${fmtDen}`;
    });
    if (next === out) break;
    out = next;
  }

  // Handle \sqrt{x}
  out = out.replace(/\\sqrt\{([^{}]+)\}/g, (_m, inner: string) => {
    const t = inner.trim();
    return t.length === 1 ? `√${t}` : `√(${t})`;
  });

  // Replace LaTeX symbol commands
  for (const [pattern, replacement] of LATEX_SYMBOLS) {
    out = out.replace(pattern, replacement);
  }

  // Superscripts and subscripts
  out = out
    .replace(/\^\{([^{}]+)\}/g, (_m, inner: string) => toSuperscript(inner.trim()))
    .replace(/\^([0-9ni])/g, (_m, ch: string) => SUPERSCRIPT_MAP[ch] || `^${ch}`)
    .replace(/_\{([^{}]+)\}/g, '_$1');

  // Strip leftover single-level braces around simple tokens (e.g., {n} -> n)
  out = out.replace(/\{([a-zA-Z0-9_+\-*/.,\s]+)\}/g, '$1');

  // Clean binary minus and whitespace
  out = out.replace(/\s+-\s+/g, ' − ').replace(/\s{2,}/g, ' ').trim();
  return out;
}

export function isLikelyCurrencyOrVariable(inner: string, afterChar: string): boolean {
  if (!inner || /^\s|\s$/.test(inner) || inner.includes('\n')) return true;
  if (/^\d[\d,._]*$/.test(inner)) return true;
  if (afterChar && /\d/.test(afterChar)) return true;
  return false;
}

export type InlineToken =
  | { type: 'text'; content: string }
  | { type: 'bold'; content: string }
  | { type: 'italic'; content: string }
  | { type: 'code'; content: string }
  | { type: 'math'; content: string }
  | { type: 'link'; content: string; href: string };

/**
 * Single-pass inline tokenizer supporting Markdown formatting, inline code,
 * `\( ... \)` LaTeX, and safe `$ ... $` math without misparsing currency or code.
 */
export function tokenizeInlineWithMath(input: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  let i = 0;
  let textBuf = '';

  const flushText = () => {
    if (textBuf) {
      tokens.push({ type: 'text', content: textBuf });
      textBuf = '';
    }
  };

  while (i < input.length) {
    // 1. Escaped dollar sign: \$ -> literal $
    if (input[i] === '\\' && input[i + 1] === '$') {
      textBuf += '$';
      i += 2;
      continue;
    }

    // 2. Inline code span (`...`) — never parse math inside code
    if (input[i] === '`') {
      const close = input.indexOf('`', i + 1);
      if (close > i + 1) {
        flushText();
        tokens.push({ type: 'code', content: input.slice(i + 1, close) });
        i = close + 1;
        continue;
      }
    }

    // 3. Inline LaTeX \( ... \)
    if (input[i] === '\\' && input[i + 1] === '(') {
      const close = input.indexOf('\\)', i + 2);
      if (close !== -1) {
        flushText();
        tokens.push({ type: 'math', content: formatLatexMath(input.slice(i + 2, close)) });
        i = close + 2;
        continue;
      }
    }

    // 4. Inline LaTeX $ ... $ (strictly excluding $$ and currency)
    if (input[i] === '$' && input[i + 1] !== '$' && (i === 0 || input[i - 1] !== '\\')) {
      let close = i + 1;
      let found = -1;
      while (close < input.length) {
        if (input[close] === '\n') break;
        if (input[close] === '$' && input[close - 1] !== '\\' && input[close + 1] !== '$') {
          found = close;
          break;
        }
        close += 1;
      }
      if (found > i + 1) {
        const inner = input.slice(i + 1, found);
        const afterChar = input[found + 1] || '';
        if (!isLikelyCurrencyOrVariable(inner, afterChar)) {
          flushText();
          tokens.push({ type: 'math', content: formatLatexMath(inner) });
          i = found + 1;
          continue;
        }
      }
    }

    // 5. Bold italic ***...*** or bold **...**
    if (input.startsWith('***', i)) {
      const close = input.indexOf('***', i + 3);
      if (close > i + 3) {
        flushText();
        tokens.push({ type: 'bold', content: input.slice(i + 3, close) });
        i = close + 3;
        continue;
      }
    }
    if (input.startsWith('**', i)) {
      const close = input.indexOf('**', i + 2);
      if (close > i + 2) {
        flushText();
        tokens.push({ type: 'bold', content: input.slice(i + 2, close) });
        i = close + 2;
        continue;
      }
    }

    // 6. Italic *...*
    if (input[i] === '*' && input[i + 1] !== '*') {
      const close = input.indexOf('*', i + 1);
      if (close > i + 1 && !input.slice(i + 1, close).includes('\n')) {
        flushText();
        tokens.push({ type: 'italic', content: input.slice(i + 1, close) });
        i = close + 1;
        continue;
      }
    }

    // 7. Markdown link [label](https://...)
    if (input[i] === '[') {
      const rest = input.slice(i);
      const linkMatch = rest.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/);
      if (linkMatch) {
        flushText();
        tokens.push({ type: 'link', content: linkMatch[1], href: linkMatch[2] });
        i += linkMatch[0].length;
        continue;
      }
    }

    textBuf += input[i];
    i += 1;
  }

  flushText();
  return tokens;
}

/**
 * Extracts a block math expression (`$$ ... $$` or `\[ ... \]`) starting at `startIndex`.
 */
export function extractBlockMath(
  lines: string[],
  startIndex: number
): { formula: string; nextIndex: number } | null {
  const first = lines[startIndex]?.trim() || '';

  // Single-line $$ ... $$ or \[ ... \]
  if (first.startsWith('$$') && first.endsWith('$$') && first.length > 4) {
    return { formula: formatLatexMath(first.slice(2, -2)), nextIndex: startIndex + 1 };
  }
  if (first.startsWith('\\[') && first.endsWith('\\]') && first.length > 4) {
    return { formula: formatLatexMath(first.slice(2, -2)), nextIndex: startIndex + 1 };
  }

  // Multi-line $$ ... $$ or \[ ... \]
  const closeDelim = first === '$$' || first.startsWith('$$') ? '$$' : first === '\\[' || first.startsWith('\\[') ? '\\]' : null;
  if (!closeDelim) return null;

  const openLen = 2;
  const collected: string[] = [];
  const firstBody = first.slice(openLen).trim();
  if (firstBody) collected.push(firstBody);

  let j = startIndex + 1;
  while (j < lines.length) {
    const line = lines[j].trim();
    if (line === closeDelim) {
      return { formula: formatLatexMath(collected.join(' ')), nextIndex: j + 1 };
    }
    if (line.endsWith(closeDelim)) {
      const tail = line.slice(0, -closeDelim.length).trim();
      if (tail) collected.push(tail);
      return { formula: formatLatexMath(collected.join(' ')), nextIndex: j + 1 };
    }
    if (line) collected.push(line);
    j += 1;
  }

  // Streaming partial block: render what we have so far cleanly without raw delimiters
  if (collected.length > 0) {
    return { formula: formatLatexMath(collected.join(' ')), nextIndex: j };
  }
  return null;
}
