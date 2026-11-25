import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  Timestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../firebase/config';
import { handleFirestoreError, OperationType } from '../firebase/errors';
import { Community, UserLocation } from '../types/domain';
import { BLUEPRINT_LIMITS } from '../utils/aqiCalculator';

export function requestBrowserCoordinates(): Promise<{ latitude: number; longitude: number }> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      reject(new Error('Geolocation is not supported by this browser.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          latitude: Number(pos.coords.latitude.toFixed(6)),
          longitude: Number(pos.coords.longitude.toFixed(6)),
        });
      },
      (err) => {
        reject(new Error(err.message || 'Location permission was declined.'));
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
    );
  });
}

export function computeAuthorizedViewerIds(
  communities: Community[],
  consentedCommunityIds: Set<string>,
  currentUserId: string
): string[] {
  const viewerSet = new Set<string>();
  for (const c of communities) {
    if (consentedCommunityIds.has(c.community_id)) {
      for (const uid of c.member_ids) {
        if (uid !== currentUserId) {
          viewerSet.add(uid);
        }
      }
    }
  }
  return Array.from(viewerSet).slice(0, 50);
}

export async function publishLocationConsent(params: {
  userId: string;
  displayName: string;
  latitude: number;
  longitude: number;
  sharingActive: boolean;
  authorizedViewerIds: string[];
  communities: Community[];
  consentedCommunityIds: Set<string>;
}): Promise<void> {
  const {
    userId,
    displayName,
    latitude,
    longitude,
    sharingActive,
    authorizedViewerIds,
    communities,
    consentedCommunityIds,
  } = params;
  const safeName = displayName.trim().slice(0, BLUEPRINT_LIMITS.NAME_MAX) || 'Resident';
  const sharingStatus = sharingActive && authorizedViewerIds.length > 0 ? 'active' : 'off';
  const finalViewers = sharingStatus === 'active' ? authorizedViewerIds.slice(0, 50) : [];

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'locations', userId), {
      user_id: userId,
      display_name: safeName,
      latitude,
      longitude,
      sharing_status: sharingStatus,
      authorized_viewer_ids: finalViewers,
      timestamp: serverTimestamp(),
    });

    for (const community of communities) {
      const locationRef = doc(db, 'communities', community.community_id, 'sharedLocations', userId);
      const authorizedMembers = community.member_ids.filter((uid) => uid !== userId);
      if (
        sharingStatus === 'active' &&
        consentedCommunityIds.has(community.community_id) &&
        authorizedMembers.length > 0
      ) {
        batch.set(locationRef, {
          community_id: community.community_id,
          user_id: userId,
          display_name: safeName,
          latitude,
          longitude,
          sharing_status: 'active',
          authorized_viewer_ids: authorizedMembers,
          timestamp: serverTimestamp(),
        });
      } else {
        batch.delete(locationRef);
      }
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `locations/${userId}`);
  }
}

export async function syncExistingCommunityLocationShares(params: {
  userId: string;
  location: UserLocation;
  communities: Community[];
  consentedCommunityIds: Set<string>;
}): Promise<void> {
  const { userId, location, communities, consentedCommunityIds } = params;
  const sharingActive = location.sharing_status === 'active';
  if (sharingActive && !(location.timestamp instanceof Timestamp)) {
    handleFirestoreError(
      new Error('The saved location timestamp is invalid; community sharing was not synchronized.'),
      OperationType.WRITE,
      `locations/${userId}`
    );
  }

  try {
    const batch = writeBatch(db);
    for (const community of communities) {
      const locationRef = doc(db, 'communities', community.community_id, 'sharedLocations', userId);
      const authorizedMembers = community.member_ids.filter((uid) => uid !== userId);
      if (
        sharingActive &&
        consentedCommunityIds.has(community.community_id) &&
        authorizedMembers.length > 0
      ) {
        batch.set(locationRef, {
          community_id: community.community_id,
          user_id: userId,
          display_name: location.display_name,
          latitude: location.latitude,
          longitude: location.longitude,
          sharing_status: 'active',
          authorized_viewer_ids: authorizedMembers,
          timestamp: location.timestamp,
        });
      } else {
        batch.delete(locationRef);
      }
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `communities/sharedLocations/${userId}`);
  }
}

export async function disableAllLocationSharing(
  userId: string,
  displayName: string,
  communities: Community[]
): Promise<void> {
  try {
    const snap = await getDoc(doc(db, 'locations', userId));
    const existing = snap.exists() ? (snap.data() as UserLocation) : null;
    const batch = writeBatch(db);
    batch.set(doc(db, 'locations', userId), {
      user_id: userId,
      display_name: (displayName || existing?.display_name || 'Resident').slice(0, BLUEPRINT_LIMITS.NAME_MAX),
      latitude: existing?.latitude ?? 28.6139,
      longitude: existing?.longitude ?? 77.209,
      sharing_status: 'off',
      authorized_viewer_ids: [],
      timestamp: serverTimestamp(),
    });
    for (const community of communities) {
      batch.delete(doc(db, 'communities', community.community_id, 'sharedLocations', userId));
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `locations/${userId}`);
  }
}

export function subscribeToOwnLocation(
  userId: string,
  onUpdate: (loc: UserLocation | null) => void
): () => void {
  const ref = doc(db, 'locations', userId);
  return onSnapshot(
    ref,
    (snap) => {
      onUpdate(snap.exists() ? (snap.data() as UserLocation) : null);
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, `locations/${userId}`);
    }
  );
}

export function subscribeToAuthorizedMemberLocations(
  currentUserId: string,
  communities: Community[],
  onUpdate: (locations: UserLocation[]) => void
): () => void {
  const locationsByCommunity = new Map<string, UserLocation[]>();
  const unsubscribers = communities.map((community) => {
    const communityId = community.community_id;
    const q = query(
      collection(db, 'communities', communityId, 'sharedLocations'),
      where('sharing_status', '==', 'active')
    );
    return onSnapshot(
      q,
      (snap) => {
        locationsByCommunity.set(
          communityId,
          snap.docs
            .map((d) => d.data() as UserLocation)
            .filter((location) => location.user_id !== currentUserId)
        );
        const deduplicated = new Map<string, UserLocation>();
        for (const locations of locationsByCommunity.values()) {
          for (const location of locations) deduplicated.set(location.user_id, location);
        }
        onUpdate(Array.from(deduplicated.values()));
      },
      (error) => {
        handleFirestoreError(
          error,
          OperationType.LIST,
          `communities/${communityId}/sharedLocations`
        );
      }
    );
  });

  if (communities.length === 0) onUpdate([]);
  return () => unsubscribers.forEach((unsubscribe) => unsubscribe());
}
