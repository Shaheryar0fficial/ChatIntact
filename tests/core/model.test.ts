import { describe, expect, it } from 'vitest';
import { pickTurns, type Chat, type Turn } from '../../src/core/model/chat';

const turn = (id: string, role: Turn['role'] = 'user'): Turn => ({
  id,
  role,
  createdAt: null,
  blocks: [{ type: 'text', markdown: `note ${id}` }],
  attachments: [],
});

const chat: Chat = {
  id: 'c-77',
  platform: 'grok',
  title: 'Tide tables',
  createdAt: '2025-03-01T08:00:00Z',
  updatedAt: null,
  url: 'https://grok.example/c-77',
  messages: [turn('q1'), turn('a1', 'assistant'), turn('q2'), turn('a2', 'assistant')],
  branches: [{ forkAfterMessageId: null, messages: [turn('alt')] }],
};

describe('pickTurns', () => {
  it('keeps chosen turns in chat order and records the total', () => {
    const picked = pickTurns(chat, ['a2', 'q1']);
    expect(picked.messages.map((m) => m.id)).toEqual(['q1', 'a2']);
    expect(picked.branches).toEqual([]);
    expect(picked.selection).toEqual({ total: 4 });
    expect(picked.title).toBe('Tide tables');
  });

  it('leaves the original alone', () => {
    pickTurns(chat, []);
    expect(chat.messages).toHaveLength(4);
    expect(chat.branches).toHaveLength(1);
    expect(chat.selection).toBeUndefined();
  });

  it('ignores ids that are not in the chat', () => {
    expect(pickTurns(chat, ['zzz']).messages).toEqual([]);
  });
});
