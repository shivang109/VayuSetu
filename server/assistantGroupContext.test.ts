import { describe, expect, it } from 'vitest';
import {
  buildAssistantSystemInstruction,
  extractActionProposal,
  parseAssistantGroupContext,
} from './aiService';

describe('assistant group context', () => {
  const groups = [
    { community_id: 'grp_family', community_name: 'Family' },
    { community_id: 'grp_work', community_name: 'Work Circle' },
  ];

  it('accepts only bounded, valid group identifiers and names from client context', () => {
    const parsed = parseAssistantGroupContext([
      ...groups,
      { community_id: 'grp_family', community_name: 'Duplicate ID' },
      { community_id: 'grp_invalid/id', community_name: 'Invalid ID' },
      { community_id: 'grp_empty', community_name: ' ' },
      { community_id: 7, community_name: 'Invalid shape' },
    ]);

    expect(parsed).toEqual(groups);
  });

  it('limits prompt context and includes actual group IDs and names', () => {
    const manyGroups = Array.from({ length: 60 }, (_, index) => ({
      community_id: `grp_${index}`,
      community_name: `Group ${index}`,
    }));
    const parsed = parseAssistantGroupContext(manyGroups);
    const prompt = buildAssistantSystemInstruction(undefined, new Date(), parsed);

    expect(parsed).toHaveLength(50);
    expect(prompt).toContain('"id": "grp_0"');
    expect(prompt).toContain('"name": "Group 0"');
    expect(prompt).toContain('"id": "grp_49"');
    expect(prompt).not.toContain('"id": "grp_50"');
    expect(prompt).toContain('Firestore rules authorize every group operation');
  });

  it('replaces model-invented IDs with the current listed group that matches the user request', () => {
    const response = [
      'I have prepared the alert.',
      '```action',
      JSON.stringify({
        action: 'prepare_notification',
        groupId: 'grp_model_invented',
        groupName: 'Family',
        message: 'Air quality may worsen this afternoon.',
        notificationType: 'forecast',
        severity: 'high',
      }),
      '```',
    ].join('\n');

    const { actionProposal } = extractActionProposal(
      response,
      'Notify my Family group that air quality may worsen.',
      groups
    );

    expect(actionProposal).toMatchObject({
      action: 'prepare_notification',
      groupId: 'grp_family',
      groupName: 'Family',
      groupResolution: 'resolved',
    });
  });

  it('leaves unknown or ambiguous group proposals unresolved', () => {
    const unknown = extractActionProposal(
      [
        'I prepared an alert.',
        '```action',
        JSON.stringify({
          action: 'prepare_notification',
          groupId: 'grp_unknown',
          groupName: 'Unknown group',
          message: 'Air quality may worsen.',
        }),
        '```',
      ].join('\n'),
      'Notify Unknown group',
      groups
    ).actionProposal;
    expect(unknown?.groupId).toBeUndefined();
    expect(unknown?.groupResolution).toBe('unmatched');

    const similarGroups = [
      { community_id: 'grp_one', community_name: 'Chanter Panter' },
      { community_id: 'grp_two', community_name: 'Chanter-Panter' },
    ];
    const ambiguous = extractActionProposal(
      [
        'I prepared an alert.',
        '```action',
        JSON.stringify({
          action: 'prepare_notification',
          groupId: 'grp_model',
          groupName: 'Chanter--Panter',
          message: 'Air quality may worsen.',
        }),
        '```',
      ].join('\n'),
      'Send an alert',
      similarGroups
    ).actionProposal;
    expect(ambiguous?.groupId).toBeUndefined();
    expect(ambiguous?.groupResolution).toBe('ambiguous');
    expect(ambiguous?.groupCandidates).toHaveLength(2);
  });
});
