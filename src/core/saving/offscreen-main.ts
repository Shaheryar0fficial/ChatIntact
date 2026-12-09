/**
 * The offscreen document. A service worker has no blob URLs and no File System Access,
 * so this page makes blob URLs for `chrome.downloads`, writes into the chosen folder and
 * builds ZIP archives. Loading this module registers the page's message handlers.
 */
import { handle } from '../messaging/bus';
import { folderHandlers } from './offscreen-folder';
import { mediaHandlers } from './offscreen-media';
import { zipHandlers } from './offscreen-zip';

handle('offscreen', { ...mediaHandlers, ...folderHandlers, ...zipHandlers });
