/**
 * Library folder paths are typed by an admin for a device that may run any
 * OS, so they're checked by shape, not with the hub's own `node:path`:
 * `/mnt/media`, `D:\Movies` / `D:/Movies`, or a UNC share `\\nas\media`.
 */
export function isAbsoluteLibraryPath(path: string): boolean {
	return /^\//.test(path) || /^[A-Za-z]:[\\/]/.test(path) || /^\\\\[^\\]+\\[^\\]+/.test(path);
}

/** Default library name: the path's last folder (`D:\Media\Movies` → `Movies`), or the path itself. */
export function libraryNameFromPath(path: string): string {
	return path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
}

/** Why a folder couldn't be added as a library (`addLibrary` on the server). */
export type AddLibraryError = 'relative' | 'no-device' | 'no-folder' | 'duplicate';

export function addLibraryErrorMessage(reason: AddLibraryError): string {
	switch (reason) {
		case 'relative':
			return 'Use the full folder path, e.g. /mnt/media/Movies or D:\\Movies';
		case 'no-device':
			return 'Device not found';
		case 'no-folder':
			return 'That folder doesn’t exist on this server';
		case 'duplicate':
			return 'That folder is already a library on this device';
	}
}
