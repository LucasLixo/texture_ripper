// Evaluates arithmetic typed into number fields, such as "512 * 2" or "(64 + 8) / 3".
// A small recursive descent parser, so that no input is ever executed as code.
export function evaluate(text) {
  const source = String(text);
  if (!/^[\d\s.,+\-*/()]+$/.test(source)) return NaN;
  const tokens = source.replaceAll(',', '.').match(/\d*\.?\d+\.?|\S/g) ?? [];
  let at = 0;

  const factor = () => {
    const token = tokens[at++];
    if (token === '-') return -factor();
    if (token === '+') return factor();
    if (token === '(') {
      const value = sum();
      return tokens[at++] === ')' ? value : NaN;
    }
    return /\d/.test(token ?? '') ? Number(token) : NaN;
  };
  const product = () => {
    let value = factor();
    while (tokens[at] === '*' || tokens[at] === '/') {
      if (tokens[at++] === '*') value *= factor();
      else value /= factor();
    }
    return value;
  };
  const sum = () => {
    let value = product();
    while (tokens[at] === '+' || tokens[at] === '-') {
      if (tokens[at++] === '+') value += product();
      else value -= product();
    }
    return value;
  };

  const result = sum();
  return at === tokens.length && Number.isFinite(result) ? result : NaN;
}
