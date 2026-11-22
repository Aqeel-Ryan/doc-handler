// ESLint rule: user-facing text in the web app is never a literal. It is wrapped in <T>…</T>, or goes through tr('…') (components/T, lib/api getTr), so it has an Arabic entry
// (apps/web/lib/ar-strings.ts; a test fails when one is missing). Flags, in JSX:
//   - text between tags that contains letters,
//   - the user-facing attributes (placeholder, title, aria-label, alt, label, …) given a string,
//   - a string written inside {…} as a child (a literal, either side of ?: and && / ||, or a template with letters).
// Not flagged: text inside <T>, strings with no letters (punctuation, numbers, units of one letter), class names, hrefs, ids and the like (other attributes), and code in tests.
// A literal that must stay as it is (a code sample, a brand) goes through <T> too: its Arabic is the same text.
const USER_ATTRS = new Set(['placeholder', 'title', 'aria-label', 'aria-description', 'aria-placeholder', 'alt', 'label']);
// Properties that hold text shown to people (a label in a list, a menu entry, a message in state): their string must come through tr() or uiText().
const TEXT_PROPS = new Set(['label', 'title', 'text', 'message', 'hint', 'description', 'placeholder', 'heading', 'subtitle', 'empty', 'cta', 'intro', 'note', 'help', 'summary', 'tooltip', 'caption', 'body', 'error']);
const looksLikeSentence = (s) => /[A-Za-z]{3,}.* [A-Za-z]{2,}|^[A-Z][a-z]{3,}/.test(s) && !/^[a-z0-9_.\-/:#@]+$/.test(s);
const hasWords = (s) => /[A-Za-z؀-ۿ]{2,}/.test(s.replace(/&[a-z#0-9]+;/gi, ''));

export default {
  meta: { type: 'problem', docs: { description: 'No hard-coded user-facing text in the web app' }, schema: [], messages: {
    text: 'Hard-coded text “{{t}}”: wrap it in <T>…</T> (components/T) so it has an Arabic entry.',
    attr: 'Hard-coded {{name}}="{{t}}": use tr() (useTr() in a client component, getTr() in a server one) so it has an Arabic entry.',
    expr: 'Hard-coded text “{{t}}” in an expression: use tr() so it has an Arabic entry.',
    prop: 'Hard-coded {{name}}: “{{t}}”: write it as tr(\'…\') inside a component, or uiText(\'…\') in a list defined outside one, so it has an Arabic entry.',
  } },
  create(context) {
    const inT = (node) => { for (let n = node.parent; n; n = n.parent) if (n.type === 'JSXElement' && n.openingElement.name.type === 'JSXIdentifier' && n.openingElement.name.name === 'T') return true; return false; };
    const short = (s) => s.replace(/\s+/g, ' ').trim().slice(0, 40);
    const literalsOf = (node, out = []) => {
      if (!node) return out;
      if (node.type === 'Literal' && typeof node.value === 'string') out.push(node);
      else if (node.type === 'TemplateLiteral') { if (node.quasis.some((q) => hasWords(q.value.cooked ?? ''))) out.push(node); }
      else if (node.type === 'ConditionalExpression') { literalsOf(node.consequent, out); literalsOf(node.alternate, out); }
      else if (node.type === 'LogicalExpression') { literalsOf(node.left, out); literalsOf(node.right, out); }
      return out;
    };
    return {
      Property(node) {
        const k = node.key.type === 'Identifier' ? node.key.name : node.key.type === 'Literal' ? String(node.key.value) : '';
        if (!TEXT_PROPS.has(k) || node.value.type !== 'Literal' || typeof node.value.value !== 'string') return;
        if (looksLikeSentence(node.value.value)) context.report({ node: node.value, messageId: 'prop', data: { name: k, t: short(node.value.value) } });
      },
      JSXText(node) { if (hasWords(node.value) && !inT(node)) context.report({ node, messageId: 'text', data: { t: short(node.value) } }); },
      JSXAttribute(node) {
        const name = node.name.type === 'JSXIdentifier' ? node.name.name : '';
        if (!USER_ATTRS.has(name) || !node.value) return;
        const lits = node.value.type === 'Literal' ? [node.value] : node.value.type === 'JSXExpressionContainer' ? literalsOf(node.value.expression) : [];
        for (const l of lits) { const t = l.type === 'Literal' ? String(l.value) : l.quasis.map((q) => q.value.cooked).join('…'); if (hasWords(t)) context.report({ node: l, messageId: 'attr', data: { name, t: short(t) } }); }
      },
      JSXExpressionContainer(node) {
        if (node.parent.type === 'JSXAttribute' || inT(node)) return;
        for (const l of literalsOf(node.expression)) { const t = l.type === 'Literal' ? String(l.value) : l.quasis.map((q) => q.value.cooked).join('…'); if (hasWords(t)) context.report({ node: l, messageId: 'expr', data: { t: short(t) } }); }
      },
    };
  },
};
