export function slugify(text: string): string {
  const n = text.normalize('NFC').toLowerCase();
  let out = n.replace(/[^\p{L}\p{N}]+/gu, '-');
  out = out.replace(/^-+|-+$/g, '');
  out = out.slice(0, 60);
  out = out.replace(/-+$/g, '');
  return out === '' ? 'artifact' : out;
}
