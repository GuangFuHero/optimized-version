// SPDX-License-Identifier: GPL-3.0-only
import { describe, expect, it } from 'vitest';

import type { FilledAddress } from '../address-lookup';
import {
  clearAllHelpRequestDrafts,
  clearHelpRequestDraft,
  helpRequestDraftKey,
  holdHelpRequestDraft,
  readHelpRequestDraft,
  writeHelpRequestDraft,
  type DraftStorage,
} from './help-request-draft';
import {
  emptyHelpRequestForm,
  type HelpRequestForm,
  type PickedPoint,
} from './help-request-form';

/** sessionStorage as far as the draft uses it. */
function memoryStorage(): DraftStorage &
  Pick<Storage, 'length' | 'key'> & { items: Map<string, string> } {
  const items = new Map<string, string>();

  return {
    items,
    get length() {
      return items.size;
    },
    key: (index) => [...items.keys()][index] ?? null,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => {
      items.set(key, value);
    },
    removeItem: (key) => {
      items.delete(key);
    },
  };
}

/** One that refuses everything, as a private window or a full quota can. */
const brokenStorage: DraftStorage & Pick<Storage, 'length' | 'key'> = {
  get length(): number {
    throw new Error('SecurityError');
  },
  key: () => {
    throw new Error('SecurityError');
  },
  getItem: () => {
    throw new Error('SecurityError');
  },
  setItem: () => {
    throw new Error('QuotaExceededError');
  },
  removeItem: () => {
    throw new Error('SecurityError');
  },
};

const point = (source: PickedPoint['source']): PickedPoint => ({
  lat: 23.67215,
  lng: 121.42339,
  source,
});

function filledForm(): HelpRequestForm {
  return {
    ...emptyHelpRequestForm(point('manual')),
    title: '一樓客廳積泥',
    address: '光復鄉中正路 1 號',
    floor: '1',
    contactName: '王小明',
    contactPhone: '0912345678',
    needs: [
      { need: 'cleanup', name: '清淤人力', quantity: '3' },
      { need: 'supplies', name: '', quantity: '' },
    ],
    description: '巷口很窄',
    photoUrls: ['https://i.duk.tw/a.jpg'],
  };
}

const looked = (from: FilledAddress['from']): FilledAddress => ({
  fullAddress: '花蓮縣光復鄉大進村3鄰糖廠街19號',
  token: 'token-19',
  lat: 23.658676,
  lng: 121.420631,
  from,
});

/** A form opened at a point, with the pin's 門牌 filled in and nothing else done. */
function lookedUpForm(from: FilledAddress['from']): HelpRequestForm {
  return {
    ...emptyHelpRequestForm(point('gps')),
    address: looked(from).fullAddress,
    addressFilled: looked(from),
  };
}

