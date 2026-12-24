/** What the two systems call the same things. */
export const WINDOWS = window.bdj.platform === 'win32';
export const TRASH = WINDOWS ? 'Recycle Bin' : 'Trash';
export const FILE_MANAGER = WINDOWS ? 'File Explorer' : 'Finder';
