import { beforeEach, describe, expect, it, vi } from 'vitest';

const fakes = vi.hoisted(() => ({
  auth: {
    currentUser: null as null | {
      uid: string;
      emailVerified: boolean;
      getIdToken: (forceRefresh?: boolean) => Promise<string>;
    },
  },
  db: {},
  collection: vi.fn(),
  doc: vi.fn(),
  getDoc: vi.fn(),
  getDocFromServer: vi.fn(),
  handleFirestoreError: vi.fn(),
  onSnapshot: vi.fn(),
  query: vi.fn(),
  serverTimestamp: vi.fn(),
  setDoc: vi.fn(),
  updateDoc: vi.fn(),
  where: vi.fn(),
  orderBy: vi.fn(),
  limit: vi.fn(),
  writeBatch: vi.fn(),
}));

vi.mock('firebase/firestore', () => ({
  arrayRemove: vi.fn((value: string) => ({ arrayRemove: value })),
  arrayUnion: vi.fn((value: string) => ({ arrayUnion: value })),
  collection: fakes.collection,
  doc: fakes.doc,
  getDoc: fakes.getDoc,
  getDocFromServer: fakes.getDocFromServer,
  limit: fakes.limit,
  onSnapshot: fakes.onSnapshot,
  orderBy: fakes.orderBy,
  query: fakes.query,
  serverTimestamp: fakes.serverTimestamp,
  setDoc: fakes.setDoc,
  updateDoc: fakes.updateDoc,
  where: fakes.where,
  writeBatch: fakes.writeBatch,
}));

vi.mock('../firebase/config', () => ({ auth: fakes.auth, db: fakes.db }));

vi.mock('../firebase/errors', () => ({
  handleFirestoreError: fakes.handleFirestoreError,
  OperationType: {
    CREATE: 'create',
    UPDATE: 'update',
    DELETE: 'delete',
    LIST: 'list',
    GET: 'get',
  },
}));

import {
  createGroupAlert,
  createPrivateCommunity,
  removeCommunityMember,
  renameCommunity,
} from './communityService';

function snapshot(data: Record<string, unknown> | null) {
  return {
    exists: () => data !== null,
    data: () => data || {},
  };
}

