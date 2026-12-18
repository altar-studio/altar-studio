/* Addresses of workspace media on Windows. WebView2 reads the workspace's `assets` folder itself
 * under this host name (src-tauri/src/media_host.rs), instead of through Tauri's asset protocol. */

/** Must match MEDIA_HOST in media_host.rs and the CSP in tauri.conf.json. */
export const MEDIA_HOST = "altar-media.example";

/** A file that is always there, to check that the host works. Must match CHECK_FILE in media_host.rs. */
export const MEDIA_CHECK_FILE = "media-check.txt";

/** The address of a stored media file (`…\assets\ab\<hash>.<ext>`), or undefined for any other path. */
export function mediaHostUrl(path: string): string | undefined {
  const m = /[\\/]assets[\\/]([0-9a-f]{2})[\\/]([0-9a-f]{64}\.[a-z0-9]+)$/.exec(path);
  return m ? `https://${MEDIA_HOST}/${m[1]}/${m[2]}` : undefined;
}
