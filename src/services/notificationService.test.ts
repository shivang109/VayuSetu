import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppNotification } from '../types/domain';

const fakes = vi.hoisted(() => ({
  db: {},
  batches: [] as Array<{
    updates: Array<{ path: string; data: Record<string, unknown> }>;
    commit: ReturnType<typeof vi.fn>;
  }>,
  commitActions: [] as Array<() => Promise<void>>,
  doc: vi.fn(),
  writeBatch: vi.fn(),
  handleFirestoreError: vi.fn(),
}));

vi.mock('firebase/firestore', () => ({
  collection: vi.fn(),
  deleteDoc: vi.fn(),
  doc: fakes.doc,
  onSnapshot: vi.fn(),
  query: vi.fn(),
  serverTimestamp: vi.fn(),
  setDoc: vi.fn(),
  updateDoc: vi.fn(),
  where: vi.fn(),
  writeBatch: fakes.writeBatch,
}));

vi.mock('../firebase/config', () => ({ db: fakes.db }));

vi.mock('../firebase/errors', () => ({
  handleFirestoreError: fakes.handleFirestoreError,
  OperationType: {
    CREATE: 'create',
    UPDATE: 'update',
    DELETE: 'delete',
    LIST: 'list',
    GET: 'get',
    WRITE: 'write',
  },
}));

vi.mock('./apiClient', () => ({ authFetch: vi.fn() }));

import { markAllNotificationsRead } from './notificationService';

function notification(
  notificationId: string,
  readStatus: 'unread' | 'read' = 'unread'
): AppNotification {
  return {
    notification_id: notificationId,
    user_id: 'user_a',
    notification_type: 'high_aqi',
    title: 'AQI alert',
    message: 'Air quality alert',
    read_status: readStatus,
    timestamp: new Date(),
  };
}

describe('markAllNotificationsRead', () => {
  beforeEach(() => {
    fakes.batches.length = 0;
    fakes.commitActions.length = 0;
    fakes.doc.mockReset().mockImplementation(
      (_database: unknown, collectionName: string, notificationId: string) => ({
        path: `${collectionName}/${notificationId}`,
      })
    );
    fakes.writeBatch.mockReset().mockImplementation(() => {
      const updates: Array<{ path: string; data: Record<string, unknown> }> = [];
      const commit = vi.fn(async () => {
        const action = fakes.commitActions.shift();
        if (action) await action();
      });
      fakes.batches.push({ updates, commit });
      return {
        update: (reference: { path: string }, data: Record<string, unknown>) => {
          updates.push({ path: reference.path, data });
        },
        commit,
      };
    });
    fakes.handleFirestoreError
      .mockReset()
      .mockImplementation((error: unknown) => {
        throw error;
      });
  });

  it('updates more than 50 unread notifications using bounded batches', async () => {
    await markAllNotificationsRead(
      Array.from({ length: 501 }, (_, index) => notification(`notif_${index}`))
    );

    expect(fakes.batches.map((batch) => batch.updates.length)).toEqual([450, 51]);
    expect(fakes.batches.flatMap((batch) => batch.updates)).toHaveLength(501);
    expect(fakes.batches.every((batch) => batch.updates.length <= 500)).toBe(true);
    expect(fakes.batches.every((batch) =>
      batch.updates.every((update) => update.data.read_status === 'read')
    )).toBe(true);
  });

  it('updates exactly 50 unread notifications in one batch', async () => {
    await markAllNotificationsRead(
      Array.from({ length: 50 }, (_, index) => notification(`notif_${index}`))
    );

    expect(fakes.batches).toHaveLength(1);
    expect(fakes.batches[0].updates).toHaveLength(50);
  });

  it('does not create a batch when there are no unread notifications', async () => {
    await markAllNotificationsRead([notification('notif_read', 'read')]);

    expect(fakes.writeBatch).not.toHaveBeenCalled();
    expect(fakes.handleFirestoreError).not.toHaveBeenCalled();
  });

  it('reports a failed later batch after earlier batches have committed', async () => {
    fakes.commitActions.push(
      async () => undefined,
      async () => {
        throw new Error('second batch failed');
      }
    );

    await expect(
      markAllNotificationsRead(
        Array.from({ length: 451 }, (_, index) => notification(`notif_${index}`))
      )
    ).rejects.toThrow('second batch failed');

    expect(fakes.batches).toHaveLength(2);
    expect(fakes.batches[0].commit).toHaveBeenCalledOnce();
    expect(fakes.batches[1].commit).toHaveBeenCalledOnce();
    expect(fakes.handleFirestoreError).toHaveBeenCalledOnce();
  });

  it('does not rewrite notifications already marked read', async () => {
    await markAllNotificationsRead([
      notification('notif_unread_1'),
      notification('notif_read', 'read'),
      notification('notif_unread_2'),
    ]);

    expect(fakes.batches.flatMap((batch) => batch.updates.map((update) => update.path))).toEqual([
      'notifications/notif_unread_1',
      'notifications/notif_unread_2',
    ]);
  });

  it('reuses an in-flight mark-all operation for concurrent calls', async () => {
    let releaseCommit: () => void = () => undefined;
    const commitGate = new Promise<void>((resolve) => {
      releaseCommit = resolve;
    });
    fakes.commitActions.push(() => commitGate);
    const items = [notification('notif_1')];

    const firstOperation = markAllNotificationsRead(items);
    const secondOperation = markAllNotificationsRead(items);

    expect(secondOperation).toBe(firstOperation);
    expect(fakes.writeBatch).toHaveBeenCalledOnce();

    releaseCommit();
    await Promise.all([firstOperation, secondOperation]);
  });
});
