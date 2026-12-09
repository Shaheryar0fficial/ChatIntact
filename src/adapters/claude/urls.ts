const UUID = /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/;

function idFrom(url: string, prefix: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.origin !== 'https://claude.ai') return null;
  const re = new RegExp(`^${prefix}(${UUID.source})(?:/|$)`);
  const m = parsed.pathname.match(re);
  return m && m[1] ? m[1].toLowerCase() : null;
}

export function conversationIdFromUrl(url: string): string | null {
  return idFrom(url, '/chat/');
}

export function projectIdFromUrl(url: string): string | null {
  return idFrom(url, '/project/');
}
