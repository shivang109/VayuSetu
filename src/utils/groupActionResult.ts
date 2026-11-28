export interface CreatedGroupResult {
  community_id: string;
  community_name: string;
  invite_code: string;
}

export type GroupCreationOutcome =
  | { status: 'success'; message: string }
  | { status: 'error'; message: string };

export async function runGroupCreationAction(
  groupName: string,
  createGroup: (name: string) => Promise<CreatedGroupResult>
): Promise<GroupCreationOutcome> {
  try {
    const group = await createGroup(groupName);
    if (
      !group.community_id?.trim() ||
      !group.community_name?.trim() ||
      !group.invite_code?.trim()
    ) {
      return { status: 'error', message: 'Group service returned incomplete group details.' };
    }
    return {
      status: 'success',
      message: `Group "${group.community_name}" created! Invite code: ${group.invite_code}`,
    };
  } catch (error) {
    return {
      status: 'error',
      message: error instanceof Error ? error.message : 'Failed to create group.',
    };
  }
}
