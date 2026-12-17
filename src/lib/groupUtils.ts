import { LeaderboardEntry } from '../types/fantasy';

const STANDARD_GROUP_LETTERS = new Set(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']);

function inferGroupStyle(knownGroups: string[]): {
  useGroupPrefix: boolean;
  knownSingleLetters: Set<string>;
} {
  let hasPrefixStyle = false;
  let hasBareLetterStyle = false;
  const knownSingleLetters = new Set<string>();

  for (const raw of knownGroups) {
    const t = raw.trim();
    if (!t) continue;
    const prefixMatch = t.match(/^(?:group|grp)\s+([a-z])$/i);
    if (prefixMatch) {
      hasPrefixStyle = true;
      knownSingleLetters.add(prefixMatch[1].toUpperCase());
      continue;
    }
    if (/^(?:group|grp)\s+/i.test(t)) {
      hasPrefixStyle = true;
      continue;
    }
    if (/^[a-z]$/i.test(t)) {
      hasBareLetterStyle = true;
      knownSingleLetters.add(t.toUpperCase());
    }
  }

  return {
    useGroupPrefix: hasPrefixStyle && !hasBareLetterStyle,
    knownSingleLetters,
  };
}

/**
 * Always picks group names from database participant/leaderboard rows when present,
 * falling back to tournament.groups from the database only when no rows exist yet.
 */
export function getEffectiveKnownGroups(
  tournamentGroups: string[] = [],
  rowGroupNames: string[] = []
): string[] {
  const nonEmptyRows = rowGroupNames.map((g) => (g || '').trim()).filter(Boolean);
  if (nonEmptyRows.length > 0) {
    return nonEmptyRows;
  }
  return tournamentGroups.map((g) => (g || '').trim()).filter(Boolean);
}

/**
 * Resolves a raw group entry (e.g. "B", "BC", "Group BC", "B, C", "B / C")
 * into canonical individual group names matching the database's naming style.
 */
export function resolveParticipantGroups(
  rawGroupName: string,
  knownGroups: string[] = []
): string[] {
  const trimmed = (rawGroupName || '').trim();
  if (!trimmed) return [];

  const { useGroupPrefix, knownSingleLetters } = inferGroupStyle(knownGroups);
  const formatLetter = (letter: string) =>
    useGroupPrefix ? `Group ${letter.toUpperCase()}` : letter.toUpperCase();

  const segments = trimmed
    .split(/[,/&+;|]+|\s+and\s+/i)
    .map((s) => s.trim())
    .filter(Boolean);

  const resolved: string[] = [];
  const seen = new Set<string>();
  const pushUnique = (g: string) => {
    if (g && !seen.has(g)) {
      seen.add(g);
      resolved.push(g);
    }
  };

  for (const seg of segments) {
    const prefixMatch = seg.match(/^(?:group|grp)\s+(.+)$/i);
    const cleaned = (prefixMatch ? prefixMatch[1] : seg).trim();
    if (!cleaned) continue;

    // Single letter like "B" or "Group B"
    if (/^[a-z]$/i.test(cleaned)) {
      pushUnique(formatLetter(cleaned));
      continue;
    }

    // Space-separated single letters like "B C" or "Group B C"
    if (/^[a-z](?:\s+[a-z])+$/i.test(cleaned)) {
      for (const ch of cleaned.split(/\s+/)) {
        pushUnique(formatLetter(ch));
      }
      continue;
    }

    // Compact multi-letter group codes like "BC", "AB", "ABC", "Group BC", "bc"
    if (/^[a-z]{2,6}$/i.test(cleaned)) {
      const letters = cleaned.toUpperCase().split('');
      const uniqueLetters = Array.from(new Set(letters));
      const allKnown =
        knownSingleLetters.size > 0 &&
        uniqueLetters.every((ch) => knownSingleLetters.has(ch));
      const allStandardGroupCodes =
        uniqueLetters.length === letters.length &&
        uniqueLetters.every((ch) => STANDARD_GROUP_LETTERS.has(ch)) &&
        (cleaned === cleaned.toUpperCase() || cleaned.length <= 3);

      if (uniqueLetters.length >= 2 && (allKnown || allStandardGroupCodes)) {
        for (const ch of uniqueLetters) {
          pushUnique(formatLetter(ch));
        }
        continue;
      }
    }

    pushUnique(seg);
  }

  return resolved;
}

/**
 * Collects clean, expanded group options strictly from database group names.
 * Ensures compound entries like "BC" populate individual groups (e.g. "B" and "C") instead of "BC".
 */
export function collectAvailableGroups(
  tournamentGroups: string[] = [],
  rowGroupNames: string[] = []
): string[] {
  const source = getEffectiveKnownGroups(tournamentGroups, rowGroupNames);
  const set = new Set<string>();
  for (const g of source) {
    for (const resolved of resolveParticipantGroups(g, source)) {
      set.add(resolved);
    }
  }
  return ['All Groups', ...Array.from(set).sort()];
}

/**
 * Returns true if the participant/entry belongs to the selected groupFilter.
 */
export function matchesGroupFilter(
  rawGroupName: string,
  groupFilter: string,
  tournamentGroups: string[] = [],
  rowGroupNames?: string[]
): boolean {
  if (!groupFilter || groupFilter === 'All Groups') return true;
  const known = rowGroupNames ? getEffectiveKnownGroups(tournamentGroups, rowGroupNames) : tournamentGroups;
  const resolved = resolveParticipantGroups(rawGroupName, known);
  if (resolved.includes(groupFilter)) return true;
  return rawGroupName.trim() === groupFilter;
}

function assignRanks(items: Array<{ id: string; score: number }>): Map<string, number> {
  const sorted = [...items].sort((a, b) => b.score - a.score);
  const rankMap = new Map<string, number>();
  let prevScore: number | null = null;
  let prevRank = 0;
  sorted.forEach((item, idx) => {
    const rank = prevScore !== null && item.score === prevScore ? prevRank : idx + 1;
    prevScore = item.score;
    prevRank = rank;
    rankMap.set(item.id, rank);
  });
  return rankMap;
}

/**
 * Computes exact within-group competition ranks (current & previous) for a specific group filter.
 * Keyed by participantId.
 */
export function computeGroupRankMaps(
  entries: LeaderboardEntry[],
  targetGroup: string,
  tournamentGroups: string[] = []
): { currentRankMap: Map<string, number>; prevRankMap: Map<string, number> } {
  const rowGroupNames = entries.map((e) => e.groupName);
  const known = getEffectiveKnownGroups(tournamentGroups, rowGroupNames);
  const members =
    targetGroup === 'All Groups'
      ? entries
      : entries.filter((e) => matchesGroupFilter(e.groupName, targetGroup, known));

  const currentRankMap = assignRanks(
    members.map((e) => ({ id: e.participantId, score: e.totalPoints }))
  );

  const prevScores = members.map((e) => ({
    id: e.participantId,
    score: e.matchesPlayed <= 1 ? e.totalPoints : e.totalPoints - e.latestMatchPoints,
  }));
  const rawPrevMap = assignRanks(prevScores);
  const prevRankMap = new Map<string, number>();
  for (const e of members) {
    if (e.matchesPlayed <= 1) {
      prevRankMap.set(e.participantId, currentRankMap.get(e.participantId) || 1);
    } else {
      prevRankMap.set(e.participantId, rawPrevMap.get(e.participantId) || currentRankMap.get(e.participantId) || 1);
    }
  }

  return { currentRankMap, prevRankMap };
}

