import { describe, expect, it } from 'vitest';
import type { CommunityPollutionReport } from '../types/domain';
import {
  CommunityReportAlertSession,
  getUnseenCommunityReports,
  orderCommunityReports,
} from './communityReportAlerts';

function report(
  reportId: string,
  timestamp: unknown
): CommunityPollutionReport {
  return {
    report_id: reportId,
    community_id: 'community-1',
    author_id: 'author-1',
    author_name: 'Member',
    location_name: 'Delhi',
    latitude: 28.6,
    longitude: 77.2,
    severity: 'high',
    description: `Report ${reportId}`,
    visible_to_uids: ['viewer-1'],
    timestamp,
  };
}

function session(
  overrides: Partial<CommunityReportAlertSession> = {}
): CommunityReportAlertSession {
  return {
    userId: 'viewer-1',
    startedAtMs: 1_000,
    seenReportIds: new Set<string>(),
    ...overrides,
  };
}

describe('community report alerts', () => {
  it('processes every new report in one subscription update', () => {
    const reports = [report('report-b', 1_200), report('report-a', 1_100)];

    expect(getUnseenCommunityReports(reports, session()).map((item) => item.report_id)).toEqual([
      'report-b',
      'report-a',
    ]);
  });

  it('orders reports by timestamp rather than subscription array order', () => {
    const reports = [report('older', 1_100), report('newer', 1_300), report('middle', 1_200)];

    expect(orderCommunityReports(reports).map((item) => item.report_id)).toEqual([
      'newer',
      'middle',
      'older',
    ]);
  });

  it('orders Firestore timestamp values using toMillis', () => {
    const reports = [
      report('older', { toMillis: () => 1_100 }),
      report('newer', { toMillis: () => 1_300 }),
    ];

    expect(orderCommunityReports(reports).map((item) => item.report_id)).toEqual([
      'newer',
      'older',
    ]);
  });

  it('does not process a report already seen in the session', () => {
    const alertSession = session({ seenReportIds: new Set(['report-a']) });

    expect(getUnseenCommunityReports([report('report-a', 1_200)], alertSession)).toEqual([]);
  });

  it('safely skips and records reports with missing or invalid timestamps', () => {
    const alertSession = session();
    const reports = [report('missing', undefined), report('invalid', 'not-a-timestamp')];

    expect(getUnseenCommunityReports(reports, alertSession)).toEqual([]);
    expect(alertSession.seenReportIds).toEqual(new Set(['invalid', 'missing']));
    expect(orderCommunityReports(reports).map((item) => item.report_id)).toEqual([
      'invalid',
      'missing',
    ]);
  });

  it('does not reprocess the same report IDs on later subscription updates', () => {
    const alertSession = session();
    const sameReport = report('report-a', 1_200);

    expect(getUnseenCommunityReports([sameReport], alertSession)).toEqual([sameReport]);
    expect(getUnseenCommunityReports([sameReport], alertSession)).toEqual([]);
  });

  it('returns no alerts when the subscription contains no reports', () => {
    expect(getUnseenCommunityReports([], session())).toEqual([]);
  });

  it('does not treat reports from before the session as newly arrived', () => {
    const alertSession = session();

    expect(getUnseenCommunityReports([report('old-report', 999)], alertSession)).toEqual([]);
  });
});
