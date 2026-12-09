import { defineDynamicResource, defineManifest } from '@crxjs/vite-plugin';
import pkg from '../package.json' with { type: 'json' };
// The bundler loads this module too, but the import names its .ts file so the
// manifest can also be read outside it.
import { OBSIDIAN_HOSTS, OPTIONAL_HOSTS } from './shared/optional-hosts.ts';

const iconPath = (size: number) => `icons/icon-${size}.png`;

const ICONS = {
  16: iconPath(16),
  32: iconPath(32),
  48: iconPath(48),
  128: iconPath(128),
};

/** One content script, injected when its site finishes loading. */
const siteScript = (site: string, file: string) => ({
  matches: [site],
  js: [file],
  run_at: 'document_idle' as const,
});

const CONTENT_SCRIPTS = [
  siteScript('https://claude.ai/*', 'src/content/claude.ts'),
  siteScript('https://gemini.google.com/*', 'src/content/gemini.ts'),
  siteScript('https://grok.com/*', 'src/content/grok.ts'),
  siteScript('https://chatgpt.com/*', 'src/content/chatgpt.ts'),
  siteScript('https://aistudio.google.com/*', 'src/content/aistudio.ts'),
];

const PERMISSIONS = [
  'downloads',
  'storage',
  'offscreen',
  'activeTab',
  'scripting',
  'notifications',
  // Copying a chat's Markdown may finish after the click that asked for it.
  'clipboardWrite',
  // The page's right-click entry "Export this chat with ChatIntact".
  'contextMenus',
];

const HOST_PERMISSIONS = [
  'https://claude.ai/*',
  'https://gemini.google.com/*',
  'https://lh3.googleusercontent.com/*',
  // Some Gemini images are redirected through lh3.google.com (`/rd-gg/…`).
  'https://lh3.google.com/*',
  'https://contribution.usercontent.google.com/*',
  // Gemini's scripts, opened only to recover its search signature when it changes.
  'https://www.gstatic.com/*',
  'https://gemini.gstatic.com/*',
  'https://grok.com/*',
  'https://assets.grok.com/*',
  // ChatGPT's file links point at chatgpt.com itself.
  'https://chatgpt.com/*',
  // AI Studio and the Google Drive files its chats hold.
  'https://aistudio.google.com/*',
  'https://drive.usercontent.google.com/*',
  'https://drive.google.com/*',
];

/** Sites that are asked for at run time, plus where Obsidian's REST API may listen. */
const OPTIONAL_HOSTS_ALL = [...Object.values(OPTIONAL_HOSTS).flat(), ...OBSIDIAN_HOSTS];

export default defineManifest({
  manifest_version: 3,
  name: '__MSG_extStoreName__',
  short_name: '__MSG_extName__',
  description: '__MSG_extDescription__',
  default_locale: 'en',
  version: pkg.version,
  icons: ICONS,
  action: {
    default_popup: 'src/ui/popup/index.html',
    default_icon: ICONS,
  },
  options_ui: {
    page: 'src/ui/options/index.html',
    open_in_tab: true,
  },
  background: {
    service_worker: 'src/background/index.ts',
    type: 'module',
  },
  permissions: PERMISSIONS,
  host_permissions: HOST_PERMISSIONS,
  optional_host_permissions: OPTIONAL_HOSTS_ALL,
  content_scripts: CONTENT_SCRIPTS,
  // Modules the registered content scripts import, readable on DeepSeek only.
  web_accessible_resources: [defineDynamicResource({ matches: ['https://chat.deepseek.com/*'] })],
  commands: {
    'export-current-chat': {
      suggested_key: { default: 'Alt+Shift+S', mac: 'Alt+Shift+S' },
      description: '__MSG_commandExportCurrent__',
    },
  },
  minimum_chrome_version: '120',
});
