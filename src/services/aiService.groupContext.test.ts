import { beforeEach, describe, expect, it, vi } from 'vitest';

const authFetch = vi.hoisted(() => vi.fn());

vi.mock('./apiClient', () => ({ authFetch }));

import { askPollutionAssistant } from './aiService';

describe('assistant group context request', () => {
  beforeEach(() => {
    authFetch.mockReset().mockResolvedValue(
      new Response(
        JSON.stringify({
          reply: 'I can help with that group alert.',
          model: 'test-model',
          generatedAt: '2026-03-01T10:00:00.000Z',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
  });

  it('sends only current Firestore group IDs and display names as assistant context', async () => {
    await askPollutionAssistant({
      message: 'Notify Family',
      history: [],
      lat: 28.6,
      lng: 77.2,
      groups: [
        {
          community_id: 'grp_family_1',
          community_name: 'Family',
        },
      ],
    });

    const [, init] = authFetch.mock.calls[0];
    expect(JSON.parse(String(init.body)).groups).toEqual([
      { community_id: 'grp_family_1', community_name: 'Family' },
    ]);
  });
});
