/** Declarative wrappers for Chrome extension event subscriptions and abortable async effects. */

export type StorageArea = 'local' | 'session' | 'sync' | 'managed';

/** Subscribe to changes of specific keys in a Chrome storage area; returns an unsubscribe fn. */
export function watchStorageKeys(
  area: StorageArea,
  handlers: Record<string, (change: chrome.storage.StorageChange) => void>,
): () => void {
  const listener = (
    changes: Record<string, chrome.storage.StorageChange>,
    changedArea: string,
  ): void => {
    if (changedArea !== area) return;
    for (const [key, handler] of Object.entries(handlers)) {
      if (key in changes) {
        handler(changes[key]!);
      }
    }
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}

/** Subscribe to Chrome optional permission additions and removals; returns an unsubscribe fn. */
export function watchPermissions(callback: () => void): () => void {
  chrome.permissions.onAdded.addListener(callback);
  chrome.permissions.onRemoved.addListener(callback);
  return () => {
    chrome.permissions.onAdded.removeListener(callback);
    chrome.permissions.onRemoved.removeListener(callback);
  };
}

/** Subscribe to a specific `target: 'ui'` runtime message type; replies `{ ok: true, value: null }`. */
export function watchUiMessage<P>(
  messageType: string,
  accept: (payload: P) => boolean,
  onPayload: (payload: P) => void,
): () => void {
  const listener = (
    raw: unknown,
    _sender: chrome.runtime.MessageSender,
    respond: (reply: unknown) => void,
  ): boolean => {
    const msg = raw as { target?: unknown; type?: unknown; payload?: unknown } | null;
    if (!msg || msg.target !== 'ui' || msg.type !== messageType) return false;
    const payload = msg.payload as P;
    if (!accept(payload)) return false;
    onPayload(payload);
    respond({ ok: true, value: null });
    return false;
  };
  chrome.runtime.onMessage.addListener(listener);
  return () => chrome.runtime.onMessage.removeListener(listener);
}

/** Subscribe to a DOM window event and return an unsubscribe function. */
export function watchWindowEvent<K extends keyof WindowEventMap>(
  type: K,
  listener: (event: WindowEventMap[K]) => void,
  capture = false,
): () => void {
  window.addEventListener(type, listener, capture);
  return () => window.removeEventListener(type, listener, capture);
}

/** Subscribe to a DOM document event and return an unsubscribe function. */
export function watchDocumentEvent<K extends keyof DocumentEventMap>(
  type: K,
  listener: (event: DocumentEventMap[K]) => void,
  capture = false,
): () => void {
  document.addEventListener(type, listener, capture);
  return () => document.removeEventListener(type, listener, capture);
}

/** Detect user cancellation of the File System Access directory picker. */
export function wasPickerCancelled(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}
