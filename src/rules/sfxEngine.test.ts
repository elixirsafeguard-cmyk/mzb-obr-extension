import { describe, expect, it, vi } from 'vitest';

vi.mock('@owlbear-rodeo/sdk', () => ({
  default: { isAvailable: false },
}));

import {
  clearBlockedSfxFiles,
  getBlockedSfxFiles,
  isSfxFileBlocked,
  setSfxFileBlocked,
} from './sfxEngine';

describe('sfxEngine blocked file blacklist', () => {
  it('blocks, checks, unblocks, and clears individual sfx variant files', () => {
    clearBlockedSfxFiles();
    expect(getBlockedSfxFiles()).toEqual([]);

    setSfxFileBlocked('gun_handgun_02.mp3', true);
    expect(isSfxFileBlocked('gun_handgun_02.mp3')).toBe(true);
    expect(getBlockedSfxFiles()).toContain('gun_handgun_02.mp3');

    setSfxFileBlocked('gun_handgun_02.mp3', false);
    expect(isSfxFileBlocked('gun_handgun_02.mp3')).toBe(false);

    setSfxFileBlocked('hurt_male_01.wav', true);
    clearBlockedSfxFiles();
    expect(getBlockedSfxFiles()).toEqual([]);
  });
});