describe('authenticated client group operations', () => {
  beforeEach(() => {
    fakes.auth.currentUser = {
      uid: 'synthetic_owner',
      emailVerified: true,
      getIdToken: vi.fn().mockResolvedValue('fresh-token'),
    };
    fakes.collection.mockReset().mockImplementation((_database: unknown, ...segments: string[]) => ({
      path: segments.join('/'),
    }));
    fakes.doc.mockReset().mockImplementation((...args: unknown[]) => {
      if (args.length === 1) {
        const collectionRef = args[0] as { path: string };
        return { path: `${collectionRef.path}/alert_1`, id: 'alert_1' };
      }
      const segments = args.slice(1).map(String);
      return { path: segments.join('/'), id: segments[segments.length - 1] };
    });
    fakes.getDoc.mockReset();
    fakes.getDocFromServer.mockReset().mockImplementation(async (reference: { path: string }) => {
      if (reference.path === 'communities/group_1') {
        return snapshot({
          community_id: 'group_1',
          community_name: 'Family',
          created_by: 'synthetic_owner',
          invite_code: 'VSAB2345',
          member_ids: ['synthetic_owner', 'member_1'],
        });
      }
      if (reference.path === 'communities/group_1/members/synthetic_owner') {
        return snapshot({
          community_id: 'group_1',
          user_id: 'synthetic_owner',
          member_name: 'Asha',
          member_city: 'Delhi',
          role: 'admin',
          membership_status: 'active',
          location_sharing_enabled: false,
        });
      }
      return snapshot(null);
    });
    fakes.handleFirestoreError.mockReset().mockImplementation((error: unknown) => {
      throw error;
    });
    fakes.serverTimestamp.mockReset().mockReturnValue('server-time');
    fakes.setDoc.mockReset().mockResolvedValue(undefined);
    fakes.updateDoc.mockReset().mockResolvedValue(undefined);
    fakes.writeBatch.mockReset();
  });

  it('creates a group and paired administrator memberships in the persistent Firestore source', async () => {
    const writes: Array<{ path: string; data: Record<string, unknown> }> = [];
    const batch = {
      set: vi.fn((reference: { path: string }, data: Record<string, unknown>) => {
        writes.push({ path: reference.path, data });
      }),
      commit: vi.fn(async () => undefined),
    };
    fakes.writeBatch.mockReturnValue(batch);

    const created = await createPrivateCommunity({
      communityName: '  Family  ',
      userId: 'synthetic_owner',
      userName: 'Asha',
      userCity: 'Delhi',
    });

    expect(created).toMatchObject({
      communityName: 'Family',
      inviteCode: expect.stringMatching(/^VS[A-Z0-9]{6}$/),
    });
    expect(batch.commit).toHaveBeenCalledOnce();
    expect(writes).toHaveLength(4);
    expect(writes[0].data).toMatchObject({
      community_id: created.communityId,
      community_name: 'Family',
      created_by: 'synthetic_owner',
      member_ids: ['synthetic_owner'],
    });
    expect(writes[2].data).toMatchObject({
      user_id: 'synthetic_owner',
      role: 'admin',
      membership_status: 'active',
    });
    expect(writes[3].data).toMatchObject({
      community_id: created.communityId,
      membership_status: 'active',
    });
  });

  it('posts a validated shared alert using group and member details read from Firestore', async () => {
    await expect(
      createGroupAlert({
        communityId: 'group_1',
        message: '  Air quality may worsen this afternoon.  ',
        notificationType: 'forecast',
        severity: 'high',
      })
    ).resolves.toEqual({ notificationId: 'alert_1', groupName: 'Family' });

    expect(fakes.setDoc).toHaveBeenCalledOnce();
    expect(fakes.setDoc).toHaveBeenCalledWith(
      { path: 'communities/group_1/groupNotifications/alert_1', id: 'alert_1' },
      {
        notification_id: 'alert_1',
        group_id: 'group_1',
        group_name: 'Family',
        sender_id: 'synthetic_owner',
        sender_name: 'Asha',
        message: 'Air quality may worsen this afternoon.',
        notification_type: 'forecast',
        severity: 'high',
        timestamp: 'server-time',
      }
    );
    expect(fakes.auth.currentUser?.getIdToken).toHaveBeenCalledWith(true);
  });

  it('posts multiline group alerts with newlines and matches exact blueprint schema', async () => {
    const multilineMessage = 'Air quality alert:\n- PM2.5 elevated this evening\n- Keep windows closed';
    await expect(
      createGroupAlert({
        communityId: 'group_1',
        message: multilineMessage,
        notificationType: 'group_alert',
        severity: 'severe',
      })
    ).resolves.toEqual({ notificationId: 'alert_1', groupName: 'Family' });

    expect(fakes.setDoc).toHaveBeenCalledWith(
      { path: 'communities/group_1/groupNotifications/alert_1', id: 'alert_1' },
      expect.objectContaining({
        notification_id: 'alert_1',
        group_id: 'group_1',
        group_name: 'Family',
        sender_id: 'synthetic_owner',
        sender_name: 'Asha',
        message: multilineMessage,
        notification_type: 'group_alert',
        severity: 'severe',
        timestamp: 'server-time',
      })
    );
  });

  it('routes Firestore permission errors through handleFirestoreError on alert write', async () => {
    fakes.setDoc.mockRejectedValueOnce(new Error('Missing or insufficient permissions.'));

    await expect(
      createGroupAlert({
        communityId: 'group_1',
        message: 'Air quality may worsen.',
        notificationType: 'forecast',
        severity: 'high',
      })
    ).rejects.toThrow('Missing or insufficient permissions.');

    expect(fakes.handleFirestoreError).toHaveBeenCalledWith(
      expect.any(Error),
      'create',
      'communities/group_1/groupNotifications'
    );
  });

  it('rejects invalid alert drafts and inactive memberships before writing', async () => {
    await expect(
      createGroupAlert({
        communityId: 'group_1',
        message: '  ',
        notificationType: 'forecast',
        severity: 'high',
      })
    ).rejects.toThrow('Group alert message must be between 3 and 500 characters.');
    expect(fakes.getDocFromServer).not.toHaveBeenCalled();

    fakes.getDocFromServer.mockImplementation(async (reference: { path: string }) => {
      if (reference.path === 'communities/group_1') {
        return snapshot({
          community_id: 'group_1',
          community_name: 'Family',
          member_ids: ['synthetic_owner'],
        });
      }
      return snapshot({
        user_id: 'synthetic_owner',
        member_name: 'Asha',
        membership_status: 'left',
      });
    });
    await expect(
      createGroupAlert({
        communityId: 'group_1',
        message: 'A valid alert message.',
        notificationType: 'forecast',
        severity: 'high',
      })
    ).rejects.toThrow('You must be an active member of this group to post alerts.');
    expect(fakes.setDoc).not.toHaveBeenCalled();
  });

  it('prevents accidental concurrent alert submissions for the same user and group', async () => {
    let finishWrite: (() => void) | undefined;
    fakes.setDoc.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishWrite = resolve;
        })
    );
    const params = {
      communityId: 'group_1',
      message: 'A valid alert message.',
      notificationType: 'forecast' as const,
      severity: 'high' as const,
    };

    const firstWrite = createGroupAlert(params);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await expect(createGroupAlert(params)).rejects.toThrow(
      'A group alert is already being posted. Please wait.'
    );
    expect(fakes.setDoc).toHaveBeenCalledOnce();
    finishWrite?.();
    await expect(firstWrite).resolves.toMatchObject({ groupName: 'Family' });
  });

  it('renames groups through the client and removes members with paired Firestore writes', async () => {
    await expect(renameCommunity('group_1', '  New Family  ')).resolves.toBe('New Family');
    expect(fakes.updateDoc).toHaveBeenCalledWith(
      { path: 'communities/group_1', id: 'group_1' },
      { community_name: 'New Family' }
    );

    const batch = {
      update: vi.fn(),
      delete: vi.fn(),
      commit: vi.fn(async () => undefined),
    };
    fakes.writeBatch.mockReturnValue(batch);
    await removeCommunityMember('group_1', 'member_1');
    expect(batch.update).toHaveBeenCalledWith(
      { path: 'communities/group_1', id: 'group_1' },
      { member_ids: { arrayRemove: 'member_1' } }
    );
    expect(batch.delete).toHaveBeenCalledWith({
      path: 'communities/group_1/members/member_1',
      id: 'member_1',
    });
    expect(batch.delete).toHaveBeenCalledWith({
      path: 'users/member_1/memberships/group_1',
      id: 'group_1',
    });
    expect(batch.commit).toHaveBeenCalledOnce();
  });
});