describe('help request draft', () => {
  it('keeps a filled-in form for the person who filled it, and no one else', () => {
    const storage = memoryStorage();

    writeHelpRequestDraft(storage, 'user-1', filledForm());

    expect(readHelpRequestDraft(storage, 'user-1')).toEqual(filledForm());
    expect(readHelpRequestDraft(storage, 'user-2')).toBeNull();
    expect([...storage.items.keys()]).toEqual([helpRequestDraftKey('user-1')]);
  });

  it('keeps nothing for a form only opened, or holding only the point it was opened at', () => {
    const storage = memoryStorage();

    writeHelpRequestDraft(storage, 'user-1', emptyHelpRequestForm());
    writeHelpRequestDraft(
      storage,
      'user-1',
      emptyHelpRequestForm(point('seed')),
    );
    writeHelpRequestDraft(
      storage,
      'user-1',
      emptyHelpRequestForm(point('gps')),
    );

    expect(storage.items.size).toBe(0);
  });

  it("keeps nothing for a form holding only the pin's 門牌, filled in for it", () => {
    const storage = memoryStorage();

    writeHelpRequestDraft(storage, 'user-1', lookedUpForm('pin'));

    expect(storage.items.size).toBe(0);
  });

  it('keeps an address filled in by hand: changed from the lookup, or typed and checked', () => {
    const forms: HelpRequestForm[] = [
      { ...lookedUpForm('pin'), address: '糖廠街19號' },
      lookedUpForm('typed'),
    ];

    for (const form of forms) {
      const storage = memoryStorage();

      writeHelpRequestDraft(storage, 'user-1', form);

      expect(readHelpRequestDraft(storage, 'user-1')).toEqual(form);
    }
  });

  it("keeps the lookup's token with a draft, so an untouched address still goes with it", () => {
    const storage = memoryStorage();
    const form = { ...lookedUpForm('pin'), title: '一樓客廳積泥' };

    writeHelpRequestDraft(storage, 'user-1', form);

    expect(readHelpRequestDraft(storage, 'user-1')?.addressFilled).toEqual(
      looked('pin'),
    );
  });

  it('keeps a line taken back with 改回你打的, so it is not checked again once reopened', () => {
    const storage = memoryStorage();
    const form = {
      ...filledForm(),
      address: '糖廠街19號',
      addressKept: '糖廠街19號',
    };

    writeHelpRequestDraft(storage, 'user-1', form);

    expect(readHelpRequestDraft(storage, 'user-1')).toEqual(form);
  });

  it('reads a draft kept before addresses were looked up as one with none', () => {
    const storage = memoryStorage();
    const older: Partial<HelpRequestForm> = filledForm();

    delete older.addressFilled;
    delete older.addressKept;

    storage.setItem(
      helpRequestDraftKey('user-1'),
      JSON.stringify({ v: 1, form: older }),
    );

    expect(readHelpRequestDraft(storage, 'user-1')).toEqual(filledForm());
  });

  it('brings back the building a request was filed in, so it is reopened there', () => {
    const storage = memoryStorage();
    const form = {
      ...emptyHelpRequestForm(point('seed'), {
        buildingUuid: 'building-1',
        address: '花蓮縣光復鄉中正路二段61號',
        floor: '3F',
      }),
      title: '三樓有人受困',
      room: '閱覽室',
    };

    writeHelpRequestDraft(storage, 'user-1', form);

    expect(readHelpRequestDraft(storage, 'user-1')).toEqual(form);
    expect(readHelpRequestDraft(storage, 'user-1')?.building).toBe(
      'building-1',
    );
  });

  it('reads a draft without a building, or with one of another shape, as filed at its point', () => {
    const storage = memoryStorage();
    const older: Partial<HelpRequestForm> = filledForm();

    delete older.building;

    for (const form of [older, { ...filledForm(), building: 3 }]) {
      storage.setItem(
        helpRequestDraftKey('user-1'),
        JSON.stringify({ v: 1, form }),
      );

      expect(readHelpRequestDraft(storage, 'user-1')).toEqual(filledForm());
    }
  });

  it('drops a lookup of another shape rather than the whole draft: the address is still there', () => {
    const storage = memoryStorage();

    storage.setItem(
      helpRequestDraftKey('user-1'),
      JSON.stringify({
        v: 1,
        form: {
          ...filledForm(),
          addressFilled: { ...looked('pin'), token: 3 },
          addressKept: 3,
        },
      }),
    );

    expect(readHelpRequestDraft(storage, 'user-1')).toEqual(filledForm());
  });

  it('keeps a form with one thing done by hand: a field, a need, a photo or a pin', () => {
    const empty = emptyHelpRequestForm();
    const forms: HelpRequestForm[] = [
      { ...empty, contactPhone: '0912345678' },
      { ...empty, needs: [{ need: 'care', name: '', quantity: '' }] },
      { ...empty, photoUrls: ['https://i.duk.tw/a.jpg'] },
      { ...empty, landmark: point('manual') },
      {
        ...empty,
        address: '花蓮縣光復鄉中山路100號',
        landmark: point('address'),
      },
    ];

    for (const form of forms) {
      const storage = memoryStorage();

      writeHelpRequestDraft(storage, 'user-1', form);

      expect(readHelpRequestDraft(storage, 'user-1')).toEqual(form);
    }
  });

  it('drops the draft once the form is blank again, and when cleared', () => {
    const storage = memoryStorage();

    writeHelpRequestDraft(storage, 'user-1', filledForm());
    writeHelpRequestDraft(
      storage,
      'user-1',
      emptyHelpRequestForm(point('gps')),
    );
    expect(readHelpRequestDraft(storage, 'user-1')).toBeNull();

    writeHelpRequestDraft(storage, 'user-1', filledForm());
    clearHelpRequestDraft(storage, 'user-1');
    expect(storage.items.size).toBe(0);
  });

  it("clears every account's draft in the tab at once, and nothing else kept there", () => {
    const storage = memoryStorage();

    writeHelpRequestDraft(storage, 'user-1', filledForm());
    writeHelpRequestDraft(storage, 'user-2', filledForm());
    writeHelpRequestDraft(storage, 'user-3', filledForm());
    storage.setItem('wg.sessionExpired', '1');

    clearAllHelpRequestDrafts(storage);

    expect([...storage.items.keys()]).toEqual(['wg.sessionExpired']);
  });

  it('reads a broken draft, one from another version, or one of another shape as none', () => {
    const storage = memoryStorage();
    const key = helpRequestDraftKey('user-1');
    const stored = (value: unknown) => {
      storage.setItem(key, JSON.stringify(value));
      return readHelpRequestDraft(storage, 'user-1');
    };
    const form = filledForm();

    storage.setItem(key, '{not json');
    expect(readHelpRequestDraft(storage, 'user-1')).toBeNull();

    expect(stored({ v: 2, form })).toBeNull();
    expect(stored(form)).toBeNull();
    expect(
      stored({ v: 1, form: { ...form, photoUrls: undefined } }),
    ).toBeNull();
    expect(stored({ v: 1, form: { ...form, title: 3 } })).toBeNull();
    expect(stored({ v: 1, form: { ...form, needs: [] } })).toBeNull();
    expect(
      stored({
        v: 1,
        form: { ...form, needs: [{ need: 'flying', name: '', quantity: '' }] },
      }),
    ).toBeNull();
    expect(
      stored({ v: 1, form: { ...form, landmark: { lat: '23', lng: 121 } } }),
    ).toBeNull();

    expect(stored({ v: 1, form })).toEqual(form);
  });

  it('never throws when the storage does, or when there is none', () => {
    expect(() => {
      writeHelpRequestDraft(brokenStorage, 'user-1', filledForm());
      clearHelpRequestDraft(brokenStorage, 'user-1');
      clearAllHelpRequestDrafts(brokenStorage);
    }).not.toThrow();
    expect(readHelpRequestDraft(brokenStorage, 'user-1')).toBeNull();

    expect(() => {
      writeHelpRequestDraft(null, 'user-1', filledForm());
      clearHelpRequestDraft(null, 'user-1');
      clearAllHelpRequestDrafts(null);
    }).not.toThrow();
    expect(readHelpRequestDraft(null, 'user-1')).toBeNull();
  });
});

