// Obsidian frontmatter for the browser-check reports in docs/design/built/ (see CLAUDE.md, "Docs").
// A fresh run is the current record of that check; the date says when it ran.
export function reportFrontmatter(summary: string, tags: string[]): string {
  return [
    '---',
    'type: record',
    'status: current',
    `updated: ${new Date().toISOString().slice(0, 10)}`,
    `summary: ${JSON.stringify(summary)}`,
    `tags: [${['marsa/ui', 'marsa/eval', ...tags].join(', ')}]`,
    '---',
    '',
  ].join('\n');
}
