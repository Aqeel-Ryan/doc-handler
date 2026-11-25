/**
 * The text of a finding is composed by the server in English (every rule, today). A few rules added with the transshipment and plausibility work are also shown in the reader's language: the
 * screen recognises the finding by its rule id and fills a template that has an Arabic entry. Anything else is shown as written.
 */
type Tr = (text: string, vars?: Record<string, string | number | null | undefined>) => string;

export function findingText(f: { rule_id: string; title: string; detail: string }, tr: Tr): { title: string; detail: string } {
  if (f.rule_id === 'P2.pallets_per_container') {
    const t = /^(\d[\d,.]*) pallets cannot fit in (\d+) × (\d+)' containers?$/.exec(f.title);
    const d = /^The (.+?) shows ([\d,.]+) pallets\. (\d+) containers? of (\d+)' holds? about (\d+) at most \((\d+) each\)\./.exec(f.detail);
    if (t && d) {
      return {
        title: tr("{pallets} pallets cannot fit in {count} × {length}' containers", { pallets: t[1], count: t[2], length: t[3] }),
        detail: tr("The {doc} shows {pallets} pallets. {count} containers of {length}' hold about {max} at most ({each} each). Check the number of pallets, or whether they are not pallets, or how many containers there are.", { doc: d[1], pallets: d[2], count: d[3], length: d[4], max: d[5], each: d[6] }),
      };
    }
  }
  return { title: f.title, detail: f.detail };
}
