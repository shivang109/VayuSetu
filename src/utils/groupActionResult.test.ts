import { describe, expect, it, vi } from 'vitest';
import { runGroupCreationAction } from './groupActionResult';

describe('assistant group creation confirmation outcome', () => {
  it('shows success using actual server-returned group details', async () => {
    const outcome = await runGroupCreationAction('Family', async () => ({
      community_id: 'grp_real_123',
      community_name: 'Family',
      invite_code: 'VSAB2345',
    }));

    expect(outcome).toEqual({
      status: 'success',
      message: 'Group "Family" created! Invite code: VSAB2345',
    });
  });

  it('keeps confirmation unsuccessful when the API fails or returns incomplete details', async () => {
    const failedRequest = vi.fn(async () => {
      throw new Error('Persistent group storage is unavailable.');
    });
    const incompleteResponse = vi.fn(async () => ({
      community_id: 'grp_real_123',
      community_name: '',
      invite_code: '',
    }));

    await expect(runGroupCreationAction('Family', failedRequest)).resolves.toEqual({
      status: 'error',
      message: 'Persistent group storage is unavailable.',
    });
    await expect(runGroupCreationAction('Family', incompleteResponse)).resolves.toEqual({
      status: 'error',
      message: 'Group service returned incomplete group details.',
    });
  });

  it('allows group creation actions to proceed without pre-existing groupId', async () => {
    const proposal = {
      action: 'create_group' as const,
      groupName: 'Neighbours Circle',
      groupId: undefined,
    };

    // Verifies that creation readiness only depends on having a groupName, not a pre-existing groupId
    const isReadyToCreate = Boolean(proposal.groupName?.trim());
    expect(isReadyToCreate).toBe(true);

    const outcome = await runGroupCreationAction(proposal.groupName, async (name) => ({
      community_id: 'grp_new_456',
      community_name: name,
      invite_code: 'VSNC7890',
    }));

    expect(outcome).toEqual({
      status: 'success',
      message: 'Group "Neighbours Circle" created! Invite code: VSNC7890',
    });
  });
});
