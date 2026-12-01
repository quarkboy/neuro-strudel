import { describe, expect, it, vi } from 'vitest';
import { NeuroSdkClient, type WebSocketLike } from './client';

class MockWebSocket implements WebSocketLike {
  readyState = 0; // CONNECTING
  onopen: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  onclose: ((ev: { code?: number; reason?: string }) => void) | null = null;
  sent: Array<Record<string, unknown>> = [];

  send(data: string): void {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }

  close(): void {
    this.readyState = 3; // CLOSED
    this.onclose?.({ code: 1000, reason: 'closed' });
  }

  simulateOpen(): void {
    this.readyState = 1; // OPEN
    this.onopen?.({});
  }

  simulateServerMessage(msg: unknown): void {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }
}

describe('NeuroSdkClient', () => {
  it('sends startup and registers actions upon open, handles actions, and recovers on reregister_all', async () => {
    let latestSocket: MockWebSocket | null = null;
    const onShutdown = vi.fn();

    const client = new NeuroSdkClient({
      gameName: 'Strudel Studio',
      wsUrl: 'ws://localhost:8000',
      autoReconnect: false,
      webSocketFactory: () => {
        latestSocket = new MockWebSocket();
        return latestSocket;
      },
      onShutdown,
    });

    client.registerActions([
      {
        definition: {
          name: 'set_tempo',
          description: 'Set BPM',
          schema: {
            type: 'object',
            properties: {
              bpm: { type: 'number', minimum: 40, maximum: 240 },
            },
            required: ['bpm'],
            additionalProperties: false,
          },
        },
        handler: (params) => ({
          success: true,
          message: `Tempo set to ${params.bpm}`,
        }),
      },
    ]);

    client.connect();
    expect(client.getStatus()).toBe('connecting');
    latestSocket!.simulateOpen();
    expect(client.getStatus()).toBe('connected');

    expect(latestSocket!.sent[0]).toEqual({
      command: 'startup',
      game: 'Strudel Studio',
    });
    expect(latestSocket!.sent[1].command).toBe('actions/register');

    // Startup ack with character metadata
    latestSocket!.simulateServerMessage({
      command: 'startup',
      data: { displayName: 'Neuro' },
    });
    expect(client.getCharacterName()).toBe('Neuro');

    // Valid action execution
    latestSocket!.simulateServerMessage({
      command: 'action',
      data: { id: 'act-1', name: 'set_tempo', data: '{"bpm":128}' },
    });
    await new Promise((r) => setTimeout(r, 10));

    const result1 = latestSocket!.sent.find(
      (m) => m.command === 'action/result' && (m.data as { id: string }).id === 'act-1',
    );
    expect(result1?.data).toEqual({
      id: 'act-1',
      success: true,
      message: 'Tempo set to 128',
    });

    // Malformed JSON payload returns defensive error result
    latestSocket!.simulateServerMessage({
      command: 'action',
      data: { id: 'act-2', name: 'set_tempo', data: '{bad json' },
    });
    await new Promise((r) => setTimeout(r, 10));

    const result2 = latestSocket!.sent.find(
      (m) => m.command === 'action/result' && (m.data as { id: string }).id === 'act-2',
    );
    expect((result2?.data as { success: boolean }).success).toBe(false);

    // Out-of-bounds param returns defensive error result
    latestSocket!.simulateServerMessage({
      command: 'action',
      data: { id: 'act-3', name: 'set_tempo', data: '{"bpm":999}' },
    });
    await new Promise((r) => setTimeout(r, 10));
    const result3 = latestSocket!.sent.find(
      (m) => m.command === 'action/result' && (m.data as { id: string }).id === 'act-3',
    );
    expect((result3?.data as { success: boolean; message: string }).success).toBe(false);
    expect((result3?.data as { message: string }).message).toContain('<= 240');

    // Server crash recovery: actions/reregister_all
    const sentBefore = latestSocket!.sent.length;
    latestSocket!.simulateServerMessage({ command: 'actions/reregister_all' });
    expect(latestSocket!.sent[sentBefore].command).toBe('actions/register');

    // Force actions & context
    client.sendContext('Beat updated', true);
    client.forceActions({
      state: 'BPM: 128',
      query: 'Add a bassline',
      priority: 'medium',
      ephemeralContext: true,
    });
    const forceMsg = latestSocket!.sent[latestSocket!.sent.length - 1];
    expect(forceMsg).toEqual({
      command: 'actions/force',
      game: 'Strudel Studio',
      data: {
        state: 'BPM: 128',
        query: 'Add a bassline',
        ephemeral_context: true,
        priority: 'medium',
        action_names: ['set_tempo'],
      },
    });

    // Graceful shutdown
    latestSocket!.simulateServerMessage({
      command: 'shutdown/graceful',
      data: { wants_shutdown: true },
    });
    expect(onShutdown).toHaveBeenCalledWith('graceful');
    expect(latestSocket!.sent[latestSocket!.sent.length - 1]).toEqual({
      command: 'shutdown/ready',
      game: 'Strudel Studio',
    });

    client.disconnect();
    expect(client.getStatus()).toBe('disconnected');
  });
});
