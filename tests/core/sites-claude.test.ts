import { describe, expect, it, vi } from 'vitest';
import { ClaudeAdapter } from '../../src/adapters/claude/adapter';
import { HttpError, type FetchLike } from '../../src/util/http';

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('ClaudeAdapter', () => {
  it('reads the current chat id from a claude.ai chat url', () => {
    const adapter = new ClaudeAdapter(
      vi.fn(),
      () => 'https://claude.ai/chat/AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA',
    );
    expect(adapter.getCurrentConversationId()).toBe('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    expect(
      new ClaudeAdapter(
        vi.fn(),
        () => 'https://evil.example/chat/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      ).getCurrentConversationId(),
    ).toBeNull();
  });

  it('lists conversations, skips temporary, and marks stopped lists', async () => {
    const calls: string[] = [];
    const fetchFn: FetchLike = (input) => {
      const url = String(input);
      calls.push(url);
      if (url.endsWith('/api/organizations'))
        return Promise.resolve(jsonResponse([{ uuid: 'org-1' }]));
      if (url.includes('/chat_conversations_v2?limit=50&offset=0')) {
        return Promise.resolve(
          jsonResponse({
            data: [
              {
                uuid: 'c1',
                name: 'First',
                created_at: '2026-01-01T00:00:00Z',
                updated_at: '2026-01-02T00:00:00Z',
                is_temporary: false,
              },
              { uuid: 'c2', name: 'Temp', is_temporary: true },
            ],
            has_more: false,
          }),
        );
      }
      return Promise.reject(new Error(`unexpected ${url}`));
    };
    const adapter = new ClaudeAdapter(fetchFn, () => undefined);
    const out = await adapter.listConversations();
    expect(out.conversations.map((c) => c.id)).toEqual(['c1']);
    expect(out.conversations[0]).toMatchObject({
      platform: 'claude',
      title: 'First',
      url: 'https://claude.ai/chat/c1',
    });

    const stopped = await adapter.listConversations(undefined, () => true);
    expect(stopped.incomplete).toEqual({ loaded: 0, stopped: true });
    expect(calls.some((u) => u.includes('chat_conversations_v2'))).toBe(true);
  });

  it('reads a conversation and normalizes tool blocks and attachments', async () => {
    const fetchFn: FetchLike = (input) => {
      const url = String(input);
      if (url.endsWith('/api/organizations'))
        return Promise.resolve(jsonResponse([{ uuid: 'org-1' }]));
      if (url.includes('/chat_conversations/conv-1?')) {
        return Promise.resolve(
          jsonResponse({
            uuid: 'conv-1',
            name: 'Demo',
            model: 'claude-3',
            created_at: '2026-01-01T00:00:00Z',
            updated_at: '2026-01-01T00:10:00Z',
            current_leaf_message_uuid: 'a1',
            chat_messages: [
              {
                uuid: 'u1',
                parent_message_uuid: '00000000-0000-4000-8000-000000000000',
                sender: 'human',
                index: 0,
                created_at: '2026-01-01T00:00:00Z',
                content: [{ type: 'text', text: 'Hello' }],
                files: [
                  { file_uuid: 'f1', file_name: 'pic.png', file_kind: 'image', size_bytes: 12 },
                ],
              },
              {
                uuid: 'a1',
                parent_message_uuid: 'u1',
                sender: 'assistant',
                index: 1,
                created_at: '2026-01-01T00:00:05Z',
                content: [
                  {
                    type: 'thinking',
                    thinking: 'hmm',
                    start_timestamp: '2026-01-01T00:00:01Z',
                    stop_timestamp: '2026-01-01T00:00:03Z',
                  },
                  { type: 'tool_use', id: 't1', name: 'web_search', input: { query: 'cats' } },
                  {
                    type: 'tool_result',
                    tool_use_id: 't1',
                    name: 'web_search',
                    content: [
                      { type: 'knowledge', title: 'Cats', url: 'https://example.com/cats' },
                    ],
                  },
                  { type: 'text', text: 'Answer' },
                ],
              },
            ],
          }),
        );
      }
      if (url.includes('/wiggle/list-files')) return Promise.resolve(jsonResponse({ files: [] }));
      return Promise.reject(new Error(`unexpected ${url}`));
    };

    const adapter = new ClaudeAdapter(fetchFn, () => undefined);
    const conv = await adapter.getConversation('conv-1');
    expect(conv.platform).toBe('claude');
    expect(conv.messages).toHaveLength(2);
    expect(conv.messages[0]?.attachments[0]).toMatchObject({
      id: 'f1',
      origin: 'image',
      name: 'pic.png',
    });
    const assistant = conv.messages[1];
    expect(assistant?.blocks[0]).toMatchObject({ type: 'thinking', seconds: 2 });
    expect(assistant?.blocks[1]).toMatchObject({
      type: 'web-search',
      query: 'cats',
      results: [{ title: 'Cats', url: 'https://example.com/cats' }],
    });
    expect(assistant?.blocks[2]).toMatchObject({ type: 'text', markdown: 'Answer' });
  });

  it('lists projects and reads one project with its knowledge and chats', async () => {
    const fetchFn: FetchLike = (input) => {
      const url = String(input);
      if (url.endsWith('/api/organizations'))
        return Promise.resolve(jsonResponse([{ uuid: 'org-1' }]));
      if (url.includes('/projects_v2?limit=50&offset=0'))
        return Promise.resolve(
          jsonResponse({
            data: [
              {
                uuid: 'p1',
                name: 'Alpha',
                description: 'd',
                created_at: '2026-01-01T00:00:00Z',
                docs_count: 2,
                files_count: 1,
              },
            ],
            has_more: false,
          }),
        );
      if (url.includes('/projects/p1/docs'))
        return Promise.resolve(
          jsonResponse([{ uuid: 'd1', file_name: 'doc.txt', content: 'hello' }]),
        );
      if (url.includes('/projects/p1/files'))
        return Promise.resolve(
          jsonResponse([{ file_uuid: 'f1', file_name: 'f.pdf', size_bytes: 10 }]),
        );
      if (url.includes('/projects/p1/conversations_v2'))
        return Promise.resolve(
          jsonResponse({
            data: [{ uuid: 'c1', name: 'Chat', created_at: null, updated_at: null }],
            has_more: false,
          }),
        );
      if (url.includes('/projects/p1'))
        return Promise.resolve(
          jsonResponse({
            uuid: 'p1',
            name: 'Alpha',
            description: 'd',
            prompt_template: 'instr',
            docs_count: 2,
            files_count: 1,
          }),
        );
      return Promise.reject(new Error(`unexpected ${url}`));
    };
    const adapter = new ClaudeAdapter(fetchFn, () => undefined);

    const list = await adapter.listProjects();
    expect(list).toEqual([
      {
        id: 'p1',
        platform: 'claude',
        name: 'Alpha',
        description: 'd',
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: null,
        url: 'https://claude.ai/project/p1',
        knowledgeCount: 3,
      },
    ]);

    const project = await adapter.getProject('p1');
    expect(project.knowledge).toEqual([
      {
        id: 'd1',
        name: 'doc.txt',
        origin: 'project-knowledge',
        source: { kind: 'text', text: 'hello', mime: 'text/plain' },
      },
      {
        id: 'f1',
        name: 'f.pdf',
        size: 10,
        origin: 'project-knowledge',
        source: {
          kind: 'url',
          url: 'https://claude.ai/api/organizations/org-1/files/f1/contents',
        },
      },
    ]);
    expect(project.instructions).toBe('instr');
    expect(project.knowledgeCount).toBe(2);
    expect(project.conversations[0]).toMatchObject({ id: 'c1', project: 'Alpha' });
  });

  it('finds the current project from a project page and from a chat', async () => {
    const projectId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const chatId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const fetchFn: FetchLike = (input) => {
      const url = String(input);
      if (url.endsWith('/api/organizations'))
        return Promise.resolve(jsonResponse([{ uuid: 'org-1' }]));
      if (url.includes(`/projects/${projectId}`))
        return Promise.resolve(jsonResponse({ uuid: projectId, name: 'P' }));
      if (url.includes(`/chat_conversations/${chatId}?`))
        return Promise.resolve(
          jsonResponse({ uuid: chatId, project_uuid: projectId, chat_messages: [] }),
        );
      return Promise.reject(new Error(`unexpected ${url}`));
    };

    const fromProject = new ClaudeAdapter(fetchFn, () => `https://claude.ai/project/${projectId}`);
    await expect(fromProject.getCurrentProject()).resolves.toEqual({ id: projectId, name: 'P' });

    const fromChat = new ClaudeAdapter(fetchFn, () => `https://claude.ai/chat/${chatId}`);
    await expect(fromChat.getCurrentProject()).resolves.toEqual({ id: projectId, name: 'P' });
  });

  it('puts alternative leaves into branches after the shared fork', async () => {
    const fetchFn: FetchLike = (input) => {
      const url = String(input);
      if (url.endsWith('/api/organizations'))
        return Promise.resolve(jsonResponse([{ uuid: 'org-1' }]));
      if (url.includes('/chat_conversations/conv-1?'))
        return Promise.resolve(
          jsonResponse({
            uuid: 'conv-1',
            name: 'Branchy',
            current_leaf_message_uuid: 'm2',
            chat_messages: [
              { uuid: 'm0', sender: 'human', index: 0, content: [{ type: 'text', text: 'hi' }] },
              {
                uuid: 'm1',
                parent_message_uuid: 'm0',
                sender: 'assistant',
                index: 1,
                content: [{ type: 'text', text: 'a' }],
              },
              {
                uuid: 'm2',
                parent_message_uuid: 'm1',
                sender: 'human',
                index: 2,
                content: [{ type: 'text', text: 'follow' }],
              },
              {
                uuid: 'alt',
                parent_message_uuid: 'm1',
                sender: 'assistant',
                index: 3,
                content: [{ type: 'text', text: 'other' }],
              },
            ],
          }),
        );
      if (url.includes('/wiggle/list-files')) return Promise.resolve(jsonResponse({ files: [] }));
      return Promise.reject(new Error(`unexpected ${url}`));
    };
    const adapter = new ClaudeAdapter(fetchFn, () => undefined);
    const conv = await adapter.getConversation('conv-1');
    expect(conv.messages.map((m) => m.id)).toEqual(['m0', 'm1', 'm2']);
    expect(conv.branches).toHaveLength(1);
    expect(conv.branches[0]?.forkAfterMessageId).toBe('m1');
    expect(conv.branches[0]?.messages.map((m) => m.id)).toEqual(['alt']);
  });

  it('turns a presented local file into an attachment', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fetchFn: FetchLike = (input) => {
      const url = String(input);
      if (url.endsWith('/api/organizations'))
        return Promise.resolve(jsonResponse([{ uuid: 'org-1' }]));
      if (url.includes('/chat_conversations/conv-1?'))
        return Promise.resolve(
          jsonResponse({
            uuid: 'conv-1',
            name: 'Files',
            current_leaf_message_uuid: 'a1',
            chat_messages: [
              {
                uuid: 'a1',
                sender: 'assistant',
                index: 0,
                content: [
                  { type: 'tool_use', id: 'c1', name: 'present_files', input: {} },
                  {
                    type: 'tool_result',
                    tool_use_id: 'c1',
                    name: 'present_files',
                    content: [
                      {
                        type: 'local_resource',
                        file_path: '/mnt/user-data/outputs/report.pdf',
                        mime_type: 'application/pdf',
                      },
                    ],
                  },
                ],
              },
            ],
          }),
        );
      if (url.includes('/wiggle/list-files')) return Promise.resolve(jsonResponse({ files: [] }));
      return Promise.reject(new Error(`unexpected ${url}`));
    };
    const adapter = new ClaudeAdapter(fetchFn, () => undefined);
    const conv = await adapter.getConversation('conv-1');
    expect(conv.messages[0]?.attachments).toEqual([
      {
        id: 'conv-1:/mnt/user-data/outputs/report.pdf',
        name: 'report.pdf',
        mime: 'application/pdf',
        origin: 'model-generated',
        source: {
          kind: 'url',
          url: 'https://claude.ai/api/organizations/org-1/conversations/conv-1/wiggle/download-file?path=%2Fmnt%2Fuser-data%2Foutputs%2Freport.pdf',
        },
      },
    ]);
    warn.mockRestore();
  });

  it('skips file entries with a null size and legacy attachments with a null name', async () => {
    const fetchFn: FetchLike = (input) => {
      const url = String(input);
      if (url.endsWith('/api/organizations'))
        return Promise.resolve(jsonResponse([{ uuid: 'org-1' }]));
      if (url.includes('/chat_conversations/conv-1?'))
        return Promise.resolve(
          jsonResponse({
            uuid: 'conv-1',
            name: 'Uploads',
            current_leaf_message_uuid: 'u1',
            chat_messages: [
              {
                uuid: 'u1',
                sender: 'human',
                index: 0,
                content: [{ type: 'text', text: 'files' }],
                files: [
                  { file_uuid: 'f1', file_name: 'a', file_kind: 'image', size_bytes: null },
                  { file_uuid: 'f2', file_name: 'b', file_kind: 'text' },
                ],
                attachments: [
                  { id: 'x', file_name: null },
                  { id: 'y', file_name: 'ok.txt', extracted_content: '' },
                ],
              },
            ],
          }),
        );
      if (url.includes('/wiggle/list-files')) return Promise.resolve(jsonResponse({ files: [] }));
      return Promise.reject(new Error(`unexpected ${url}`));
    };
    const adapter = new ClaudeAdapter(fetchFn, () => undefined);
    const conv = await adapter.getConversation('conv-1');
    const attachments = conv.messages[0]?.attachments ?? [];
    expect(attachments.map((a) => a.id)).toEqual(['f2', 'y']);
    expect(attachments[1]).toMatchObject({
      name: 'ok.txt',
      origin: 'user-upload',
      source: { kind: 'text', text: '', mime: 'text/plain' },
      note: 'extracted-text-only',
    });
  });

  it('rebuilds an artifact from the chat when no published copy is known', async () => {
    const fetchFn: FetchLike = (input) => {
      const url = String(input);
      if (url.endsWith('/api/organizations'))
        return Promise.resolve(jsonResponse([{ uuid: 'org-1' }]));
      if (url.includes('/chat_conversations/conv-1?'))
        return Promise.resolve(
          jsonResponse({
            uuid: 'conv-1',
            name: 'Artifact',
            current_leaf_message_uuid: 'a1',
            chat_messages: [
              {
                uuid: 'a1',
                sender: 'assistant',
                index: 0,
                content: [
                  {
                    type: 'tool_use',
                    id: 'w1',
                    name: 'Write',
                    input: { file_path: '/mnt/user-data/outputs/hello.txt', content: 'hi' },
                  },
                  {
                    type: 'tool_use',
                    id: 'p1',
                    name: 'Artifact',
                    input: { file_path: '/mnt/user-data/outputs/hello.txt' },
                  },
                  {
                    type: 'tool_result',
                    tool_use_id: 'p1',
                    name: 'Artifact',
                    content: [{ type: 'text', text: 'no link here' }],
                  },
                ],
              },
            ],
          }),
        );
      if (url.includes('/chat_conversations_v2'))
        return Promise.resolve(jsonResponse({ data: [], has_more: false }));
      if (url.includes('/wiggle/list-files')) return Promise.resolve(jsonResponse({ files: [] }));
      return Promise.reject(new Error(`unexpected ${url}`));
    };
    const adapter = new ClaudeAdapter(fetchFn, () => undefined);
    const conv = await adapter.getConversation('conv-1');
    expect(conv.messages[0]?.attachments).toEqual([
      {
        id: 'artifact:/mnt/user-data/outputs/hello.txt:latest',
        name: 'artifact-hello.txt',
        origin: 'artifact',
        source: { kind: 'text', text: 'hi', mime: 'text/plain' },
        note: 'rebuilt-from-chat',
      },
    ]);
  });

  it('throws the last http error when every organization refuses', async () => {
    const fetchFn: FetchLike = (input) => {
      const url = String(input);
      if (url.endsWith('/api/organizations'))
        return Promise.resolve(jsonResponse([{ uuid: 'o1' }, { uuid: 'o2' }]));
      return Promise.resolve(new Response('no', { status: 403 }));
    };
    const adapter = new ClaudeAdapter(fetchFn, () => undefined);
    await expect(adapter.getConversation('missing')).rejects.toBeInstanceOf(HttpError);
  });
});
