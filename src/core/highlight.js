// Splits WGSL source into tokens for syntax coloring.
const KEYWORDS = new Set(
  (
    'alias break case const continue continuing default diagnostic discard else enable false fn ' +
    'for if let loop override requires return struct switch true var while'
  ).split(' '),
);

const TYPES =
  /^(array|atomic|bool|f16|f32|i32|u32|ptr|sampler|sampler_comparison|texture_\w+|(vec[234]|mat[234]x[234])[fhiu]?)$/;

const TOKENS =
  /(\/\/.*|\/\*[\s\S]*?(?:\*\/|$))|(@\w+)|(\b0[xX][\da-fA-F]+[iu]?|(?:\b\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?[fhiu]?)|([A-Za-z_]\w*)|(\s+|[^\sA-Za-z_\d@./]+|[\s\S])/g;

// Returns [{ type, text }]; type is '' for plain text. The texts join back into `code`.
export function tokenize(code) {
  const tokens = [];
  for (const match of code.matchAll(TOKENS)) {
    const [text, comment, attribute, number, word] = match;
    let type = '';
    if (comment) type = 'comment';
    else if (attribute) type = 'attribute';
    else if (number) type = 'number';
    else if (word) {
      if (KEYWORDS.has(word)) type = 'keyword';
      else if (TYPES.test(word)) type = 'type';
      else if (/^\s*[(<]/.test(code.slice(match.index + word.length))) type = 'call';
    }
    const last = tokens.at(-1);
    if (last && last.type === type) last.text += text;
    else tokens.push({ type, text });
  }
  return tokens;
}
