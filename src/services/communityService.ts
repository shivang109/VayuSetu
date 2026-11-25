import {
  arrayRemove,
  arrayUnion,
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../firebase/config';
import { handleFirestoreError, OperationType } from '../firebase/errors';
import {
  Community,
  CommunityMember,
  CommunityPollutionReport,
  UserMembership,
} from '../types/domain';
import { BLUEPRINT_LIMITS } from '../utils/aqiCalculator';
import { orderCommunityReports } from '../utils/communityReportAlerts';

function generateInviteCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = 'VS';
  for (let i = 0; i < 6; i++) {
    out += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return out;
}

function generateId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function subscribeToUserCommunities(
  userId: string,
  onUpdate: (communities: Community[]) => void
): () => void {
  const q = query(
    collection(db, 'communities'),
    where('member_ids', 'array-contains', userId)
  );
  return onSnapshot(
    q,
    (snap) => {
      onUpdate(snap.docs.map((d) => d.data() as Community));
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'communities');
    }
  );
}

export function subscribeToUserMemberships(
  userId: string,
  onUpdate: (memberships: UserMembership[]) => void
): () => void {
  return onSnapshot(
    collection(db, 'users', userId, 'memberships'),
    (snap) => {
      onUpdate(snap.docs.map((d) => d.data() as UserMembership));
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, `users/${userId}/memberships`);
    }
  );
}

export function subscribeToCommunityReports(
  userId: string,
  onUpdate: (reports: CommunityPollutionReport[]) => void
): () => void {
  const q = query(
    collection(db, 'communityReports'),
    where('visible_to_uids', 'array-contains', userId)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = orderCommunityReports(
        snap.docs.map(
          (d) => ({ ...d.data(), report_id: d.id }) as CommunityPollutionReport
        )
      );
      onUpdate(items);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'communityReports');
    }
  );
}

export async function createPrivateCommunity(params: {
  communityName: string;
  userId: string;
  userName: string;
  userCity: string;
}): Promise<{ communityId: string; inviteCode: string }> {
  const cleanName = params.communityName.trim().slice(0, BLUEPRINT_LIMITS.COMMUNITY_NAME_MAX);
  if (cleanName.length < BLUEPRINT_LIMITS.COMMUNITY_NAME_MIN) {
    throw new Error('Group name must be at least 2 characters.');
  }

  const communityId = generateId('grp');
  const inviteCode = generateInviteCode();
  const safeUserName = params.userName.trim().slice(0, BLUEPRINT_LIMITS.NAME_MAX) || 'Resident';
  const safeCity = params.userCity.trim().slice(0, BLUEPRINT_LIMITS.CITY_MAX) || 'New Delhi';

  try {
    const batch = writeBatch(db);
    const now = serverTimestamp();

    batch.set(doc(db, 'communities', communityId), {
      community_id: communityId,
      community_name: cleanName,
      created_by: params.userId,
      invite_code: inviteCode,
      member_ids: [params.userId],
      created_at: now,
    });

    batch.set(doc(db, 'inviteCodes', inviteCode), {
      invite_code: inviteCode,
      community_id: communityId,
      community_name: cleanName,
      created_by: params.userId,
      created_at: now,
    });

    batch.set(doc(db, 'communities', communityId, 'members', params.userId), {
      community_id: communityId,
      user_id: params.userId,
      member_name: safeUserName,
      member_city: safeCity,
      role: 'admin',
      membership_status: 'active',
      location_sharing_enabled: false,
      joined_at: now,
      updated_at: now,
    });

    batch.set(doc(db, 'users', params.userId, 'memberships', communityId), {
      community_id: communityId,
      community_name: cleanName,
      membership_status: 'active',
      location_sharing_enabled: false,
      joined_at: now,
    });

    await batch.commit();
    return { communityId, inviteCode };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `communities/${communityId}`);
  }
}

