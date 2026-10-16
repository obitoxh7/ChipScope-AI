/** Command transcripts need command boundaries, independently of filenames.
 * Views retain original line numbers; unit declarations belong to the preamble
 * or their own command, never to a neighbouring command's evidence. */
export interface OpenRoadSections {
  type: 'setup' | 'hold' | 'timing';
  pathContent: string;
  summaries: Map<number, 'wns' | 'tns' | 'whs' | 'ths'>;
  units: Map<number, 'ps' | 'ns' | 'us' | null | undefined>;
  warnings: string[];
}
const command = (line: string) => line.match(/^[ \t]*(?:finish[ \t]+(.+)|((?:report_[a-z_]+)(?:[ \t]+.*)?))[ \t]*$/i)?.slice(1).find(Boolean)?.trim().replace(/[ \t]+/g, ' ').toLowerCase();
const declaration = (line: string) => line.match(/^[ \t]*(?:time units?|units)[ \t]*[:=][ \t]*(.*)$/i)?.[1]?.trim().toLowerCase();
type Unit = 'ps' | 'ns' | 'us' | null | undefined;
function unitOf(lines: string[], inherited?: Unit): Unit {
  const declarations = lines.map(declaration).filter((value): value is string => value !== undefined);
  if (!declarations.length) return inherited;
  const values = new Set(declarations);
  if (values.size !== 1 || inherited === null) return null;
  const value = declarations[0];
  if (inherited && value !== inherited) return null;
  return value === 'ps' || value === 'ns' || value === 'us' ? value : null;
}

export function openRoadSections(content: string): OpenRoadSections | undefined {
  const lines = content.split(/\r?\n/);
  const headings = lines.flatMap((line, index) => { const name = command(line); return name ? [{ name, index }] : []; });
  if (!headings.some(h => /^report_(?:checks|wns|tns)(?: |$)/.test(h.name))) return undefined;
  const sections = headings.map((h, i) => ({ ...h, end: headings[i + 1]?.index ?? lines.length }));
  const preamble = lines.slice(0, headings[0].index);
  const inherited = unitOf(preamble);
  const max = sections.filter(s => s.name === 'report_checks -path_delay max');
  const min = sections.filter(s => s.name === 'report_checks -path_delay min');
  const summaryScopes = new Set(sections.filter(s => /^report_(?:wns|tns)(?: -(?:max|min))?$/.test(s.name))
    .flatMap(s => lines.slice(s.index + 1, s.end).flatMap(line => {
      const found = line.match(/^\s*(?:wns|tns)\s+(max|min)\b/i)?.[1]?.toLowerCase();
      return found ? [found] : [];
    })));
  const scope = max.length ? 'max' : min.length ? 'min' : summaryScopes.size === 1 ? [...summaryScopes][0] : undefined;
  const primary = scope === 'max' ? max : scope === 'min' ? min : [];
  const warnings: string[] = [];
  const summaries: OpenRoadSections['summaries'] = new Map();
  const units: OpenRoadSections['units'] = new Map();
  const pathLines = lines.map(() => '');
  const reportHeading = preamble.join('\n').match(/^[ \t]*(?:[#*][ \t]*)?Report(?:[ \t]+Type)?[ \t]*[:=][ \t]*(.*)$/im)?.[1] ?? '';
  const declaredHold = /\bhold\b/i.test(reportHeading);
  const declaredSetup = /\bsetup\b/i.test(reportHeading);
  if (declaredHold && declaredSetup || declaredHold && scope === 'max' || declaredSetup && scope === 'min') {
    return { type: 'timing', pathContent: pathLines.join('\n'), summaries, units,
      warnings: ['Report heading contradicts command timing scope; no timing facts selected.'] };
  }
  if (primary.length !== 1) warnings.push('Missing or repeated primary report_checks command; path selection is ambiguous and no paths were merged.');
  for (const section of sections) {
    const body = lines.slice(section.index + 1, section.end);
    const unit = unitOf(body, inherited);
    if (unit === null) warnings.push(`Unsupported or contradictory time-unit context in command at line ${section.index + 1}.`);
    const summary = section.name.match(/^report_(wns|tns)(?: -(max|min))?$/);
    if (scope && summary && (!summary[2] || summary[2] === scope)) {
      for (let i = section.index + 1; i < section.end; i++) {
        if (!new RegExp(`^\\s*${summary[1]}\\b`, 'i').test(lines[i])) continue;
        const opposite = scope === 'max' ? 'min' : 'max';
        if (new RegExp(`^\\s*${summary[1]}\\s+${opposite}\\b`, 'i').test(lines[i])) continue;
        const metric = summary[1] === 'wns' ? (scope === 'max' ? 'wns' : 'whs') : (scope === 'max' ? 'tns' : 'ths');
        summaries.set(i, metric);
        units.set(i, unit === null ? null : unitOf(lines.slice(section.index + 1, i), inherited));
      }
    }
    if (primary.length === 1 && section.index === primary[0].index) {
      // Contradictory path declarations invalidate this command rather than
      // changing its scope or letting the enclosing report override them.
      const types = body.flatMap(line => [...line.matchAll(/^[ \t]*Path Type[ \t]*:[ \t]*(.*)$/gi)].map(m => m[1].trim().toLowerCase()));
      if (types.some(t => t !== scope && t !== (scope === 'max' ? 'setup' : 'hold'))) {
        warnings.push(`Path type contradicts command at line ${section.index + 1}; paths unavailable.`);
        continue;
      }
      if (unit === null) continue;
      // Retain declarations at their real source locations; no fabricated
      // unit token is inserted in a source evidence view.
      preamble.forEach((line, i) => { if (declaration(line)) pathLines[i] = line; });
      for (let i = section.index; i < section.end; i++) pathLines[i] = lines[i];
    }
  }
  warnings.push(`Command transcript: retained only the primary report_checks -path_delay ${scope ?? 'unknown'} section; other commands remain separate.`);
  return { type: scope === 'max' ? 'setup' : scope === 'min' ? 'hold' : 'timing', pathContent: pathLines.join('\n'), summaries, units, warnings };
}
