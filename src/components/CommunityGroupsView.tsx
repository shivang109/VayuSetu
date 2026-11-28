import React, { useEffect, useRef, useState } from 'react';
import {
  Bell,
  Check,
  Copy,
  Edit2,
  LogOut,
  MapPin,
  Plus,
  Send,
  Shield,
  Trash2,
  UserMinus,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  Community,
  CommunityMember,
  CommunityPollutionReport,
  GroupAlert,
  GroupAlertCategory,
  GroupAlertSeverity,
  UserMembership,
} from '../types/domain';
import {
  createGroupAlert,
  createPrivateCommunity,
  fetchCommunityMembers,
  joinCommunityByInviteCode,
  leaveCommunity,
  removeCommunityMember,
  renameCommunity,
  subscribeToGroupAlerts,
  setGroupLocationSharing,
  submitCommunityPollutionReport,
} from '../services/communityService';
import { BLUEPRINT_LIMITS, formatReadingTimestamp } from '../utils/aqiCalculator';

interface CommunityGroupsViewProps {
  userId: string;
  userName: string;
  userCity: string;
  userCoords: { lat: number; lng: number };
  communities: Community[];
  memberships: UserMembership[];
  communityReports: CommunityPollutionReport[];
  onSharingChanged: (nextMemberships: UserMembership[]) => Promise<void>;
}

