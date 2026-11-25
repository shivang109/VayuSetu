import type { CommunityPollutionReport } from '../types/domain';

export interface CommunityReportAlertSession {
  userId: string;
  startedAtMs: number;
  seenReportIds: Set<string>;
}

export function getCommunityReportTimestampMs(timestamp: unknown): number | null {
  let timestampMs: number;

  if (timestamp instanceof Date) {
    timestampMs = timestamp.getTime();
  } else if (typeof timestamp === 'number') {
    timestampMs = timestamp;
  } else if (typeof timestamp === 'string') {
    timestampMs = Date.parse(timestamp);
  } else if (typeof timestamp === 'object' && timestamp !== null) {
    const toMillis = (timestamp as { toMillis?: unknown }).toMillis;
    if (typeof toMillis !== 'function') return null;
    try {
      timestampMs = toMillis.call(timestamp);
    } catch {
      return null;
    }
  } else {
    return null;
  }

  return Number.isFinite(timestampMs) ? timestampMs : null;
}

export function orderCommunityReports(
  reports: CommunityPollutionReport[]
): CommunityPollutionReport[] {
  return [...reports].sort((a, b) => {
    const aTimestamp = getCommunityReportTimestampMs(a.timestamp);
    const bTimestamp = getCommunityReportTimestampMs(b.timestamp);

    if (aTimestamp === null && bTimestamp !== null) return 1;
    if (aTimestamp !== null && bTimestamp === null) return -1;
    if (aTimestamp !== null && bTimestamp !== null && aTimestamp !== bTimestamp) {
      return bTimestamp - aTimestamp;
    }
    return a.report_id.localeCompare(b.report_id);
  });
}

export function getUnseenCommunityReports(
  reports: CommunityPollutionReport[],
  session: CommunityReportAlertSession
): CommunityPollutionReport[] {
  return orderCommunityReports(reports).filter((report) => {
    const reportId = report.report_id.trim();
    if (!reportId || session.seenReportIds.has(reportId)) return false;

    session.seenReportIds.add(reportId);
    const timestampMs = getCommunityReportTimestampMs(report.timestamp);
    return timestampMs !== null && timestampMs >= session.startedAtMs;
  });
}
