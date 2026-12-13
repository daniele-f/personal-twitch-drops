import { TestBed } from '@angular/core/testing';
import { ActiveDrop } from '../drops/active-drop';
import { PREFERENCES_STORAGE } from '../preferences/preferences-storage';
import { ChangesStateService, CHANGES_VIEWED_SIGNATURE_STORAGE_KEY, DAILY_SNAPSHOTS_STORAGE_KEY } from './changes-state.service';

const first: ActiveDrop = { id: '/game/no-mans-sky', gameName: 'No Man\'s Sky', rewardCount: 1, rewards: ['Atlas'], endsAt: '2026-09-23T00:00:00.000Z' };
const second: ActiveDrop = { id: '/game/no-mans-sky', gameName: 'No Man\'s Sky', rewardCount: 1, rewards: ['Nebula'], endsAt: '2026-09-23T00:00:00.000Z' };
const third: ActiveDrop = { id: '/game/no-mans-sky', gameName: 'No Man\'s Sky', rewardCount: 2, rewards: ['Nebula', 'Starship'], endsAt: '2026-09-23T00:00:00.000Z' };

function createStorage(initialValues: Record<string, string> = {}): Storage {
  const values = new Map(Object.entries(initialValues));
  return {
    get length() { return values.size; },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => values.delete(key),
    setItem: (key, value) => values.set(key, value),
  };
}