export const CommunityGroupsView: React.FC<CommunityGroupsViewProps> = ({
  userId,
  userName,
  userCity,
  userCoords,
  communities,
  memberships,
  communityReports,
  onSharingChanged,
}) => {
  const [selectedCommunityId, setSelectedCommunityId] = useState<string | null>(null);
  const [membersByGroup, setMembersByGroup] = useState<Record<string, CommunityMember[]>>({});
  const [newGroupName, setNewGroupName] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const alertWriteInFlightRef = useRef(false);

  // Community pollution report form
  const [reportLocation, setReportLocation] = useState(userCity);
  const [reportSeverity, setReportSeverity] = useState<'moderate' | 'high' | 'severe'>('high');
  const [reportDesc, setReportDesc] = useState('');

  // Group rename state
  const [isRenaming, setIsRenaming] = useState(false);
  const [renamedName, setRenamedName] = useState('');

  // Group notifications state
  const [groupNotifications, setGroupNotifications] = useState<GroupAlert[]>([]);
  const [groupNotificationsLoading, setGroupNotificationsLoading] = useState(false);
  const [groupNotificationsError, setGroupNotificationsError] = useState<string | null>(null);
  const [broadcastMessage, setBroadcastMessage] = useState('');
  const [broadcastType, setBroadcastType] = useState<GroupAlertCategory>('aqi');
  const [broadcastSeverity, setBroadcastSeverity] = useState<GroupAlertSeverity>('high');
  const [showBroadcastConfirm, setShowBroadcastConfirm] = useState(false);

  useEffect(() => {
    if (communities.length > 0 && !communities.some((c) => c.community_id === selectedCommunityId)) {
      setSelectedCommunityId(communities[0].community_id);
    } else if (communities.length === 0) {
      setSelectedCommunityId(null);
    }
  }, [communities, selectedCommunityId]);

  const activeCommunity = communities.find((c) => c.community_id === selectedCommunityId) || null;

  useEffect(() => {
    if (!activeCommunity) {
      setGroupNotifications([]);
      setGroupNotificationsLoading(false);
      return;
    }
    let cancelled = false;
    setGroupNotificationsLoading(true);
    setGroupNotificationsError(null);
    setError(null);
    setGroupNotifications([]);
    void fetchCommunityMembers(activeCommunity).then((list) => {
      if (!cancelled) {
        setMembersByGroup((prev) => ({
          ...prev,
          [activeCommunity.community_id]: list,
        }));
      }
    }).catch((err: unknown) => {
      if (!cancelled) {
        setError(err instanceof Error ? err.message : 'Unable to retrieve group members.');
      }
    });
    const unsubscribeAlerts = subscribeToGroupAlerts(
      activeCommunity.community_id,
      (records) => {
        if (!cancelled) {
          setGroupNotifications(records);
          setGroupNotificationsLoading(false);
          setGroupNotificationsError(null);
        }
      },
      (err) => {
        if (!cancelled) {
          setGroupNotificationsLoading(false);
          setGroupNotificationsError(
            err instanceof Error
              ? err.message
              : 'Unable to retrieve shared group alerts. Check your group membership and connection.'
          );
        }
      }
    );
    setIsRenaming(false);
    setRenamedName(activeCommunity.community_name);
    return () => {
      cancelled = true;
      unsubscribeAlerts();
    };
  }, [activeCommunity]);

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    setBusy(true);
    try {
      const res = await createPrivateCommunity({
        communityName: newGroupName,
        userId,
        userName,
        userCity,
      });
      setNewGroupName('');
      setSelectedCommunityId(res.communityId);
      setSuccessMsg(`Created group. Share invitation code ${res.inviteCode} with trusted family members.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create group.');
    } finally {
      setBusy(false);
    }
  };

  const handleJoinGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    setBusy(true);
    try {
      const res = await joinCommunityByInviteCode({
        inviteCode: joinCode,
        userId,
        userName,
        userCity,
      });
      setJoinCode('');
      setSelectedCommunityId(res.communityId);
      setSuccessMsg(`Joined "${res.communityName}". Location sharing starts OFF until you enable it.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to join group.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleSharing = async (communityId: string, nextEnabled: boolean) => {
    setError(null);
    setSuccessMsg(null);
    setBusy(true);
    try {
      await setGroupLocationSharing({ communityId, userId, enabled: nextEnabled });
      const updatedMemberships = memberships.map((m) =>
        m.community_id === communityId ? { ...m, location_sharing_enabled: nextEnabled } : m
      );
      await onSharingChanged(updatedMemberships);

      if (activeCommunity && activeCommunity.community_id === communityId) {
        const refreshed = await fetchCommunityMembers(activeCommunity);
        setMembersByGroup((prev) => ({ ...prev, [communityId]: refreshed }));
      }
      setSuccessMsg(
        nextEnabled
          ? 'Live location sharing enabled for this group.'
          : 'Live location sharing turned OFF for this group.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update sharing permission.');
    } finally {
      setBusy(false);
    }
  };

  const handleLeaveGroup = async (community: Community) => {
    setError(null);
    setSuccessMsg(null);
    setBusy(true);
    try {
      await leaveCommunity(community.community_id, userId);
      const updatedMemberships = memberships.filter(
        (m) => m.community_id !== community.community_id
      );
      await onSharingChanged(updatedMemberships);
      setSuccessMsg(`Left "${community.community_name}" and revoked location access.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to leave group.');
    } finally {
      setBusy(false);
    }
  };

  const handleCopyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(code);
      setTimeout(() => setCopiedCode(null), 2000);
    } catch {
      // Clipboard blocked
    }
  };

  const handleRenameGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCommunity) return;
    const trimmed = renamedName.trim();
    if (trimmed.length < BLUEPRINT_LIMITS.COMMUNITY_NAME_MIN || trimmed.length > BLUEPRINT_LIMITS.COMMUNITY_NAME_MAX) {
      setError(`Group name must be between ${BLUEPRINT_LIMITS.COMMUNITY_NAME_MIN} and ${BLUEPRINT_LIMITS.COMMUNITY_NAME_MAX} characters.`);
      return;
    }
    setError(null);
    setSuccessMsg(null);
    setBusy(true);
    try {
      const renamed = await renameCommunity(activeCommunity.community_id, trimmed);
      setIsRenaming(false);
      setSuccessMsg(`Group renamed to "${renamed}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to rename group.');
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveMember = async (memberId: string, memberName: string) => {
    if (!activeCommunity) return;
    setError(null);
    setSuccessMsg(null);
    setBusy(true);
    try {
      await removeCommunityMember(activeCommunity.community_id, memberId);
      setMembersByGroup((prev) => ({
        ...prev,
        [activeCommunity.community_id]: (prev[activeCommunity.community_id] || []).filter(
          (m) => m.user_id !== memberId
        ),
      }));
      setSuccessMsg(`Removed ${memberName} from the group.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove member.');
    } finally {
      setBusy(false);
    }
  };

  const handleSendBroadcast = async () => {
    if (!activeCommunity || !broadcastMessage.trim() || alertWriteInFlightRef.current) return;
    alertWriteInFlightRef.current = true;
    setError(null);
    setSuccessMsg(null);
    setBusy(true);
    try {
      const result = await createGroupAlert({
        communityId: activeCommunity.community_id,
        message: broadcastMessage.trim(),
        notificationType: broadcastType,
        severity: broadcastSeverity,
      });
      setBroadcastMessage('');
      setShowBroadcastConfirm(false);
      setSuccessMsg(
        `Alert posted to the shared in-app feed for "${result.groupName}". It is not a push notification.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to post group alert.');
    } finally {
      alertWriteInFlightRef.current = false;
      setBusy(false);
    }
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCommunity) return;
    setError(null);
    setSuccessMsg(null);
    setBusy(true);
    try {
      await submitCommunityPollutionReport({
        community: activeCommunity,
        authorId: userId,
        authorName: userName,
        locationName: reportLocation,
        latitude: userCoords.lat,
        longitude: userCoords.lng,
        severity: reportSeverity,
        description: reportDesc,
      });
      setReportDesc('');
      setSuccessMsg('Pollution report shared with this private group.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit report.');
    } finally {
      setBusy(false);
    }
  };

  const activeMembership = memberships.find(
    (m) => m.community_id === activeCommunity?.community_id
  );
  const activeMembers = activeCommunity
    ? membersByGroup[activeCommunity.community_id] || []
    : [];
  const activeGroupReports = communityReports.filter(
    (r) => r.community_id === activeCommunity?.community_id
  );

  return (
    <div className="space-y-6">
      {(error || successMsg) && (
        <div
          className={`p-4 rounded-xl border text-xs leading-relaxed ${
            error
              ? 'bg-[#B63838]/10 border-[#B63838]/30 text-[#B63838]'
              : 'bg-[#66836B]/10 border-[#66836B]/30 text-[#66836B]'
          }`}
        >
          {error || successMsg}
        </div>
      )}

      {/* Create & Join Forms */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <form
          onSubmit={handleCreateGroup}
          className="bg-[#FAF7F0] border border-[#DED7CA] rounded-2xl p-6 space-y-4"
        >
          <div className="flex items-center gap-2">
            <Plus className="w-4 h-4 text-[#642D3D]" />
            <h2 className="text-base font-semibold text-[#302F2C]">Create Private Group</h2>
          </div>
          <p className="text-xs text-[#85877F]">
            Start a private family or neighborhood circle and invite members with a unique code.
          </p>
          <div className="flex gap-2">
            <input
              type="text"
              required
              minLength={BLUEPRINT_LIMITS.COMMUNITY_NAME_MIN}
              maxLength={BLUEPRINT_LIMITS.COMMUNITY_NAME_MAX}
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
              placeholder="e.g., Sharma Family · Bangalore Circle"
              className="flex-1 px-3.5 py-2 rounded-lg bg-[#F1E8D8]/60 border border-[#DED7CA] text-sm text-[#302F2C] focus:outline-none focus:border-[#642D3D]"
            />
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-lg bg-[#642D3D] text-[#FAF7F0] text-xs font-medium hover:bg-[#522432] transition-colors whitespace-nowrap disabled:opacity-50"
            >
              Create
            </button>
          </div>
        </form>

        <form
          onSubmit={handleJoinGroup}
          className="bg-[#FAF7F0] border border-[#DED7CA] rounded-2xl p-6 space-y-4"
        >
          <div className="flex items-center gap-2">
            <UserPlus className="w-4 h-4 text-[#642D3D]" />
            <h2 className="text-base font-semibold text-[#302F2C]">Join via Invitation Code</h2>
          </div>
          <p className="text-xs text-[#85877F]">
            Enter the code shared by a group organizer. Location sharing stays OFF until you opt in.
          </p>
          <div className="flex gap-2">
            <input
              type="text"
              required
              minLength={BLUEPRINT_LIMITS.INVITE_CODE_MIN}
              maxLength={BLUEPRINT_LIMITS.INVITE_CODE_MAX}
              value={joinCode}
              onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
              placeholder="e.g., VS7K9P2M"
              className="flex-1 px-3.5 py-2 rounded-lg bg-[#F1E8D8]/60 border border-[#DED7CA] text-sm font-mono uppercase text-[#302F2C] focus:outline-none focus:border-[#642D3D]"
            />
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-lg bg-[#FAF7F0] border border-[#642D3D] text-[#642D3D] text-xs font-medium hover:bg-[#642D3D] hover:text-[#FAF7F0] transition-colors whitespace-nowrap disabled:opacity-50"
            >
              Join Group
            </button>
          </div>
        </form>
      </div>

      {/* Groups Workspace */}
      {communities.length === 0 ? (
        <div className="bg-[#FAF7F0] border border-[#DED7CA] rounded-2xl p-10 text-center">
          <Users className="w-8 h-8 text-[#85877F] mx-auto mb-3" />
          <h3 className="text-base font-semibold text-[#302F2C] mb-1">
            No family or community groups yet
          </h3>
          <p className="text-sm text-[#85877F] max-w-md mx-auto">
            Create a private group above or join one using an invitation code to coordinate safely
            during winter smog alerts.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Group Selector List */}
          <div className="lg:col-span-4 space-y-2">
            <p className="text-xs font-medium text-[#85877F] px-1">
              Your Groups ({communities.length})
            </p>
            {communities.map((c) => {
              const selected = c.community_id === activeCommunity?.community_id;
              const membership = memberships.find((m) => m.community_id === c.community_id);
              return (
                <button
                  key={c.community_id}
                  type="button"
                  onClick={() => setSelectedCommunityId(c.community_id)}
                  className={`w-full text-left p-4 rounded-xl border transition-colors ${
                    selected
                      ? 'bg-[#FAF7F0] border-[#642D3D]'
                      : 'bg-[#FAF7F0]/70 border-[#DED7CA] hover:border-[#642D3D]/40'
                  }`}
                >
                  <p className="text-sm font-semibold text-[#302F2C] truncate">{c.community_name}</p>
                  <p className="text-xs text-[#85877F] mt-1">
                    {c.member_ids.length} member(s) · Sharing{' '}
                    <span
                      className={
                        membership?.location_sharing_enabled ? 'text-[#66836B] font-medium' : ''
                      }
                    >
                      {membership?.location_sharing_enabled ? 'On' : 'Off'}
                    </span>
                  </p>
                </button>
              );
            })}
          </div>

          {/* Active Group Details */}
          {activeCommunity && (
            <div className="lg:col-span-8 space-y-6">
              <div className="bg-[#FAF7F0] border border-[#DED7CA] rounded-2xl p-6 space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-[#DED7CA]">
                  <div>
                    {isRenaming ? (
                      <form onSubmit={handleRenameGroup} className="flex items-center gap-2">
                        <input
                          type="text"
                          required
                          value={renamedName}
                          onChange={(e) => setRenamedName(e.target.value)}
                          className="px-3 py-1.5 rounded-lg bg-[#F1E8D8] border border-[#DED7CA] text-base font-semibold text-[#302F2C] focus:outline-none focus:border-[#642D3D]"
                        />
                        <button
                          type="submit"
                          disabled={busy}
                          className="px-3 py-1.5 rounded-lg bg-[#642D3D] text-[#FAF7F0] text-xs font-medium hover:bg-[#522432]"
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setIsRenaming(false);
                            setRenamedName(activeCommunity.community_name);
                          }}
                          className="px-2.5 py-1.5 text-xs text-[#85877F] hover:text-[#302F2C]"
                        >
                          Cancel
                        </button>
                      </form>
                    ) : (
                      <div className="flex items-center gap-2">
                        <h3 className="text-xl font-semibold text-[#302F2C]">
                          {activeCommunity.community_name}
                        </h3>
                        {activeCommunity.created_by === userId && (
                          <button
                            type="button"
                            onClick={() => setIsRenaming(true)}
                            className="p-1 text-[#85877F] hover:text-[#642D3D] rounded transition-colors"
                            title="Rename Group"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    )}
                    <div className="flex items-center gap-3 mt-1.5 text-xs text-[#85877F]">
                      <span>Invitation Code:</span>
                      <code className="font-mono font-semibold text-[#642D3D] bg-[#F1E8D8] px-2 py-0.5 rounded">
                        {activeCommunity.invite_code}
                      </code>
                      <button
                        type="button"
                        onClick={() => void handleCopyCode(activeCommunity.invite_code)}
                        className="inline-flex items-center gap-1 text-[#642D3D] hover:underline"
                      >
                        {copiedCode === activeCommunity.invite_code ? (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleLeaveGroup(activeCommunity)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#B63838]/40 text-xs font-medium text-[#B63838] hover:bg-[#B63838]/10 transition-colors self-start sm:self-auto"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Leave Group</span>
                  </button>
                </div>

                {/* Permission-Based Location Sharing Toggle */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-xl bg-[#F1E8D8]/70 border border-[#DED7CA]">
                  <div className="flex items-start gap-3">
                    <Shield className="w-4 h-4 text-[#66836B] shrink-0 mt-0.5" />
                    <div>
                      <p className="text-sm font-medium text-[#302F2C]">
                        Share My Live Location with This Group
                      </p>
                      <p className="text-xs text-[#85877F] mt-0.5">
                        Only active members of {activeCommunity.community_name} can view your
                        coordinates while enabled.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void handleToggleSharing(
                        activeCommunity.community_id,
                        !activeMembership?.location_sharing_enabled
                      )
                    }
                    className={`px-4 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      activeMembership?.location_sharing_enabled
                        ? 'bg-[#66836B] text-[#FAF7F0]'
                        : 'bg-[#FAF7F0] border border-[#DED7CA] text-[#302F2C] hover:border-[#642D3D]'
                    }`}
                  >
                    {activeMembership?.location_sharing_enabled
                      ? 'Sharing Enabled'
                      : 'Enable Sharing'}
                  </button>
                </div>

                {/* Member Directory */}
                <div>
                  <h4 className="text-sm font-semibold text-[#302F2C] mb-3">
                    Group Members ({activeCommunity.member_ids.length})
                  </h4>
                  <div className="divide-y divide-[#DED7CA]">
                    {activeMembers.map((m) => (
                      <div
                        key={m.user_id}
                        className="py-3 flex items-center justify-between gap-3 text-sm"
                      >
                        <div>
                          <p className="font-medium text-[#302F2C]">
                            {m.member_name}{' '}
                            {m.user_id === userId && (
                              <span className="text-xs font-normal text-[#85877F]">(You)</span>
                            )}
                          </p>
                          <p className="text-xs text-[#85877F]">
                            {m.member_city} · {m.role === 'admin' ? 'Organizer' : 'Member'}
                          </p>
                        </div>
                        <div className="flex items-center gap-3">
                          <span
                            className={`text-xs font-medium ${
                              m.location_sharing_enabled ? 'text-[#66836B]' : 'text-[#85877F]'
                            }`}
                          >
                            {m.location_sharing_enabled ? 'Sharing live' : 'Location private'}
                          </span>
                          {activeCommunity.created_by === userId && m.user_id !== userId && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleRemoveMember(m.user_id, m.member_name)}
                              className="p-1 rounded text-[#85877F] hover:text-[#B63838] hover:bg-[#B63838]/10 transition-colors"
                              title={`Remove ${m.member_name} from group`}
                            >
                              <UserMinus className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Group Broadcast / Notifications Panel */}
              <div className="bg-[#FAF7F0] border border-[#DED7CA] rounded-2xl p-6 space-y-5">
                <div className="flex items-center justify-between">
                  <div>
                    <h4 className="text-base font-semibold text-[#302F2C] flex items-center gap-2">
                      <Bell className="w-4 h-4 text-[#642D3D]" />
                      <span>Group Alerts &amp; Notifications</span>
                    </h4>
                    <p className="text-xs text-[#85877F] mt-0.5">
                      Post an alert to the shared in-app feed for active members of {activeCommunity.community_name}. This does not send push notifications.
                    </p>
                  </div>
                </div>

                {/* Broadcast Send Form */}
                <div className="p-4 rounded-xl bg-[#F1E8D8]/70 border border-[#DED7CA] space-y-3">
                  <p className="text-xs font-semibold text-[#302F2C]">Post Shared Group Alert</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div>
                      <label className="text-[#85877F] block mb-1">Alert Category</label>
                      <select
                        value={broadcastType}
                        onChange={(e) => setBroadcastType(e.target.value as GroupAlertCategory)}
                        className="w-full px-3 py-1.5 rounded-lg bg-[#FAF7F0] border border-[#DED7CA] text-xs text-[#302F2C] focus:outline-none focus:border-[#642D3D]"
                      >
                        <option value="aqi">Air Quality Index (AQI)</option>
                        <option value="forecast">Forecast / Trend Warning</option>
                        <option value="pollution">Pollution / Smoke Spike</option>
                        <option value="visibility">Low Visibility / Fog</option>
                        <option value="general">General Safety</option>
                      </select>
                    </div>
                    <div>
                      <label className="text-[#85877F] block mb-1">Severity Level</label>
                      <select
                        value={broadcastSeverity}
                        onChange={(e) => setBroadcastSeverity(e.target.value as GroupAlertSeverity)}
                        className="w-full px-3 py-1.5 rounded-lg bg-[#FAF7F0] border border-[#DED7CA] text-xs text-[#302F2C] focus:outline-none focus:border-[#642D3D]"
                      >
                        <option value="info">Info / Advisory</option>
                        <option value="moderate">Moderate</option>
                        <option value="high">High Warning</option>
                        <option value="severe">Severe Hazard</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="text-[#85877F] block mb-1 text-xs">Alert Message</label>
                    <textarea
                      rows={2}
                      maxLength={500}
                      value={broadcastMessage}
                      onChange={(e) => setBroadcastMessage(e.target.value)}
                      placeholder="e.g., Heavy smog is predicted to spike this evening. Please keep windows closed and limit outdoor exposure."
                      className="w-full px-3 py-2 rounded-lg bg-[#FAF7F0] border border-[#DED7CA] text-xs text-[#302F2C] focus:outline-none focus:border-[#642D3D]"
                    />
                  </div>

                  {showBroadcastConfirm ? (
                    <div className="p-3 bg-[#FAF7F0] rounded-xl border border-[#642D3D]/30 space-y-2">
                      <p className="text-xs text-[#302F2C]">
                        Post this alert to the shared feed for <strong className="text-[#642D3D]">{activeCommunity.community_name}</strong>? Active group members can view it in VayuSetu; it will not be sent to their devices.
                      </p>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleSendBroadcast()}
                          className="px-3 py-1.5 rounded-lg bg-[#642D3D] text-[#FAF7F0] text-xs font-medium hover:bg-[#522432] transition-colors inline-flex items-center gap-1.5 disabled:opacity-50"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>Post Alert to Group Feed</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowBroadcastConfirm(false)}
                          className="px-3 py-1.5 rounded-lg border border-[#DED7CA] text-xs text-[#85877F] hover:text-[#302F2C]"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={!broadcastMessage.trim() || busy}
                      onClick={() => setShowBroadcastConfirm(true)}
                      className="px-3.5 py-1.5 rounded-lg bg-[#642D3D] text-[#FAF7F0] text-xs font-medium hover:bg-[#522432] transition-colors inline-flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>Review &amp; Post Alert</span>
                    </button>
                  )}
                </div>

                {/* Broadcast History */}
                {groupNotificationsLoading && (
                  <p className="text-xs text-[#85877F]">Loading shared group alert history…</p>
                )}
                {groupNotificationsError && (
                  <p role="alert" className="text-xs text-[#B63838]">{groupNotificationsError}</p>
                )}
                {!groupNotificationsLoading && !groupNotificationsError && groupNotifications.length === 0 && (
                  <p className="text-xs text-[#85877F]">No alerts have been posted to this group feed yet.</p>
                )}
                {groupNotifications.length > 0 && (
                  <div className="space-y-2 pt-2">
                    <p className="text-xs font-medium text-[#85877F]">Recent Shared Group Alerts</p>
                    <div className="divide-y divide-[#DED7CA] border border-[#DED7CA] rounded-xl bg-[#FAF7F0] p-3 space-y-2">
                      {groupNotifications.map((n) => (
                        <div key={n.notification_id} className="pt-2 first:pt-0">
                          <div className="flex items-center justify-between text-[11px] text-[#85877F]">
                            <span className="font-semibold text-[#642D3D]">{n.sender_name}</span>
                            <span>
                              {(() => {
                                const date = (n.timestamp as { toDate?: () => Date })?.toDate?.();
                                return date
                                  ? formatReadingTimestamp(date.toISOString())
                                  : 'Timestamp unavailable';
                              })()}
                            </span>
                          </div>
                          <p className="text-xs text-[#302F2C] mt-0.5">{n.message}</p>
                          <div className="flex items-center gap-2 mt-1 text-[10px] text-[#85877F]">
                            <span className="capitalize px-1.5 py-0.5 rounded bg-[#F1E8D8]">{n.notification_type}</span>
                            <span>·</span>
                            <span className="capitalize">{n.severity} severity · Shared group feed</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Community Pollution Reports (Group-Scoped) */}
              <div className="bg-[#FAF7F0] border border-[#DED7CA] rounded-2xl p-6 space-y-5">
                <div>
                  <h4 className="text-base font-semibold text-[#302F2C]">
                    Group Smog &amp; Hazard Reports
                  </h4>
                  <p className="text-xs text-[#85877F] mt-0.5">
                    Alert family members about local biomass burning, dense fog pockets, or
                    construction dust.
                  </p>
                </div>

                <form onSubmit={handleSubmitReport} className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      type="text"
                      required
                      maxLength={BLUEPRINT_LIMITS.LOCATION_NAME_MAX}
                      value={reportLocation}
                      onChange={(e) => setReportLocation(e.target.value)}
                      placeholder="Area / Street name"
                      className="px-3.5 py-2 rounded-lg bg-[#F1E8D8]/60 border border-[#DED7CA] text-sm text-[#302F2C] focus:outline-none focus:border-[#642D3D]"
                    />
                    <select
                      aria-label="Hazard severity"
                      value={reportSeverity}
                      onChange={(e) =>
                        setReportSeverity(e.target.value as 'moderate' | 'high' | 'severe')
                      }
                      className="px-3.5 py-2 rounded-lg bg-[#F1E8D8]/60 border border-[#DED7CA] text-sm text-[#302F2C] focus:outline-none focus:border-[#642D3D]"
                    >
                      <option value="moderate">Moderate Smog / Dust</option>
                      <option value="high">High Smoke / Irritation</option>
                      <option value="severe">Severe Visibility &amp; Smog Hazard</option>
                    </select>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      required
                      minLength={BLUEPRINT_LIMITS.REPORT_DESC_MIN}
                      maxLength={BLUEPRINT_LIMITS.REPORT_DESC_MAX}
                      value={reportDesc}
                      onChange={(e) => setReportDesc(e.target.value)}
                      placeholder="Describe observed pollution condition (e.g., heavy waste burning near Sector 18)"
                      className="flex-1 px-3.5 py-2 rounded-lg bg-[#F1E8D8]/60 border border-[#DED7CA] text-sm text-[#302F2C] focus:outline-none focus:border-[#642D3D]"
                    />
                    <button
                      type="submit"
                      disabled={busy}
                      className="px-4 py-2 rounded-lg bg-[#642D3D] text-[#FAF7F0] text-xs font-medium hover:bg-[#522432] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>Post</span>
                    </button>
                  </div>
                </form>

                {activeGroupReports.length > 0 && (
                  <ul className="divide-y divide-[#DED7CA] pt-2">
                    {activeGroupReports.map((rep) => (
                      <li key={rep.report_id} className="py-3 first:pt-0 last:pb-0">
                        <div className="flex items-center justify-between gap-2 text-xs text-[#85877F] mb-1">
                          <span className="inline-flex items-center gap-1 text-[#302F2C] font-medium">
                            <MapPin className="w-3.5 h-3.5 text-[#642D3D]" />
                            <span>{rep.location_name}</span>
                          </span>
                          <span className="capitalize font-medium text-[#C18B4A]">
                            {rep.severity} · {rep.author_name}
                          </span>
                        </div>
                        <p className="text-sm text-[#302F2C]">{rep.description}</p>
                        {Boolean((rep.timestamp as { toDate?: () => Date })?.toDate) && (
                          <p className="text-[11px] text-[#85877F] mt-1">
                            {formatReadingTimestamp(
                              (rep.timestamp as { toDate: () => Date }).toDate().toISOString()
                            )}
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
