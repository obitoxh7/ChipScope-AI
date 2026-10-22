/** OpenSTA SdcNetwork::staToSdc, restricted to the verified OpenROAD dialect.
 * DEF writeInst emits dbInst::getName verbatim. Never unescape the STA side:
 * its names have already passed through staToSdc. Doubled backslashes survive.
 */
export const IDENTITY_RULE = 'openroad-sdc-escapes-v1' as const;
export interface PhysicalIdentityResolution {
  staName: string;
  canonicalIdentity: string | null;
  state: 'EXACT' | 'NORMALIZED' | 'UNRESOLVED' | 'AMBIGUOUS';
  physicalName: string | null;
  candidates: string[];
  invalidPhysicalNames: string[];
  rule: typeof IDENTITY_RULE;
}

function validName(name: string): boolean {
  return name.length > 0 && !/[\s\x00-\x1f\x7f]/.test(name);
}

/**
 * Canonicalizes only the supported DEF-side OpenROAD escape dialect for joins
 * with STA names. Escaped brackets/slashes are decoded; doubled backslashes
 * remain doubled. Unknown escapes, whitespace or control characters return null.
 *
 * STA names have already passed through staToSdc and must not be unescaped by
 * this function. Canonical equality supports an identity lookup, not proof of
 * compatible captures, placement coordinates or electrical equivalence.
 */
export function physicalCanonicalIdentity(name: string): string | null {
  if (!validName(name)) return null;
  let result = '';
  for (let i = 0; i < name.length; i++) {
    const ch = name[i];
    if (ch !== '\\') { result += ch; continue; }
    const next = name[++i];
    if (next === '\\') result += '\\\\';
    else if (next === '[' || next === ']' || next === '/') result += next;
    else return null; // Unknown escapes are not evidence of an alias.
  }
  return result;
}

function staCanonicalIdentity(name: string): string | null {
  if (!validName(name)) return null;
  for (let i = 0; i < name.length; i++) {
    if (name[i] === '\\' && name[++i] !== '\\') return null;
  }
  return name;
}

/**
 * Indexes DEF-side names once and returns a resolver for already-normalized STA
 * instance spellings. Restricted escaping avoids merging distinct objects by
 * aggressive string cleanup during timing-to-placement correlation.
 *
 * Duplicate candidates remain AMBIGUOUS, even for identical strings. Invalid
 * physical names prevent otherwise unique resolutions; unsupported/unmatched
 * names remain UNRESOLVED. Only a unique usable candidate supplies physicalName,
 * marked EXACT or NORMALIZED with the applied rule and candidate diagnostics.
 * The input can include unplaced names, so success alone does not prove a
 * placement exists; callers must separately require source-bearing coordinates.
 *
 * @param physicalNames - Physical-name inventory for one comparison context.
 * @returns A per-STA-name resolver; it does not authorize cross-capture joins.
 */
export function createPhysicalIdentityResolver(physicalNames: readonly string[]) {
  const index = new Map<string, string[]>();
  const invalidPhysicalNames: string[] = [];
  for (const name of physicalNames) {
    const canonical = physicalCanonicalIdentity(name);
    if (canonical === null) { invalidPhysicalNames.push(name); continue; }
    const bucket = index.get(canonical) ?? [];
    bucket.push(name); // Duplicate records are ambiguity, never last-write-wins.
    index.set(canonical, bucket);
  }
  return (staName: string): PhysicalIdentityResolution => {
    const canonicalIdentity = staCanonicalIdentity(staName);
    const candidates = canonicalIdentity === null ? [] : [...(index.get(canonicalIdentity) ?? [])];
    const state = candidates.length > 1 ? 'AMBIGUOUS' : invalidPhysicalNames.length || candidates.length === 0 ? 'UNRESOLVED'
      : candidates[0] === staName ? 'EXACT' : 'NORMALIZED';
    return { staName, canonicalIdentity, state, physicalName: state === 'EXACT' || state === 'NORMALIZED' ? candidates[0] : null,
      candidates, invalidPhysicalNames: [...invalidPhysicalNames], rule: IDENTITY_RULE };
  };
}