export async function joinCommunityByInviteCode(params: {
  inviteCode: string;
  userId: string;
  userName: string;
  userCity: string;
}): Promise<{ communityId: string; communityName: string }> {
  const code = params.inviteCode.trim().toUpperCase();
  if (
    code.length < BLUEPRINT_LIMITS.INVITE_CODE_MIN ||
    code.length > BLUEPRINT_LIMITS.INVITE_CODE_MAX ||
    !BLUEPRINT_LIMITS.INVITE_CODE_REGEX.test(code)
  ) {
    throw new Error('Invitation code must be 6–16 uppercase letters and numbers.');
  }

  let inviteSnap;
  try {
    inviteSnap = await getDoc(doc(db, 'inviteCodes', code));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `inviteCodes/${code}`);
  }

  if (!inviteSnap.exists()) {
    throw new Error('No safety group found for that invitation code.');
  }

  const inviteData = inviteSnap.data() as { community_id: string; community_name: string };
  const communityId = inviteData.community_id;

  const existingMemberSnap = await getDoc(
    doc(db, 'communities', communityId, 'members', params.userId)
  ).catch(() => null);

  if (existingMemberSnap?.exists()) {
    throw new Error(`You are already a member of ${inviteData.community_name}.`);
  }

  const safeUserName = params.userName.trim().slice(0, BLUEPRINT_LIMITS.NAME_MAX) || 'Resident';
  const safeCity = params.userCity.trim().slice(0, BLUEPRINT_LIMITS.CITY_MAX) || 'New Delhi';

  try {
    const batch = writeBatch(db);
    const now = serverTimestamp();

    batch.update(doc(db, 'communities', communityId), {
      member_ids: arrayUnion(params.userId),
    });

    batch.set(doc(db, 'communities', communityId, 'members', params.userId), {
      community_id: communityId,
      user_id: params.userId,
      member_name: safeUserName,
      member_city: safeCity,
      role: 'member',
      membership_status: 'active',
      location_sharing_enabled: false,
      joined_at: now,
      updated_at: now,
    });

    batch.set(doc(db, 'users', params.userId, 'memberships', communityId), {
      community_id: communityId,
      community_name: inviteData.community_name,
      membership_status: 'active',
      location_sharing_enabled: false,
      joined_at: now,
    });

    await batch.commit();
    return { communityId, communityName: inviteData.community_name };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `communities/${communityId}`);
  }
}

export async function fetchCommunityMembers(community: Community): Promise<CommunityMember[]> {
  try {
    const snaps = await Promise.all(
      community.member_ids.map((uid) =>
        getDoc(doc(db, 'communities', community.community_id, 'members', uid))
      )
    );
    return snaps
      .filter((s) => s.exists())
      .map((s) => s.data() as CommunityMember);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `communities/${community.community_id}/members`);
  }
}

export async function setGroupLocationSharing(params: {
  communityId: string;
  userId: string;
  enabled: boolean;
}): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'communities', params.communityId, 'members', params.userId), {
      location_sharing_enabled: params.enabled,
      updated_at: serverTimestamp(),
    });
    batch.update(doc(db, 'users', params.userId, 'memberships', params.communityId), {
      location_sharing_enabled: params.enabled,
    });
    if (!params.enabled) {
      batch.delete(
        doc(db, 'communities', params.communityId, 'sharedLocations', params.userId)
      );
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `communities/${params.communityId}/members/${params.userId}`
    );
  }
}

export async function leaveCommunity(communityId: string, userId: string): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'communities', communityId), {
      member_ids: arrayRemove(userId),
    });
    batch.delete(doc(db, 'communities', communityId, 'sharedLocations', userId));
    batch.delete(doc(db, 'communities', communityId, 'members', userId));
    batch.delete(doc(db, 'users', userId, 'memberships', communityId));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `communities/${communityId}`);
  }
}

export async function submitCommunityPollutionReport(params: {
  community: Community;
  authorId: string;
  authorName: string;
  locationName: string;
  latitude: number;
  longitude: number;
  severity: 'moderate' | 'high' | 'severe';
  description: string;
}): Promise<void> {
  const reportId = generateId('rep');
  const cleanLoc = params.locationName.trim().slice(0, BLUEPRINT_LIMITS.LOCATION_NAME_MAX);
  const cleanDesc = params.description.trim().slice(0, BLUEPRINT_LIMITS.REPORT_DESC_MAX);
  if (cleanDesc.length < BLUEPRINT_LIMITS.REPORT_DESC_MIN || !cleanLoc) {
    throw new Error('Location name and description (min 3 characters) are required.');
  }

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'communityReports', reportId), {
      report_id: reportId,
      community_id: params.community.community_id,
      author_id: params.authorId,
      author_name: params.authorName.trim().slice(0, BLUEPRINT_LIMITS.NAME_MAX),
      location_name: cleanLoc,
      latitude: params.latitude,
      longitude: params.longitude,
      severity: params.severity,
      description: cleanDesc,
      visible_to_uids: params.community.member_ids.slice(0, BLUEPRINT_LIMITS.MAX_GROUP_MEMBERS),
      timestamp: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `communityReports/${reportId}`);
  }
}
