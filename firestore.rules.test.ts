import fs from 'fs';
import path from 'path';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';

const PROJECT_ID = 'demo-vayusetu-rules-test';

let testEnv: RulesTestEnvironment;

function parseFirestoreEmulatorHost(): { host?: string; port?: number } {
  const raw = process.env.FIRESTORE_EMULATOR_HOST;
  if (!raw) return {};
  const [host, portStr] = raw.split(':');
  const port = Number(portStr);
  return host && Number.isFinite(port) ? { host, port } : {};
}

describe('VayuSetu Firestore Security Rules (Executable Adversarial Suite)', () => {
  beforeAll(async () => {
    const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    const emu = parseFirestoreEmulatorHost();
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        rules,
        ...(emu.host && emu.port ? { host: emu.host, port: emu.port } : { host: '127.0.0.1', port: 8080 }),
      },
    });
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const adminDb = ctx.firestore();
      const now = serverTimestamp();

      await setDoc(doc(adminDb, 'users', 'user_a'), {
        user_id: 'user_a',
        name: 'Asha',
        city: 'New Delhi',
        created_at: now,
        updated_at: now,
      });

      await setDoc(doc(adminDb, 'users', 'user_a', 'private', 'profile'), {
        user_id: 'user_a',
        email: 'asha@example.com',
        notification_preferences: {
          high_aqi: true,
          severe_warning: true,
          community_report: true,
          aqi_threshold: 200,
        },
        updated_at: now,
      });

      await setDoc(doc(adminDb, 'locations', 'user_a'), {
        user_id: 'user_a',
        display_name: 'Asha',
        latitude: 28.6139,
        longitude: 77.209,
        sharing_status: 'off',
        authorized_viewer_ids: [],
        timestamp: now,
      });

      await setDoc(doc(adminDb, 'locations', 'user_shared'), {
        user_id: 'user_shared',
        display_name: 'Vikram',
        latitude: 28.5355,
        longitude: 77.391,
        sharing_status: 'active',
        authorized_viewer_ids: ['user_b'],
        timestamp: now,
      });

      await setDoc(doc(adminDb, 'communities', 'fam_1'), {
        community_id: 'fam_1',
        community_name: 'Delhi Family Circle',
        created_by: 'user_a',
        invite_code: 'FAMDEL01',
        member_ids: ['user_a', 'user_b', 'user_shared'],
        created_at: now,
      });

      for (const [userId, memberName, sharingEnabled] of [
        ['user_a', 'Asha', false],
        ['user_b', 'Bharat', false],
        ['user_shared', 'Vikram', true],
      ] as const) {
        await setDoc(doc(adminDb, 'communities', 'fam_1', 'members', userId), {
          community_id: 'fam_1',
          user_id: userId,
          member_name: memberName,
          member_city: 'New Delhi',
          role: userId === 'user_a' ? 'admin' : 'member',
          membership_status: 'active',
          location_sharing_enabled: sharingEnabled,
          joined_at: now,
          updated_at: now,
        });
        await setDoc(doc(adminDb, 'users', userId, 'memberships', 'fam_1'), {
          community_id: 'fam_1',
          community_name: 'Delhi Family Circle',
          membership_status: 'active',
          location_sharing_enabled: sharingEnabled,
          joined_at: now,
        });
      }

      await setDoc(doc(adminDb, 'communities', 'fam_1', 'sharedLocations', 'user_shared'), {
        community_id: 'fam_1',
        user_id: 'user_shared',
        display_name: 'Vikram',
        latitude: 28.5355,
        longitude: 77.391,
        sharing_status: 'active',
        authorized_viewer_ids: ['user_a', 'user_b'],
        timestamp: now,
      });

      await setDoc(doc(adminDb, 'inviteCodes', 'FAMDEL01'), {
        invite_code: 'FAMDEL01',
        community_id: 'fam_1',
        created_by: 'user_a',
        created_at: now,
      });

      await setDoc(doc(adminDb, 'airQuality', 'loc_28_614_77_209'), {
        location_id: 'loc_28_614_77_209',
        location_name: 'New Delhi',
        AQI: 268,
        PM2_5: 132.4,
        PM10: 218.0,
        NO2: 41.2,
        SO2: 14.1,
        CO: 1.4,
        O3: 32.0,
        source: 'Google Maps Air Quality API',
        timestamp: now,
      });

      await setDoc(
        doc(adminDb, 'airQuality', 'loc_28_614_77_209', 'snapshots', 'snap_1'),
        {
          snapshot_id: 'snap_1',
          location_id: 'loc_28_614_77_209',
          location_name: 'New Delhi',
          AQI: 268,
          PM2_5: 132.4,
          source: 'Google Maps Air Quality API',
          timestamp: now,
        }
      );

      await setDoc(doc(adminDb, 'notifications', 'notif_a'), {
        notification_id: 'notif_a',
        user_id: 'user_a',
        notification_type: 'high_aqi',
        title: 'High AQI Alert',
        message: 'AQI crossed 250.',
        read_status: 'unread',
        timestamp: now,
      });

      await setDoc(doc(adminDb, 'communityReports', 'rep_1'), {
        report_id: 'rep_1',
        community_id: 'fam_1',
        author_id: 'user_a',
        author_name: 'Asha',
        location_name: 'New Delhi',
        latitude: 28.6139,
        longitude: 77.209,
        severity: 'high',
        description: 'Smoke observed near a busy road.',
        visible_to_uids: ['user_a', 'user_b', 'user_shared'],
        timestamp: now,
      });
    });
  });

  afterAll(async () => {
    if (testEnv) {
      await testEnv.cleanup();
    }
  });

  it('DD-01: denies unauthenticated location, airQuality, and user reads', async () => {
    const anon = testEnv.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(anon, 'locations', 'user_a')));
    await assertFails(getDoc(doc(anon, 'locations', 'user_shared')));
    await assertFails(getDoc(doc(anon, 'airQuality', 'loc_28_614_77_209')));
    await assertFails(
      getDocs(
        query(
          collection(anon, 'airQuality', 'loc_28_614_77_209', 'snapshots'),
          where('location_id', '==', 'loc_28_614_77_209'),
          where('timestamp', '>=', Timestamp.fromMillis(Date.now() - 24 * 60 * 60 * 1000)),
          orderBy('timestamp', 'asc')
        )
      )
    );
    await assertFails(getDoc(doc(anon, 'users', 'user_a')));
    await assertFails(getDoc(doc(anon, 'users', 'user_a', 'private', 'profile')));
    await assertFails(getDoc(doc(anon, 'notifications', 'notif_a')));
    await assertFails(getDocs(collection(anon, 'notifications')));
    await assertFails(getDoc(doc(anon, 'communityReports', 'rep_1')));
    await assertFails(getDocs(collection(anon, 'communityReports')));
    await assertFails(
      getDoc(doc(anon, 'communities', 'fam_1', 'sharedLocations', 'user_shared'))
    );
  });

  it('DD-02 & DD-03: denies location get and list when sharing is off or user is not authorized', async () => {
    const userC = testEnv.authenticatedContext('user_c', { email_verified: true }).firestore();
    await assertFails(getDoc(doc(userC, 'locations', 'user_a')));
    await assertFails(getDoc(doc(userC, 'locations', 'user_shared')));
    await assertFails(getDocs(collection(userC, 'locations')));
  });

  it('allows active community members to read only community-scoped shared locations', async () => {
    const userB = testEnv.authenticatedContext('user_b', { email_verified: true }).firestore();
    const userA = testEnv.authenticatedContext('user_a', { email_verified: true }).firestore();
    await assertSucceeds(getDoc(doc(userA, 'locations', 'user_a')));
    await assertFails(getDoc(doc(userB, 'locations', 'user_shared')));
    await assertSucceeds(
      getDoc(doc(userB, 'communities', 'fam_1', 'sharedLocations', 'user_shared'))
    );
    await assertSucceeds(
      getDocs(
        query(
          collection(userB, 'communities', 'fam_1', 'sharedLocations'),
          where('sharing_status', '==', 'active')
        )
      )
    );
  });

  it('requires explicit community consent before publishing a shared location', async () => {
    const userA = testEnv.authenticatedContext('user_a', { email_verified: true }).firestore();
    await assertFails(
      setDoc(doc(userA, 'communities', 'fam_1', 'sharedLocations', 'user_a'), {
        community_id: 'fam_1',
        user_id: 'user_a',
        display_name: 'Asha',
        latitude: 28.6139,
        longitude: 77.209,
        sharing_status: 'active',
        authorized_viewer_ids: ['user_b', 'user_shared'],
        timestamp: serverTimestamp(),
      })
    );
  });

  it('does not grant a community location to an arbitrary UID in the viewer list', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'communities', 'fam_1', 'sharedLocations', 'user_shared'), {
        community_id: 'fam_1',
        user_id: 'user_shared',
        display_name: 'Vikram',
        latitude: 28.5355,
        longitude: 77.391,
        sharing_status: 'active',
        authorized_viewer_ids: ['user_a', 'user_b', 'user_c'],
        timestamp: Timestamp.now(),
      });
    });

    const userC = testEnv.authenticatedContext('user_c', { email_verified: true }).firestore();
    await assertFails(
      getDoc(doc(userC, 'communities', 'fam_1', 'sharedLocations', 'user_shared'))
    );
    await assertFails(
      getDocs(
        query(
          collection(userC, 'communities', 'fam_1', 'sharedLocations'),
          where('sharing_status', '==', 'active')
        )
      )
    );
  });

  it('revokes access to a stale community share as soon as the viewer leaves', async () => {
    const userB = testEnv.authenticatedContext('user_b', { email_verified: true }).firestore();
    const sharedLocation = doc(userB, 'communities', 'fam_1', 'sharedLocations', 'user_shared');
    await assertSucceeds(getDoc(sharedLocation));

    const batch = writeBatch(userB);
    batch.update(doc(userB, 'communities', 'fam_1'), {
      member_ids: ['user_a', 'user_shared'],
    });
    batch.delete(doc(userB, 'communities', 'fam_1', 'members', 'user_b'));
    batch.delete(doc(userB, 'users', 'user_b', 'memberships', 'fam_1'));
    await assertSucceeds(batch.commit());

    await assertFails(getDoc(sharedLocation));
    await assertFails(
      getDocs(
        query(
          collection(userB, 'communities', 'fam_1', 'sharedLocations'),
          where('sharing_status', '==', 'active')
        )
      )
    );
    await assertFails(getDoc(doc(userB, 'locations', 'user_shared')));
  });

  it('requires an owner to remove their shared location when revoking community consent', async () => {
    const owner = testEnv.authenticatedContext('user_shared', { email_verified: true }).firestore();
    const viewer = testEnv.authenticatedContext('user_b', { email_verified: true }).firestore();
    const sharedLocation = doc(viewer, 'communities', 'fam_1', 'sharedLocations', 'user_shared');

    await assertFails(
      updateDoc(doc(owner, 'communities', 'fam_1', 'members', 'user_shared'), {
        location_sharing_enabled: false,
        updated_at: serverTimestamp(),
      })
    );

    const batch = writeBatch(owner);
    batch.update(doc(owner, 'communities', 'fam_1', 'members', 'user_shared'), {
      location_sharing_enabled: false,
      updated_at: serverTimestamp(),
    });
    batch.update(doc(owner, 'users', 'user_shared', 'memberships', 'fam_1'), {
      location_sharing_enabled: false,
    });
    batch.delete(doc(owner, 'communities', 'fam_1', 'sharedLocations', 'user_shared'));
    await assertSucceeds(batch.commit());
    await assertFails(getDoc(sharedLocation));
  });

  it('does not let forged membership documents grant community access', async () => {
    const userC = testEnv.authenticatedContext('user_c', { email_verified: true }).firestore();
    const batch = writeBatch(userC);
    batch.set(doc(userC, 'communities', 'fam_1', 'members', 'user_c'), {
      community_id: 'fam_1',
      user_id: 'user_c',
      member_name: 'Chitra',
      member_city: 'New Delhi',
      role: 'member',
      membership_status: 'active',
      location_sharing_enabled: false,
      joined_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    });
    batch.set(doc(userC, 'users', 'user_c', 'memberships', 'fam_1'), {
      community_id: 'fam_1',
      community_name: 'Delhi Family Circle',
      membership_status: 'active',
      location_sharing_enabled: false,
      joined_at: serverTimestamp(),
    });
    await assertFails(batch.commit());

    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'communities', 'fam_1', 'members', 'user_c'), {
        community_id: 'fam_1',
        user_id: 'user_c',
        member_name: 'Chitra',
        member_city: 'New Delhi',
        role: 'member',
        membership_status: 'active',
        location_sharing_enabled: false,
        joined_at: Timestamp.now(),
        updated_at: Timestamp.now(),
      });
    });
    await assertFails(
      getDoc(doc(userC, 'communities', 'fam_1', 'sharedLocations', 'user_shared'))
    );
    await assertFails(getDoc(doc(userC, 'communities', 'fam_1', 'members', 'user_a')));
  });

  it('allows a legitimate atomic join with parent and paired membership records', async () => {
    const userC = testEnv.authenticatedContext('user_c', { email_verified: true }).firestore();
    const batch = writeBatch(userC);
    batch.update(doc(userC, 'communities', 'fam_1'), {
      member_ids: ['user_a', 'user_b', 'user_shared', 'user_c'],
    });
    batch.set(doc(userC, 'communities', 'fam_1', 'members', 'user_c'), {
      community_id: 'fam_1',
      user_id: 'user_c',
      member_name: 'Chitra',
      member_city: 'New Delhi',
      role: 'member',
      membership_status: 'active',
      location_sharing_enabled: false,
      joined_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    });
    batch.set(doc(userC, 'users', 'user_c', 'memberships', 'fam_1'), {
      community_id: 'fam_1',
      community_name: 'Delhi Family Circle',
      membership_status: 'active',
      location_sharing_enabled: false,
      joined_at: serverTimestamp(),
    });
    await assertSucceeds(batch.commit());
    await assertSucceeds(
      getDoc(doc(userC, 'communities', 'fam_1', 'members', 'user_a'))
    );
  });

  it('allows a verified user to create a group with their admin membership and list it', async () => {
    const userC = testEnv.authenticatedContext('user_c', { email_verified: true }).firestore();
    const batch = writeBatch(userC);
    batch.set(doc(userC, 'communities', 'grp_new'), {
      community_id: 'grp_new',
      community_name: 'New Safety Circle',
      created_by: 'user_c',
      invite_code: 'NEWCIR01',
      member_ids: ['user_c'],
      created_at: serverTimestamp(),
    });
    batch.set(doc(userC, 'inviteCodes', 'NEWCIR01'), {
      invite_code: 'NEWCIR01',
      community_id: 'grp_new',
      community_name: 'New Safety Circle',
      created_by: 'user_c',
      created_at: serverTimestamp(),
    });
    batch.set(doc(userC, 'communities', 'grp_new', 'members', 'user_c'), {
      community_id: 'grp_new',
      user_id: 'user_c',
      member_name: 'Chitra',
      member_city: 'New Delhi',
      role: 'admin',
      membership_status: 'active',
      location_sharing_enabled: false,
      joined_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    });
    batch.set(doc(userC, 'users', 'user_c', 'memberships', 'grp_new'), {
      community_id: 'grp_new',
      community_name: 'New Safety Circle',
      membership_status: 'active',
      location_sharing_enabled: false,
      joined_at: serverTimestamp(),
    });

    await assertSucceeds(batch.commit());
    await assertSucceeds(
      getDocs(
        query(
          collection(userC, 'communities'),
          where('member_ids', 'array-contains', 'user_c')
        )
      )
    );
    const nonMember = testEnv.authenticatedContext('user_b', { email_verified: true }).firestore();
    await assertFails(getDoc(doc(nonMember, 'communities', 'grp_new')));
  });

  it('requires a leaving location owner to remove their share in the same batch', async () => {
    const owner = testEnv.authenticatedContext('user_shared', { email_verified: true }).firestore();
    const viewer = testEnv.authenticatedContext('user_b', { email_verified: true }).firestore();
    const leavingBatch = writeBatch(owner);
    leavingBatch.update(doc(owner, 'communities', 'fam_1'), {
      member_ids: ['user_a', 'user_b'],
    });
    leavingBatch.delete(doc(owner, 'communities', 'fam_1', 'members', 'user_shared'));
    leavingBatch.delete(doc(owner, 'users', 'user_shared', 'memberships', 'fam_1'));
    await assertFails(leavingBatch.commit());

    const completeBatch = writeBatch(owner);
    completeBatch.update(doc(owner, 'communities', 'fam_1'), {
      member_ids: ['user_a', 'user_b'],
    });
    completeBatch.delete(doc(owner, 'communities', 'fam_1', 'sharedLocations', 'user_shared'));
    completeBatch.delete(doc(owner, 'communities', 'fam_1', 'members', 'user_shared'));
    completeBatch.delete(doc(owner, 'users', 'user_shared', 'memberships', 'fam_1'));
    await assertSucceeds(completeBatch.commit());
    await assertFails(
      getDoc(doc(viewer, 'communities', 'fam_1', 'sharedLocations', 'user_shared'))
    );
  });

  it('lets only the group creator remove a member and cleans paired membership data', async () => {
    const member = testEnv.authenticatedContext('user_b', { email_verified: true }).firestore();
    const removedMember = testEnv.authenticatedContext('user_shared', { email_verified: true }).firestore();
    const creator = testEnv.authenticatedContext('user_a', { email_verified: true }).firestore();

    await assertFails(deleteDoc(doc(member, 'users', 'user_b', 'memberships', 'fam_1')));

    const deniedBatch = writeBatch(member);
    deniedBatch.update(doc(member, 'communities', 'fam_1'), {
      member_ids: ['user_a', 'user_b'],
    });
    deniedBatch.delete(doc(member, 'communities', 'fam_1', 'members', 'user_shared'));
    deniedBatch.delete(doc(member, 'users', 'user_shared', 'memberships', 'fam_1'));
    await assertFails(deniedBatch.commit());

    const removeBatch = writeBatch(creator);
    removeBatch.update(doc(creator, 'communities', 'fam_1'), {
      member_ids: ['user_a', 'user_b'],
    });
    removeBatch.delete(doc(creator, 'communities', 'fam_1', 'sharedLocations', 'user_shared'));
    removeBatch.delete(doc(creator, 'communities', 'fam_1', 'members', 'user_shared'));
    removeBatch.delete(doc(creator, 'users', 'user_shared', 'memberships', 'fam_1'));
    await assertSucceeds(removeBatch.commit());
    await assertFails(getDoc(doc(removedMember, 'communities', 'fam_1')));
  });

  it('allows active group members to post and read immutable shared group alerts', async () => {
    const userB = testEnv.authenticatedContext('user_b', { email_verified: true }).firestore();
    const userC = testEnv.authenticatedContext('user_c', { email_verified: true }).firestore();
    const alertRef = doc(userB, 'communities', 'fam_1', 'groupNotifications', 'alert_1');
    const alert = {
      notification_id: 'alert_1',
      group_id: 'fam_1',
      group_name: 'Delhi Family Circle',
      sender_id: 'user_b',
      sender_name: 'Bharat',
      message: 'Air quality may worsen this afternoon.',
      notification_type: 'forecast',
      severity: 'high',
      timestamp: serverTimestamp(),
    };

    await assertSucceeds(setDoc(alertRef, alert));
    await assertSucceeds(getDoc(alertRef));
    await assertSucceeds(
      getDocs(collection(userB, 'communities', 'fam_1', 'groupNotifications'))
    );
    await assertFails(
      getDoc(doc(userC, 'communities', 'fam_1', 'groupNotifications', 'alert_1'))
    );
    await assertFails(
      getDocs(collection(userC, 'communities', 'fam_1', 'groupNotifications'))
    );
    await assertFails(
      updateDoc(alertRef, { message: 'Edited alert message.' })
    );
    await assertFails(deleteDoc(alertRef));
  });

  it('rejects spoofed, malformed, oversized, unverified, or stale group alert writes', async () => {
    const userB = testEnv.authenticatedContext('user_b', { email_verified: true }).firestore();
    const userC = testEnv.authenticatedContext('user_c', { email_verified: true }).firestore();
    const unverified = testEnv.authenticatedContext('user_b', { email_verified: false }).firestore();

    const validAlert = (notificationId: string) => ({
      notification_id: notificationId,
      group_id: 'fam_1',
      group_name: 'Delhi Family Circle',
      sender_id: 'user_b',
      sender_name: 'Bharat',
      message: 'Air quality may worsen this afternoon.',
      notification_type: 'forecast',
      severity: 'high',
      timestamp: serverTimestamp(),
    });

    await assertFails(
      setDoc(
        doc(userB, 'communities', 'fam_1', 'groupNotifications', 'spoofed_sender'),
        { ...validAlert('spoofed_sender'), sender_id: 'user_a' }
      )
    );
    await assertFails(
      setDoc(
        doc(userB, 'communities', 'fam_1', 'groupNotifications', 'spoofed_name'),
        { ...validAlert('spoofed_name'), sender_name: 'Asha' }
      )
    );
    await assertFails(
      setDoc(
        doc(userB, 'communities', 'fam_1', 'groupNotifications', 'wrong_group_name'),
        { ...validAlert('wrong_group_name'), group_name: 'Other Group' }
      )
    );
    await assertFails(
      setDoc(
        doc(userB, 'communities', 'fam_1', 'groupNotifications', 'extra_field'),
        { ...validAlert('extra_field'), recipient_ids: ['user_a', 'user_b'] }
      )
    );
    await assertFails(
      setDoc(
        doc(userB, 'communities', 'fam_1', 'groupNotifications', 'long_message'),
        { ...validAlert('long_message'), message: 'x'.repeat(501) }
      )
    );
    await assertFails(
      setDoc(
        doc(userB, 'communities', 'fam_1', 'groupNotifications', 'bad_category'),
        { ...validAlert('bad_category'), notification_type: 'push' }
      )
    );
    await assertFails(
      setDoc(
        doc(userB, 'communities', 'fam_1', 'groupNotifications', 'bad_severity'),
        { ...validAlert('bad_severity'), severity: 'urgent' }
      )
    );
    await assertFails(
      setDoc(
        doc(userB, 'communities', 'fam_1', 'groupNotifications', 'blank_message'),
        { ...validAlert('blank_message'), message: '   ' }
      )
    );
    await assertFails(
      setDoc(
        doc(userB, 'communities', 'fam_1', 'groupNotifications', 'bad_timestamp'),
        { ...validAlert('bad_timestamp'), timestamp: Timestamp.fromMillis(0) }
      )
    );
    await assertFails(
      setDoc(
        doc(userC, 'communities', 'fam_1', 'groupNotifications', 'non_member'),
        { ...validAlert('non_member'), sender_id: 'user_c', sender_name: 'Chitra' }
      )
    );
    await assertFails(
      setDoc(
        doc(unverified, 'communities', 'fam_1', 'groupNotifications', 'unverified'),
        { ...validAlert('unverified'), timestamp: serverTimestamp() }
      )
    );
  });

  it('denies shared-location access to unverified community accounts', async () => {
    const unverified = testEnv
      .authenticatedContext('user_b', { email_verified: false })
      .firestore();
    await assertFails(
      getDoc(doc(unverified, 'communities', 'fam_1', 'sharedLocations', 'user_shared'))
    );
    await assertFails(
      getDocs(
        query(
          collection(unverified, 'communities', 'fam_1', 'sharedLocations'),
          where('sharing_status', '==', 'active')
        )
      )
    );
  });

  it('restricts community-report reads to the report visibility list', async () => {
    const userB = testEnv.authenticatedContext('user_b', { email_verified: true }).firestore();
    const userC = testEnv.authenticatedContext('user_c', { email_verified: true }).firestore();

    await assertSucceeds(getDoc(doc(userB, 'communityReports', 'rep_1')));
    await assertSucceeds(
      getDocs(
        query(
          collection(userB, 'communityReports'),
          where('visible_to_uids', 'array-contains', 'user_b')
        )
      )
    );

    await assertFails(getDoc(doc(userC, 'communityReports', 'rep_1')));
    await assertFails(getDocs(collection(userC, 'communityReports')));
  });

  it('scopes notification reads, queries, and creation to the authenticated user', async () => {
    const userA = testEnv.authenticatedContext('user_a', { email_verified: true }).firestore();
    const userB = testEnv.authenticatedContext('user_b', { email_verified: true }).firestore();

    await assertSucceeds(getDoc(doc(userA, 'notifications', 'notif_a')));
    await assertFails(getDoc(doc(userB, 'notifications', 'notif_a')));
    await assertFails(getDocs(collection(userB, 'notifications')));
    await assertFails(
      getDocs(
        query(collection(userB, 'notifications'), where('user_id', '==', 'user_a'))
      )
    );

    const ownNotification = {
      notification_id: 'notif_b',
      user_id: 'user_b',
      notification_type: 'high_aqi',
      title: 'Local AQI alert',
      message: 'Air quality has crossed your selected threshold.',
      read_status: 'unread',
      timestamp: serverTimestamp(),
    };
    await assertSucceeds(setDoc(doc(userB, 'notifications', 'notif_b'), ownNotification));
    await assertSucceeds(
      getDocs(
        query(collection(userB, 'notifications'), where('user_id', '==', 'user_b'))
      )
    );

    await assertFails(
      setDoc(doc(userB, 'notifications', 'notif_created_for_a'), {
        ...ownNotification,
        notification_id: 'notif_created_for_a',
        user_id: 'user_a',
        timestamp: serverTimestamp(),
      })
    );
  });

  it('rejects notification field changes beyond the owner read-status operation', async () => {
    const userA = testEnv.authenticatedContext('user_a', { email_verified: true }).firestore();
    await assertFails(
      updateDoc(doc(userA, 'notifications', 'notif_a'), {
        title: 'Tampered notification',
      })
    );
    await assertFails(
      updateDoc(doc(userA, 'notifications', 'notif_a'), {
        user_id: 'user_b',
        timestamp: serverTimestamp(),
      })
    );
    await assertSucceeds(
      updateDoc(doc(userA, 'notifications', 'notif_a'), { read_status: 'read' })
    );
  });

  it('preserves public profile reads while enforcing profile ownership for private data and writes', async () => {
    const userA = testEnv.authenticatedContext('user_a', { email_verified: true }).firestore();
    const userB = testEnv.authenticatedContext('user_b', { email_verified: true }).firestore();
    const publicProfileA = doc(userA, 'users', 'user_a');
    const privateProfileA = doc(userA, 'users', 'user_a', 'private', 'profile');

    await assertSucceeds(getDoc(publicProfileA));
    await assertSucceeds(getDoc(privateProfileA));
    await assertSucceeds(getDoc(doc(userB, 'users', 'user_a')));
    await assertFails(getDoc(doc(userB, 'users', 'user_a', 'private', 'profile')));

    await assertSucceeds(
      updateDoc(publicProfileA, {
        name: 'Asha Updated',
        updated_at: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(userB, 'users', 'user_a'), {
        name: 'Spoofed Name',
        updated_at: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(userB, 'users', 'user_a', 'private', 'profile'), {
        email: 'attacker@example.com',
        updated_at: serverTimestamp(),
      })
    );
  });

  it('allows only verified snapshot queries constrained to their parent location', async () => {
    const userA = testEnv.authenticatedContext('user_a', { email_verified: true }).firestore();
    const unverified = testEnv.authenticatedContext('user_a_unverified', { email_verified: false }).firestore();
    const snapshots = collection(userA, 'airQuality', 'loc_28_614_77_209', 'snapshots');

    await assertSucceeds(getDoc(doc(userA, 'airQuality', 'loc_28_614_77_209')));
    await assertSucceeds(
      getDocs(
        query(
          snapshots,
          where('location_id', '==', 'loc_28_614_77_209'),
          where('timestamp', '>=', Timestamp.fromMillis(Date.now() - 24 * 60 * 60 * 1000)),
          orderBy('timestamp', 'asc')
        )
      )
    );
    await assertFails(getDocs(snapshots));
    await assertFails(
      getDocs(
        query(
          snapshots,
          where('location_id', '==', 'loc_other'),
          where('timestamp', '>=', Timestamp.fromMillis(Date.now() - 24 * 60 * 60 * 1000)),
          orderBy('timestamp', 'asc')
        )
      )
    );
    await assertFails(
      getDocs(
        query(
          collection(unverified, 'airQuality', 'loc_28_614_77_209', 'snapshots'),
          where('location_id', '==', 'loc_28_614_77_209'),
          where('timestamp', '>=', Timestamp.fromMillis(Date.now() - 24 * 60 * 60 * 1000)),
          orderBy('timestamp', 'asc')
        )
      )
    );

    await assertFails(
      setDoc(doc(userA, 'airQuality', 'loc_forged'), {
        location_id: 'loc_forged',
        location_name: 'Forged City',
        AQI: 5,
        source: 'Spoofed',
        timestamp: serverTimestamp(),
      })
    );
    await assertFails(
      setDoc(doc(userA, 'airQuality', 'loc_28_614_77_209', 'snapshots', 'snap_forged'), {
        snapshot_id: 'snap_forged',
        location_id: 'loc_28_614_77_209',
        AQI: 10,
        PM2_5: 1.5,
        source: 'Spoofed Client',
        timestamp: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(userA, 'airQuality', 'loc_28_614_77_209', 'snapshots', 'snap_1'), {
        PM2_5: 1.5,
      })
    );
    await assertFails(deleteDoc(doc(userA, 'airQuality', 'loc_28_614_77_209', 'snapshots', 'snap_1')));
  });

  it('DD-04, DD-05, DD-06: blocks cross-user PII reads, users directory list, and inviteCodes list', async () => {
    const userB = testEnv.authenticatedContext('user_b', { email_verified: true }).firestore();
    await assertFails(getDoc(doc(userB, 'users', 'user_a', 'private', 'profile')));
    await assertFails(getDocs(collection(userB, 'users')));
    await assertFails(getDocs(collection(userB, 'inviteCodes')));
    await assertSucceeds(getDoc(doc(userB, 'inviteCodes', 'FAMDEL01')));
  });

  it('enforces exhaustive per-element validation on member_ids, authorized_viewer_ids, and precautions (blocks index > 0 poisoning)', async () => {
    const userB = testEnv.authenticatedContext('user_b', { email_verified: true }).firestore();

    // 2nd element invalid UID in communities.member_ids
    await assertFails(
      setDoc(doc(userB, 'communities', 'fam_poison'), {
        community_id: 'fam_poison',
        community_name: 'Poison Circle',
        created_by: 'user_b',
        invite_code: 'POISN01',
        member_ids: ['user_b', 'bad/uid!'],
        created_at: serverTimestamp(),
      })
    );

    // >25 items in member_ids
    const tooManyMembers = ['user_b', ...Array.from({ length: 25 }, (_, i) => `u_${i}`)];
    await assertFails(
      setDoc(doc(userB, 'communities', 'fam_oversize'), {
        community_id: 'fam_oversize',
        community_name: 'Oversize Circle',
        created_by: 'user_b',
        invite_code: 'OVER001',
        member_ids: tooManyMembers,
        created_at: serverTimestamp(),
      })
    );

    // 2nd element invalid type/string in locations.authorized_viewer_ids
    await assertFails(
      setDoc(doc(userB, 'locations', 'user_b'), {
        user_id: 'user_b',
        display_name: 'Bharat',
        latitude: 28.61,
        longitude: 77.21,
        sharing_status: 'active',
        authorized_viewer_ids: ['user_a', 'invalid/uid/with/slash'],
        timestamp: serverTimestamp(),
      })
    );

    // Oversized precautions (>5) or poisoned 2nd element in notifications.precautions
    await assertFails(
      setDoc(doc(userB, 'notifications', 'notif_bad_prec'), {
        notification_id: 'notif_bad_prec',
        user_id: 'user_b',
        notification_type: 'high_aqi',
        title: 'Alert',
        message: 'Check air.',
        precautions: ['Valid precaution', ''],
        read_status: 'unread',
        timestamp: serverTimestamp(),
      })
    );
    await assertFails(
      setDoc(doc(userB, 'notifications', 'notif_6_prec'), {
        notification_id: 'notif_6_prec',
        user_id: 'user_b',
        notification_type: 'high_aqi',
        title: 'Alert',
        message: 'Check air.',
        precautions: ['One', 'Two', 'Three', 'Four', 'Five', 'Six'],
        read_status: 'unread',
        timestamp: serverTimestamp(),
      })
    );

    // Non-first element poisoning in communityReports.visible_to_uids
    await assertFails(
      setDoc(doc(userB, 'communityReports', 'rep_poison'), {
        report_id: 'rep_poison',
        community_id: 'fam_1',
        author_id: 'user_b',
        author_name: 'Bharat',
        location_name: 'Noida',
        severity: 'high',
        description: 'Smoke visible near intersection.',
        visible_to_uids: ['user_b', 12345],
        timestamp: serverTimestamp(),
      })
    );
  });

  it('DD-07..DD-12: blocks shadow fields, spoofing, oversized IDs, immutable tampering, unverified writes, and cross-user alerts', async () => {
    const userA = testEnv.authenticatedContext('user_a', { email_verified: true }).firestore();
    const userB = testEnv.authenticatedContext('user_b', { email_verified: true }).firestore();
    const unverified = testEnv
      .authenticatedContext('user_unverified', { email_verified: false })
      .firestore();

    // DD-07: shadow field injection
    await assertFails(
      updateDoc(doc(userA, 'users', 'user_a'), {
        isAdmin: true,
        updated_at: serverTimestamp(),
      })
    );

    // DD-08: identity spoofing
    await assertFails(
      setDoc(doc(userB, 'locations', 'user_a'), {
        user_id: 'user_a',
        display_name: 'Spoof',
        latitude: 28.6,
        longitude: 77.2,
        sharing_status: 'active',
        authorized_viewer_ids: ['user_b'],
        timestamp: serverTimestamp(),
      })
    );

    // DD-09: oversized ID >128 chars
    await assertFails(
      setDoc(doc(userB, 'notifications', 'x'.repeat(200)), {
        notification_id: 'x'.repeat(200),
        user_id: 'user_b',
        notification_type: 'high_aqi',
        title: 'Alert',
        message: 'Body',
        read_status: 'unread',
        timestamp: serverTimestamp(),
      })
    );

    // DD-10: immutable created_at tampering on community
    await assertFails(
      updateDoc(doc(userA, 'communities', 'fam_1'), {
        created_by: 'user_b',
      })
    );

    // DD-11: unverified email user write denied
    await assertFails(
      setDoc(doc(unverified, 'communities', 'fam_unverified'), {
        community_id: 'fam_unverified',
        community_name: 'Unverified Circle',
        created_by: 'user_unverified',
        invite_code: 'UNV0001',
        member_ids: ['user_unverified'],
        created_at: serverTimestamp(),
      })
    );

    // DD-12: cross-user notification tampering denied while owner update succeeds
    await assertFails(updateDoc(doc(userB, 'notifications', 'notif_a'), { read_status: 'read' }));
    await assertSucceeds(updateDoc(doc(userA, 'notifications', 'notif_a'), { read_status: 'read' }));
  });
});
