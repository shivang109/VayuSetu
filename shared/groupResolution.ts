export interface GroupResolutionCandidate {
  community_id: string;
  community_name: string;
}

export type GroupResolutionStatus = 'resolved' | 'ambiguous' | 'unmatched' | 'no_groups';

export type GroupResolution =
  | {
      status: 'resolved';
      group: GroupResolutionCandidate;
      candidates: GroupResolutionCandidate[];
    }
  | {
      status: 'ambiguous' | 'unmatched' | 'no_groups';
      candidates: GroupResolutionCandidate[];
    };

function normalizeExactGroupName(value: string): string {
  return value.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
}

function extractExplicitGroupTarget(message: string): string | undefined {
  const patterns = [
    /\b(?:notify|alert|warn|broadcast|message|tell|send)\b(?:\s+(?:an?|my|the|group|community|alert|notification|to|for)){0,6}\s+(.+?)\s+(?:group|community)\b/i,
    /\b(?:notify|alert|warn|broadcast|message|tell|send)\b.{0,40}?\bto\s+(.+?)(?=\s+(?:that|about|regarding|because)\b|[.!?]|$)/i,
    /\b(?:notify|alert|warn|broadcast|message|tell)\b(?:\s+my)?\s+(.+?)(?=\s+(?:that|about|regarding|because)\b|[.!?]|$)/i,
  ];
  const genericWords = new Set([
    'a',
    'an',
    'alert',
    'broadcast',
    'community',
    'for',
    'group',
    'message',
    'my',
    'notification',
    'send',
    'tell',
    'the',
    'to',
    'warn',
    'notify',
  ]);
  for (const pattern of patterns) {
    const match = message.match(pattern);
    if (!match?.[1]) continue;
    const candidate = match[1]
      .trim()
      .replace(/^["'“”‘’]+|["'“”‘’]+$/g, '')
      .replace(/\s+(?:group|community)$/i, '')
      .replace(/^(?:my|the|a|an)\s+/i, '')
      .trim();
    const meaningfulWords = normalizeGroupName(candidate)
      .split(' ')
      .filter((word) => word && !genericWords.has(word));
    if (candidate && meaningfulWords.length > 0) {
      return candidate;
    }
  }
  return undefined;
}

export function normalizeGroupName(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export function resolveGroupTarget(
  groups: readonly GroupResolutionCandidate[],
  target: { groupId?: string; groupName?: string },
  userMessage?: string
): GroupResolution {
  const uniqueGroups = groups.filter(
    (group, index) =>
      group.community_id.trim() &&
      group.community_name.trim() &&
      groups.findIndex((candidate) => candidate.community_id === group.community_id) === index
  );
  if (uniqueGroups.length === 0) return { status: 'no_groups', candidates: [] };

  if (userMessage) {
    const explicitTarget = extractExplicitGroupTarget(userMessage);
    if (explicitTarget) {
      const exactName = normalizeExactGroupName(explicitTarget);
      const exactMatches = uniqueGroups.filter(
        (group) => normalizeExactGroupName(group.community_name) === exactName
      );
      if (exactMatches.length === 1) {
        return { status: 'resolved', group: exactMatches[0], candidates: [] };
      }
      if (exactMatches.length > 1) {
        return { status: 'ambiguous', candidates: exactMatches };
      }
      const normalizedName = normalizeGroupName(explicitTarget);
      const nameMatches = uniqueGroups.filter(
        (group) => normalizeGroupName(group.community_name) === normalizedName
      );
      if (nameMatches.length === 1) {
        return { status: 'resolved', group: nameMatches[0], candidates: [] };
      }
      if (nameMatches.length > 1) {
        return { status: 'ambiguous', candidates: nameMatches };
      }
      return { status: 'unmatched', candidates: [...uniqueGroups] };
    }

    const exactMessage = ` ${normalizeExactGroupName(userMessage)} `;
    const exactMentions = uniqueGroups.filter((group) => {
      const name = normalizeExactGroupName(group.community_name);
      return name.length > 0 && exactMessage.includes(` ${name} `);
    });
    const normalizedMessage = ` ${normalizeGroupName(userMessage)} `;
    const mentions =
      exactMentions.length > 0
        ? exactMentions
        : uniqueGroups.filter((group) => {
            const name = normalizeGroupName(group.community_name);
            return name.length > 0 && normalizedMessage.includes(` ${name} `);
          });
    if (mentions.length === 1) {
      return { status: 'resolved', group: mentions[0], candidates: [] };
    }
    if (mentions.length > 1) {
      return { status: 'ambiguous', candidates: mentions };
    }
    if (
      /\b(?:notify|alert|warn|broadcast|send|tell|message)\b/i.test(userMessage) &&
      uniqueGroups.length > 1
    ) {
      return { status: 'ambiguous', candidates: [...uniqueGroups] };
    }
  }

  const idMatch = target.groupId
    ? uniqueGroups.find((group) => group.community_id === target.groupId)
    : undefined;
  if (idMatch) return { status: 'resolved', group: idMatch, candidates: [] };

  const rawName = target.groupName?.trim() || '';
  if (!rawName) {
    return uniqueGroups.length === 1
      ? { status: 'resolved', group: uniqueGroups[0], candidates: [] }
      : { status: 'ambiguous', candidates: [...uniqueGroups] };
  }

  const exactName = normalizeExactGroupName(rawName);
  const exactMatches = uniqueGroups.filter(
    (group) => normalizeExactGroupName(group.community_name) === exactName
  );
  if (exactMatches.length === 1) {
    return { status: 'resolved', group: exactMatches[0], candidates: [] };
  }
  if (exactMatches.length > 1) {
    return { status: 'ambiguous', candidates: exactMatches };
  }

  const normalizedName = normalizeGroupName(rawName);
  if (!normalizedName) {
    return { status: 'unmatched', candidates: [...uniqueGroups] };
  }
  const nameMatches = uniqueGroups.filter(
    (group) => normalizeGroupName(group.community_name) === normalizedName
  );
  if (nameMatches.length === 1) {
    return { status: 'resolved', group: nameMatches[0], candidates: [] };
  }
  if (nameMatches.length > 1) {
    return { status: 'ambiguous', candidates: nameMatches };
  }
  return { status: 'unmatched', candidates: [...uniqueGroups] };
}
