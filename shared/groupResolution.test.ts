import { describe, expect, it } from 'vitest';
import { resolveGroupTarget } from './groupResolution';

const groups = [
  { community_id: 'grp_1', community_name: 'Chanter Panter' },
  { community_id: 'grp_2', community_name: 'Chanter-Panter' },
  { community_id: 'grp_3', community_name: 'Family' },
];

describe('resolveGroupTarget', () => {
  it('matches a valid group name despite case, punctuation, and spacing differences', () => {
    expect(
      resolveGroupTarget(
        [{ community_id: 'grp_1', community_name: 'Chanter  Panter' }],
        { groupName: '  CHANTER-PANTER  ' }
      )
    ).toMatchObject({ status: 'resolved', group: { community_id: 'grp_1' } });
  });

  it('matches a valid identifier and returns the canonical server group name', () => {
    expect(resolveGroupTarget(groups, { groupId: 'grp_3', groupName: 'Invented name' })).toEqual({
      status: 'resolved',
      group: groups[2],
      candidates: [],
    });
  });

  it('does not guess between similar normalized names', () => {
    expect(resolveGroupTarget(groups, { groupName: 'Chanter--Panter' })).toMatchObject({
      status: 'ambiguous',
      candidates: groups.slice(0, 2),
    });
  });

  it('uses an exact displayed name to disambiguate punctuation variants', () => {
    expect(resolveGroupTarget(groups, { groupName: 'Chanter Panter' })).toMatchObject({
      status: 'resolved',
      group: groups[0],
    });
  });

  it('prefers the group explicitly named by the user over a different model-selected group', () => {
    expect(
      resolveGroupTarget(
        [
          { community_id: 'grp_family', community_name: 'Family' },
          { community_id: 'grp_work', community_name: 'Work' },
        ],
        { groupId: 'grp_work', groupName: 'Work' },
        'Notify my Family group that the AQI is worsening'
      )
    ).toMatchObject({ status: 'resolved', group: { community_id: 'grp_family' } });
  });

  it('does not retarget an explicitly unknown name to a valid model-selected ID', () => {
    expect(
      resolveGroupTarget(
        [
          { community_id: 'grp_family', community_name: 'Family' },
          { community_id: 'grp_work', community_name: 'Work' },
        ],
        { groupId: 'grp_family', groupName: 'Family' },
        'Notify Chanter panter group that air quality is worsening'
      )
    ).toMatchObject({ status: 'unmatched', candidates: expect.any(Array) });
  });

  it('requires a choice when a group alert names no target and multiple groups exist', () => {
    expect(
      resolveGroupTarget(
        [
          { community_id: 'grp_family', community_name: 'Family' },
          { community_id: 'grp_work', community_name: 'Work' },
        ],
        { groupId: 'grp_family', groupName: 'Family' },
        'Send an alert to my group'
      )
    ).toMatchObject({
      status: 'ambiguous',
      candidates: [{ community_id: 'grp_family' }, { community_id: 'grp_work' }],
    });
  });

  it('returns available choices for unknown names and IDs', () => {
    expect(resolveGroupTarget(groups, { groupId: 'grp_missing', groupName: 'Unknown group' })).toEqual({
      status: 'unmatched',
      candidates: groups,
    });
  });

  it('never accepts an unknown ID by itself', () => {
    expect(resolveGroupTarget(groups, { groupId: 'grp_missing' })).toMatchObject({
      status: 'ambiguous',
      candidates: groups,
    });
  });

  it('reports an empty membership list without inventing a group', () => {
    expect(resolveGroupTarget([], { groupName: 'Family' })).toEqual({
      status: 'no_groups',
      candidates: [],
    });
  });

  it('requires a choice when there is no target and multiple groups exist', () => {
    expect(resolveGroupTarget(groups, {})).toMatchObject({
      status: 'ambiguous',
      candidates: groups,
    });
  });

  it('can resolve a proposal after the live group list refreshes', () => {
    const target = { groupName: 'New Group' };
    const staleResolution = resolveGroupTarget(
      [{ community_id: 'grp_old', community_name: 'Old Group' }],
      target
    );
    expect(staleResolution.status).toBe('unmatched');

    const refreshedResolution = resolveGroupTarget(
      [{ community_id: 'grp_new', community_name: 'New Group' }],
      target
    );
    expect(refreshedResolution).toMatchObject({
      status: 'resolved',
      group: { community_id: 'grp_new' },
    });
  });
});