describe('ChangesStateService', () => {
  function configure(storage: Storage | null): ChangesStateService {
    TestBed.configureTestingModule({ providers: [{ provide: PREFERENCES_STORAGE, useValue: storage }] });
    return TestBed.inject(ChangesStateService);
  }

  beforeEach(() => vi.useFakeTimers());

  afterEach(() => {
    vi.useRealTimers();
    TestBed.resetTestingModule();
  });

  it('does not mark the first loaded snapshot as new', () => {
    vi.setSystemTime(new Date('2026-09-23T10:00:00'));
    const service = configure(createStorage());

    service.updateDrops([first]);

    expect(service.changes()).toEqual([]);
  });

  it('compares a new day with the final snapshot from the previous day', () => {
    const storage = createStorage();
    vi.setSystemTime(new Date('2026-09-22T10:00:00'));
    configure(storage).updateDrops([first]);

    TestBed.resetTestingModule();
    vi.setSystemTime(new Date('2026-09-23T10:00:00'));
    const service = configure(storage);
    service.updateDrops([second]);

    expect(service.changes()).toEqual([{ type: 'updated', drop: second, addedRewards: ['Nebula'], removedRewards: ['Atlas'] }]);
  });

  it('keeps comparing with yesterday after same-day reloads while updating today', () => {
    const storage = createStorage();
    vi.setSystemTime(new Date('2026-09-22T10:00:00'));
    configure(storage).updateDrops([first]);

    TestBed.resetTestingModule();
    vi.setSystemTime(new Date('2026-09-23T09:00:00'));
    configure(storage).updateDrops([second]);

    TestBed.resetTestingModule();
    vi.setSystemTime(new Date('2026-09-23T18:00:00'));
    const reloaded = configure(storage);
    reloaded.updateDrops([third]);

    expect(reloaded.changes()).toEqual([{ type: 'updated', drop: third, addedRewards: ['Nebula', 'Starship'], removedRewards: ['Atlas'] }]);

    TestBed.resetTestingModule();
    vi.setSystemTime(new Date('2026-09-24T09:00:00'));
    const tomorrow = configure(storage);
    tomorrow.updateDrops([third]);

    expect(tomorrow.changes()).toEqual([]);
  });

  it('stores the latest successful load as today\'s rolling snapshot', () => {
    const storage = createStorage();
    vi.setSystemTime(new Date('2026-09-23T09:00:00'));
    const service = configure(storage);

    service.updateDrops([first]);
    service.updateDrops([second]);

    expect(JSON.parse(storage.getItem(DAILY_SNAPSHOTS_STORAGE_KEY) ?? '')).toEqual({
      dates: { [first.id]: { added: Date.now(), updated: Date.now() } },
      baseline: null,
      current: { date: '2026-09-23', observedAt: Date.now(), drops: [second] },
    });
  });

  it('keeps first sighting and last change across reloads and unchanged days', () => {
    const storage = createStorage();
    const service = configure(storage);
    const added = Date.now();
    service.updateDrops([first]);
    vi.advanceTimersByTime(1000);
    service.updateDrops([second]);
    const updated = Date.now();
    TestBed.resetTestingModule();
    vi.advanceTimersByTime(86400000);
    const restored = configure(storage);
    restored.updateDrops([second]);
    expect(restored.campaignDates().get(first.id)).toEqual({ added, updated });
    restored.updateDrops([{ ...second, startsAt: new Date().toISOString() }]);
    expect(restored.campaignDates().get(first.id)).toEqual({ added: Date.now(), updated: Date.now() });
  });

  describe('Now live', () => {
    const campaign = { ...first, startsAt: '2026-09-22T18:00:00', endsAt: '2026-09-25T18:00:00' };
    const live = { type: 'nowLive', drop: campaign };

    beforeEach(() => vi.setSystemTime(new Date('2026-09-22T17:59:00')));

    it('reports the exact start on the first day and keeps one viewed entry through refresh and reload', () => {
      const storage = createStorage();
      const service = configure(storage);
      service.updateDrops([campaign]);
      vi.setSystemTime(new Date(campaign.startsAt));
      service.updateDrops([campaign]);
      expect(service.changes()).toEqual([live]);
      expect(service.changedSinceLastRefreshIds()).toEqual(new Set([campaign.id]));
      expect(service.hasUnseenChanges()).toBe(true);

      service.markChangesViewed();
      vi.setSystemTime(new Date('2026-09-22T18:01:00'));
      service.updateDrops([campaign]);
      expect(service.changes()).toEqual([live]);
      expect(service.changedSinceLastRefreshIds().size).toBe(0);
      expect(service.hasUnseenChanges()).toBe(false);

      TestBed.resetTestingModule();
      const reloaded = configure(storage);
      reloaded.updateDrops([campaign]);
      expect(reloaded.changes()).toEqual([live]);
      expect(reloaded.hasUnseenChanges()).toBe(false);
      vi.setSystemTime(new Date('2026-09-23T09:00:00'));
      reloaded.updateDrops([campaign]);
      expect(reloaded.changes()).toEqual([]);
    });

    it('detects an overnight start on reload and drops the entry at the end', () => {
      const storage = createStorage();
      configure(storage).updateDrops([campaign]);
      TestBed.resetTestingModule();
      vi.setSystemTime(new Date('2026-09-23T09:00:00'));
      const service = configure(storage);
      service.updateDrops([campaign]);
      expect(service.changes()).toEqual([live]);
      service.updateDrops([{ ...campaign, endsAt: '2026-09-23T09:00:00' }]);
      expect(service.changes()).toEqual([]);
      service.updateDrops([]);
      expect(service.changes()).toEqual([{ type: 'ended', drop: campaign }]);
    });

    it('keeps new entries separate and only announces a start observed while upcoming', () => {
      const service = configure(createStorage());
      vi.setSystemTime(new Date('2026-09-21T17:59:00'));
      service.updateDrops([]);
      vi.setSystemTime(new Date('2026-09-22T17:59:00'));
      service.updateDrops([campaign]);
      service.markChangesViewed();
      vi.setSystemTime(new Date(campaign.startsAt));
      const alreadyLive = { ...campaign, id: '/game/other' };
      service.updateDrops([campaign, alreadyLive]);
      expect(service.changes()).toEqual([
        { type: 'new', drop: campaign }, { type: 'new', drop: alreadyLive }, live,
      ]);
      expect(service.hasUnseenChanges()).toBe(true);
    });

    it.each([
      ['already live', { startsAt: '2026-09-22T17:59:00' }],
      ['still upcoming', { startsAt: '2026-09-22T18:01:00' }],
      ['ended', { endsAt: '2026-09-22T18:00:00' }],
      ['missing start', { startsAt: undefined }],
      ['invalid start', { startsAt: 'invalid' }],
    ] as const)('skips campaigns with %s', (_, fields) => {
      const service = configure(null);
      const drop = { ...campaign, ...fields };
      service.updateDrops([drop]);
      vi.setSystemTime(new Date(campaign.startsAt));
      service.updateDrops([drop]);
      expect(service.changes()).toEqual([]);
      expect(service.changedSinceLastRefreshIds().size).toBe(0);
    });

    it('does not transfer a viewed start to a different campaign under the same game ID', () => {
      const service = configure(createStorage());
      service.updateDrops([campaign]);
      vi.setSystemTime(new Date(campaign.startsAt));
      service.updateDrops([campaign]);
      service.markChangesViewed();
      vi.setSystemTime(new Date('2026-09-22T18:05:00'));
      service.updateDrops([{ ...campaign, startsAt: '2026-09-22T18:03:00' }]);
      expect(service.changes()).toEqual([]);

      const next = { ...campaign, startsAt: '2026-09-22T19:00:00' };
      service.updateDrops([next]);
      vi.setSystemTime(new Date(next.startsAt));
      service.updateDrops([next]);
      expect(service.changes()).toEqual([{ type: 'nowLive', drop: next }]);
      expect(service.hasUnseenChanges()).toBe(true);
    });

    it('does not infer an observation time from a legacy date-only snapshot', () => {
      const service = configure(createStorage({
        [DAILY_SNAPSHOTS_STORAGE_KEY]: JSON.stringify({ baseline: null, current: { date: '2026-09-22', drops: [campaign] } }),
      }));
      vi.setSystemTime(new Date(campaign.startsAt));
      service.updateDrops([campaign]);
      expect(service.changes()).toEqual([]);
    });
  });

  it('ignores malformed saved snapshots', () => {
    vi.setSystemTime(new Date('2026-09-23T10:00:00'));
    const service = configure(createStorage({ [DAILY_SNAPSHOTS_STORAGE_KEY]: '{"current":"broken"}' }));

    service.updateDrops([first]);

    expect(service.changes()).toEqual([]);
  });

  it('keeps session-only snapshots when browser storage is unavailable', () => {
    vi.setSystemTime(new Date('2026-09-22T10:00:00'));
    const service = configure(null);
    service.updateDrops([first]);

    vi.setSystemTime(new Date('2026-09-23T10:00:00'));
    service.updateDrops([second]);

    expect(service.changes()).toEqual([{ type: 'updated', drop: second, addedRewards: ['Nebula'], removedRewards: ['Atlas'] }]);
  });

  it('prefers fresher session snapshots after browser storage rejects a write', () => {
    const storage = createStorage({
      [DAILY_SNAPSHOTS_STORAGE_KEY]: JSON.stringify({ baseline: null, current: { date: '2026-09-21', drops: [first] } }),
    });
    storage.setItem = () => { throw new Error('Storage quota exceeded'); };
    const service = configure(storage);

    vi.setSystemTime(new Date('2026-09-22T10:00:00'));
    service.updateDrops([second]);
    vi.setSystemTime(new Date('2026-09-23T10:00:00'));
    service.updateDrops([third]);

    expect(service.changes()).toEqual([{ type: 'updated', drop: third, addedRewards: ['Starship'], removedRewards: [] }]);
  });

  it('seeds a comparison for developer scenarios', () => {
    const service = configure(createStorage());

    const changes = service.seed([first], [second]);

    expect(service.drops()).toEqual([second]);
    expect(changes).toEqual([{ type: 'updated', drop: second, addedRewards: ['Nebula'], removedRewards: ['Atlas'] }]);
  });

  it('marks only games added since the preceding refresh on the same day', () => {
    const added: ActiveDrop = { id: '/game/astroneer', gameName: 'ASTRONEER', rewardCount: 1, rewards: ['Suit'], endsAt: '2026-09-24T00:00:00.000Z' };
    const storage = createStorage();
    vi.setSystemTime(new Date('2026-09-22T10:00:00'));
    configure(storage).updateDrops([first]);

    TestBed.resetTestingModule();
    vi.setSystemTime(new Date('2026-09-23T09:00:00'));
    const service = configure(storage);
    service.updateDrops([first]);
    service.updateDrops([first, added]);

    expect(service.changedSinceLastRefreshIds()).toEqual(new Set([added.id]));

    service.updateDrops([first, added]);
    expect(service.changes().map((change) => change.drop.id)).toContain(added.id);
    expect(service.changedSinceLastRefreshIds()).toEqual(new Set());
  });

  it('persists that today’s changes have been viewed', () => {
    const storage = createStorage();
    vi.setSystemTime(new Date('2026-09-23T10:00:00'));
    const service = configure(storage);
    service.seed([], [first]);

    expect(service.hasUnseenChanges()).toBe(true);
    service.markChangesViewed();
    expect(service.hasUnseenChanges()).toBe(false);
    expect(storage.getItem(CHANGES_VIEWED_SIGNATURE_STORAGE_KEY)).toBeTruthy();

    TestBed.resetTestingModule();
    const reloaded = configure(storage);
    reloaded.seed([], [first]);
    expect(reloaded.hasUnseenChanges()).toBe(false);
  });

  it('marks a change set as unseen again when a later refresh changes it', () => {
    vi.setSystemTime(new Date('2026-09-23T10:00:00'));
    const service = configure(createStorage());
    service.seed([], [first]);
    service.markChangesViewed();

    service.seed([first], [second]);

    expect(service.hasUnseenChanges()).toBe(true);
  });

  it('notifies about renames and changes the viewed signature when a game is renamed again', () => {
    const renamed = { ...first, gameName: 'New Name' };
    const renamedAgain = { ...first, gameName: 'Another Name' };
    const service = configure(createStorage());
    service.seed([first], [renamed]);
    expect(service.hasUnseenChanges()).toBe(true);
    service.markChangesViewed();
    service.seed([first], [renamed]);
    expect(service.hasUnseenChanges()).toBe(false);
    service.seed([first], [renamedAgain]);
    expect(service.hasUnseenChanges()).toBe(true);
  });

  it('ignores same-day capitalization changes without a previous-day baseline', () => {
    vi.setSystemTime(new Date('2026-09-23T09:00:00'));
    const service = configure(createStorage());
    const uppercase = { ...first, gameName: first.gameName.toUpperCase() };
    service.updateDrops([first]);
    service.updateDrops([uppercase]);
    expect(service.drops()).toEqual([uppercase]);
    expect(service.changes()).toEqual([]);
    expect(service.changedSinceLastRefreshIds().size).toBe(0);
    expect(service.hasUnseenChanges()).toBe(false);
  });

  it('ignores capitalization changes to an already viewed same-day rename across reloads', () => {
    const storage = createStorage();
    const renamed = { ...first, gameName: 'New Name' };
    const uppercase = { ...renamed, gameName: 'NEW NAME' };
    vi.setSystemTime(new Date('2026-09-23T09:00:00'));
    const service = configure(storage);
    service.updateDrops([first]);
    service.updateDrops([renamed]);
    service.markChangesViewed();

    TestBed.resetTestingModule();
    const reloaded = configure(storage);
    reloaded.updateDrops([uppercase]);
    expect(reloaded.changes()).toEqual([{ type: 'renamed', drop: uppercase, previousGameName: first.gameName }]);
    expect(reloaded.changedSinceLastRefreshIds().size).toBe(0);
    expect(reloaded.hasUnseenChanges()).toBe(false);

    reloaded.updateDrops([{ ...first, gameName: first.gameName.toUpperCase() }]);
    expect(reloaded.changes()).toEqual([]);
    expect(reloaded.hasUnseenChanges()).toBe(false);
  });

  it('retains first-day same-day renames across reloads and clears them the next day', () => {
    const storage = createStorage();
    const renamed = { ...first, gameName: 'New Name' };
    vi.setSystemTime(new Date('2026-09-23T09:00:00'));
    const service = configure(storage);
    service.updateDrops([first]);
    service.updateDrops([renamed]);
    expect(service.changes()).toEqual([{ type: 'renamed', drop: renamed, previousGameName: first.gameName }]);
    expect(service.changedSinceLastRefreshIds()).toEqual(new Set([first.id]));
    service.markChangesViewed();

    TestBed.resetTestingModule();
    const reloaded = configure(storage);
    reloaded.updateDrops([renamed]);
    expect(reloaded.changes()).toEqual([{ type: 'renamed', drop: renamed, previousGameName: first.gameName }]);
    expect(reloaded.hasUnseenChanges()).toBe(false);

    vi.setSystemTime(new Date('2026-09-24T09:00:00'));
    reloaded.updateDrops([renamed]);
    expect(reloaded.changes()).toEqual([]);
  });

  it('retains renames for games newly added during the day', () => {
    const storage = createStorage();
    const renamed = { ...first, gameName: 'New Name' };
    vi.setSystemTime(new Date('2026-09-22T09:00:00'));
    const service = configure(storage);
    service.updateDrops([]);
    vi.setSystemTime(new Date('2026-09-23T09:00:00'));
    service.updateDrops([first]);
    service.updateDrops([renamed]);
    expect(service.changes()).toEqual([
      { type: 'new', drop: renamed },
      { type: 'renamed', drop: renamed, previousGameName: first.gameName },
    ]);
  });

  it('returns an empty change list when a developer scenario is cleared', () => {
    const service = configure(createStorage());
    service.seed([first], [second]);

    expect(service.clear()).toEqual([]);
  });
});
