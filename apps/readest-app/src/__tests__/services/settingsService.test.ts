import { describe, expect, test, vi } from 'vitest';
import { loadSettings } from '@/services/settingsService';
import type { FileSystem } from '@/types/system';

const makeFileSystem = (storedSettings: object) => {
  const writeFile = vi.fn().mockResolvedValue(undefined);
  const fs = {
    getPrefix: vi.fn().mockResolvedValue('/books'),
    readFile: vi.fn().mockResolvedValue(JSON.stringify(storedSettings)),
    writeFile,
  } as unknown as FileSystem;

  return { fs, writeFile };
};

describe('loadSettings', () => {
  test('migrates existing settings to use scrolled reading mode by default', async () => {
    const { fs, writeFile } = makeFileSystem({
      version: 1,
      globalViewSettings: { scrolled: false },
    });

    const settings = await loadSettings({
      fs,
      isMobile: false,
      isEink: false,
      isAppDataSandbox: false,
    });

    expect(settings.version).toBe(2);
    expect(settings.globalViewSettings.scrolled).toBe(true);
    expect(writeFile).toHaveBeenCalled();
  });

  test('preserves a user-selected page mode after the migration', async () => {
    const { fs } = makeFileSystem({
      version: 2,
      globalViewSettings: { scrolled: false },
    });

    const settings = await loadSettings({
      fs,
      isMobile: false,
      isEink: false,
      isAppDataSandbox: false,
    });

    expect(settings.globalViewSettings.scrolled).toBe(false);
  });
});