describe('holdHelpRequestDraft', () => {
  /** A tab holding the draft of an earlier opening. */
  function keptStorage() {
    const storage = memoryStorage();

    writeHelpRequestDraft(storage, 'user-1', filledForm());

    return storage;
  }

  const typedAtPoint = (): HelpRequestForm => ({
    ...emptyHelpRequestForm(point('seed')),
    title: '路口淹水',
  });

  it('brings the draft back from 請求協助, and keeps the form from then on, blank or not', () => {
    const storage = keptStorage();
    const hold = holdHelpRequestDraft(true);

    expect(hold.read(storage, 'user-1')).toEqual(filledForm());

    hold.write(storage, 'user-1', { ...filledForm(), title: '二樓也積泥' });
    expect(readHelpRequestDraft(storage, 'user-1')?.title).toBe('二樓也積泥');

    hold.write(storage, 'user-1', emptyHelpRequestForm());
    expect(storage.items.size).toBe(0);
  });

  it('lets 取消 drop the draft it brought back', () => {
    const storage = keptStorage();

    holdHelpRequestDraft(true).discard(storage, 'user-1');

    expect(storage.items.size).toBe(0);
  });

  it("does not bring it back at a point on the map, and leaves it be while nothing is done: the point, the pin's 門牌 and 取消 included", () => {
    const storage = keptStorage();
    const hold = holdHelpRequestDraft(false);

    expect(hold.read(storage, 'user-1')).toBeNull();

    hold.write(storage, 'user-1', emptyHelpRequestForm(point('seed')));
    hold.write(storage, 'user-1', {
      ...lookedUpForm('pin'),
      landmark: point('seed'),
    });
    hold.discard(storage, 'user-1');

    expect(readHelpRequestDraft(storage, 'user-1')).toEqual(filledForm());
  });

  it('takes the draft over once something is done at the point, and drops it when blank again', () => {
    const storage = keptStorage();
    const hold = holdHelpRequestDraft(false);

    hold.write(storage, 'user-1', typedAtPoint());
    expect(readHelpRequestDraft(storage, 'user-1')).toEqual(typedAtPoint());

    hold.write(storage, 'user-1', emptyHelpRequestForm(point('seed')));
    expect(storage.items.size).toBe(0);
  });

  it('lets 取消 drop it once something was done at the point', () => {
    const storage = keptStorage();
    const hold = holdHelpRequestDraft(false);

    hold.write(storage, 'user-1', typedAtPoint());
    hold.discard(storage, 'user-1');

    expect(storage.items.size).toBe(0);
  });
});
