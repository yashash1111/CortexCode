/**
 * Capitalizes the first alphabetic character of a string and the first
 * alphabetic character after every full stop (`.`) while preserving spaces,
 * punctuation, and remaining text.
 *
 * @param {string} value
 * @returns {string}
 */
export function capitalizeSentences(value) {
  if (!value) return '';
  let result = '';
  let shouldCapitalize = true;

  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (shouldCapitalize && /[a-zA-Z]/.test(ch)) {
      result += ch.toUpperCase();
      shouldCapitalize = false;
      continue;
    }
    if (ch === '.') {
      shouldCapitalize = true;
    } else if (shouldCapitalize && !/\s/.test(ch) && !/[a-zA-Z]/.test(ch)) {
      // Non-whitespace, non-letter punctuation (e.g. digits/quotes) keeps sentence start pending until first letter
      // unless it's a digit starting a token like "123", where we leave capitalization untouched
      if (/[0-9]/.test(ch)) {
        shouldCapitalize = false;
      }
    }
    result += ch;
  }

  return result;
}

/**
 * Applies sentence-case capitalization to an <input> / <textarea> change event
 * while preserving the user's cursor selection position.
 *
 * @param {HTMLInputElement | HTMLTextAreaElement} target
 * @param {(next: string) => void} onChange
 */
export function applySentenceCaseChange(target, onChange) {
  const start = target.selectionStart;
  const end = target.selectionEnd;
  const formatted = capitalizeSentences(target.value);
  onChange(formatted);

  if (typeof requestAnimationFrame === 'function' && start !== null && end !== null) {
    requestAnimationFrame(() => {
      try {
        if (document.activeElement === target) {
          target.setSelectionRange(start, end);
        }
      } catch {
        // Ignore selection errors on unsupported input types
      }
    });
  }
}
