import { describe, expect, it } from 'vitest';
import { chatReducer, createInitialChatState } from '../src/renderer/state/chatReducer';

describe('chatReducer (Send flow A)', () => {
  it('appends user message, enters thinking, streams deltas, and commits assistant message', () => {
    let s = createInitialChatState('s1');
    s = chatReducer(s, { type: 'startSend', prompt: 'wsp', modelLabel: 'mock-model' });
    expect(s.messages).toHaveLength(1);
    expect(s.messages[0].content).toBe('wsp');
    expect(s.turnStatus).toBe('thinking');

    s = chatReducer(s, { type: 'engineEvent', event: { type: 'stream:delta', turnId: 't1', delta: 'Hey! ' } });
    expect(s.turnStatus).toBe('streaming');
    expect(s.streamingText).toBe('Hey! ');

    s = chatReducer(s, { type: 'engineEvent', event: { type: 'stream:delta', turnId: 't1', delta: 'Hi.' } });
    s = chatReducer(s, {
      type: 'engineEvent',
      event: { type: 'turn:end', turnId: 't1', status: 'completed', durationMs: 50, steps: 1 },
    });

    expect(s.turnStatus).toBe('idle');
    expect(s.streamingText).toBe('');
    expect(s.messages).toHaveLength(2);
    expect(s.messages[1].content).toBe('Hey! Hi.');
  });

  it('keeps partial output and marks message interrupted when cancelled', () => {
    let s = createInitialChatState('s1');
    s = chatReducer(s, { type: 'startSend', prompt: 'long', modelLabel: 'm' });
    s = chatReducer(s, { type: 'engineEvent', event: { type: 'stream:delta', turnId: 't2', delta: 'Partial' } });
    s = chatReducer(s, {
      type: 'engineEvent',
      event: { type: 'turn:end', turnId: 't2', status: 'cancelled', durationMs: 20, steps: 1 },
    });

    expect(s.turnStatus).toBe('idle');
    expect(s.messages).toHaveLength(2);
    expect(s.messages[1].content).toBe('Partial');
    expect(s.interruptedMessageIds).toContain(s.messages[1].id);
  });

  it('queues prompts while running and preserves partial text + Continue flag on error', () => {
    let s = createInitialChatState('s1');
    s = chatReducer(s, { type: 'startSend', prompt: 'first', modelLabel: 'm' });
    s = chatReducer(s, { type: 'enqueuePrompt', prompt: 'second' });
    expect(s.queuedPrompts).toEqual(['second']);

    s = chatReducer(s, { type: 'engineEvent', event: { type: 'stream:delta', turnId: 't3', delta: 'Halfway' } });
    s = chatReducer(s, {
      type: 'engineEvent',
      event: { type: 'turn:end', turnId: 't3', status: 'error', error: 'Connection lost', durationMs: 40, steps: 1 },
    });

    expect(s.error?.message).toBe('Connection lost');
    expect(s.error?.canContinue).toBe(true);
    expect(s.messages[1].content).toBe('Halfway');
  });
});
