import type { CharacterProfile, InventoryItem } from '../types/metadata';
import { makeInventoryId } from '../rules/inventoryRules';
import { patchRoomRoster } from './storage';

export async function updateCharacterInRoomRoster(
  charId: string,
  updater: (prev: CharacterProfile) => CharacterProfile
): Promise<CharacterProfile | null> {
  let updatedProfile: CharacterProfile | null = null;
  await patchRoomRoster((roster) => {
    const existing = roster.characters[charId];
    if (!existing) return null;
    const updated = updater(existing);
    updatedProfile = updated;
    return {
      ...roster,
      characters: {
        ...roster.characters,
        [charId]: updated,
      },
    };
  });
  return updatedProfile;
}

export async function transferInventoryItemBetweenChars(params: {
  fromCharId: string;
  toCharId: string;
  itemId: string;
  transferQty?: number;
}): Promise<{ itemName: string; movedQty: number } | null> {
  const { fromCharId, toCharId, itemId, transferQty = 1 } = params;
  if (fromCharId === toCharId) return null;

  let result: { itemName: string; movedQty: number } | null = null;
  await patchRoomRoster((roster) => {
    const fromChar = roster.characters[fromCharId];
    const toChar = roster.characters[toCharId];
    if (!fromChar || !toChar) return null;

    const fromInv = [...(fromChar.inventory ?? [])];
    const idx = fromInv.findIndex((it) => it.id === itemId);
    if (idx < 0) return null;

    const source = fromInv[idx];
    const movedQty = Math.max(1, Math.min(source.qty, Math.floor(transferQty)));

    if (source.qty <= movedQty) {
      fromInv.splice(idx, 1);
    } else {
      fromInv[idx] = { ...source, qty: source.qty - movedQty };
    }

    const toInv = [...(toChar.inventory ?? [])];
    const sameIdx = toInv.findIndex(
      (it) => it.name === source.name && it.category === source.category && !source.lightSpec
    );
    if (sameIdx >= 0) {
      toInv[sameIdx] = { ...toInv[sameIdx], qty: toInv[sameIdx].qty + movedQty };
    } else {
      const incoming: InventoryItem = {
        ...source,
        id: makeInventoryId('inv'),
        qty: movedQty,
        location: 'carried',
        concealed: false,
        bodySlot: '手持/接过',
      };
      toInv.push(incoming);
    }

    result = { itemName: source.name, movedQty };
    return {
      ...roster,
      characters: {
        ...roster.characters,
        [fromCharId]: { ...fromChar, inventory: fromInv },
        [toCharId]: { ...toChar, inventory: toInv },
      },
    };
  });

  return result;
}
