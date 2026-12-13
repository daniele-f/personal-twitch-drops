import { computed, inject, Injectable, signal } from '@angular/core';
import { ActiveDrop } from '../drops/active-drop';
import { PREFERENCES_STORAGE } from '../preferences/preferences-storage';
import { detectChanges, detectLiveStarts, DropChange, normalizeGameNameForComparison } from './change-detection';

export const DAILY_SNAPSHOTS_STORAGE_KEY = 'personal-twitch-drops.daily-snapshots.v1';
export const CHANGES_VIEWED_SIGNATURE_STORAGE_KEY = 'personal-twitch-drops.changes-viewed-signature.v1';

interface DatedDropSnapshot {
  readonly date: string;
  readonly observedAt?: number;
  readonly drops: readonly ActiveDrop[];
}

interface RenameOrigin {
  readonly id: string;
  readonly gameName: string;
}

interface CampaignDates {
  readonly added: number;
  readonly updated: number;
}

interface DailyDropSnapshots {
  readonly dates?: Record<string, CampaignDates>;
  readonly baseline: DatedDropSnapshot | null;
  readonly current: DatedDropSnapshot;
  readonly renameOrigins?: readonly RenameOrigin[];
  readonly nowLiveIds?: readonly string[];
}

@Injectable({ providedIn: 'root' })
export class ChangesStateService {
  private readonly storage = inject(PREFERENCES_STORAGE);
  readonly campaignDates = signal<ReadonlyMap<string, CampaignDates>>(new Map());
  readonly drops = signal<readonly ActiveDrop[]>([]);
  readonly changes = signal<readonly DropChange[]>([]);
  readonly changedSinceLastRefreshIds = signal<ReadonlySet<string>>(new Set());
  private readonly viewedChangesSignature = signal(this.readViewedChangesSignature());
  readonly hasUnseenChanges = computed(() => {
    const signature = this.changesSignature(this.changes());
    return signature !== '[]' && signature !== this.viewedChangesSignature();
  });
  private sessionSnapshots = this.readSnapshots();
  private storageOutOfSync = false;

  updateDrops(current: readonly ActiveDrop[]): void {
    const observedAt = Date.now();
    const date = this.localDateKey(new Date(observedAt));
    const saved = this.storageOutOfSync ? this.sessionSnapshots : this.readSnapshots() ?? this.sessionSnapshots;
    const baseline = saved?.current.date === date ? saved.baseline : saved?.current ?? null;
    const previousSameDayDrops = saved?.current.date === date ? saved.current.drops : null;

    // For games without a previous-day baseline, retain the first observed name
    // when a same-day rename occurs so the notification survives reloads.
    const baselineIds = new Set(baseline?.drops.map((drop) => drop.id));
    const renameOrigins = new Map((previousSameDayDrops ? saved?.renameOrigins ?? [] : [])
      .map((origin) => [origin.id, origin.gameName]));
    const previousById = new Map(previousSameDayDrops?.map((drop) => [drop.id, drop]));
    for (const drop of current) {
      const previous = previousById.get(drop.id);
      if (!baselineIds.has(drop.id) && previous && normalizeGameNameForComparison(previous.gameName) !== normalizeGameNameForComparison(drop.gameName) && !renameOrigins.has(drop.id)) {
        renameOrigins.set(drop.id, previous.gameName);
      }
    }
    const dailyChanges = baseline ? detectChanges(baseline.drops, current) : [];
    const sameDayRenames: DropChange[] = [];
    for (const drop of current) {
      const previousGameName = renameOrigins.get(drop.id);
      if (!baselineIds.has(drop.id) && previousGameName !== undefined && normalizeGameNameForComparison(previousGameName) !== normalizeGameNameForComparison(drop.gameName)) {
        sameDayRenames.push({ type: 'renamed', drop, previousGameName });
      }
    }
    // Compare consecutive observations for starts, even without a daily baseline.
    const retainedIds = new Set(previousSameDayDrops ? saved?.nowLiveIds : []);
    const nowLive = saved?.current.observedAt === undefined
      ? []
      : detectLiveStarts(saved.current.drops, current, saved.current.observedAt, observedAt, retainedIds);
    const changedIds = previousSameDayDrops ? this.changedDropIds(previousSameDayDrops, current) : new Set<string>();
    for (const { drop } of nowLive) {
      if (previousSameDayDrops && !retainedIds.has(drop.id)) changedIds.add(drop.id);
    }
    this.changes.set([...dailyChanges, ...sameDayRenames, ...nowLive]);
    this.changedSinceLastRefreshIds.set(changedIds);
    const previous = new Map(saved?.current.drops.map(drop => [drop.id, drop]));
    const updates = previousSameDayDrops ? changedIds : this.changedDropIds(saved?.current.drops ?? [], current);
    const dates = new Map<string, CampaignDates>();
    for (const drop of current) {
      const earlier = previous.get(drop.id);
      const prior = saved?.dates?.[drop.id];
      const sameCampaign = earlier && earlier.startsAt === drop.startsAt;
      const added = sameCampaign ? (prior?.added ?? saved?.current.observedAt ?? observedAt) : observedAt;
      const changed = !sameCampaign || updates.has(drop.id) || earlier.endsAt !== drop.endsAt
        || earlier.rewardCount !== drop.rewardCount || nowLive.some(change => change.drop.id === drop.id && !retainedIds.has(drop.id));
      dates.set(drop.id, { added, updated: changed ? observedAt : prior?.updated ?? added });
    }
    this.campaignDates.set(dates);
    this.drops.set(current);
    this.persistSnapshots({
      dates: Object.fromEntries(dates),
      baseline,
      current: { date, observedAt, drops: current },
      ...(nowLive.length ? { nowLiveIds: nowLive.map(({ drop }) => drop.id) } : {}),
      ...(renameOrigins.size ? { renameOrigins: [...renameOrigins].map(([id, gameName]) => ({ id, gameName })) } : {}),
    });
  }

  seed(previous: readonly ActiveDrop[], current: readonly ActiveDrop[]): readonly DropChange[] {
    this.changes.set(detectChanges(previous, current));
    this.changedSinceLastRefreshIds.set(new Set());
    this.drops.set(current);
    return this.changes();
  }

  clear(): readonly DropChange[] { this.drops.set([]); this.changes.set([]); this.changedSinceLastRefreshIds.set(new Set()); return this.changes(); }

  clearChangedSinceLastRefresh(): void { this.changedSinceLastRefreshIds.set(new Set()); }

  markChangesViewed(): void {
    const signature = this.changesSignature(this.changes());
    this.viewedChangesSignature.set(signature);
    if (!this.storage) return;
    try { this.storage.setItem(CHANGES_VIEWED_SIGNATURE_STORAGE_KEY, signature); } catch { /* Session state remains current. */ }
  }

  private readSnapshots(): DailyDropSnapshots | null {
    if (!this.storage) return null;

    try {
      const raw = this.storage.getItem(DAILY_SNAPSHOTS_STORAGE_KEY);
      if (raw === null) return null;
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;

      const { baseline, current, renameOrigins, nowLiveIds } = parsed as Record<string, unknown>;
      if (!this.isSnapshot(current) || (baseline !== null && !this.isSnapshot(baseline))) return null;
      if (renameOrigins !== undefined && (!Array.isArray(renameOrigins) || !renameOrigins.every((origin) => this.isRenameOrigin(origin)))) return null;
      if (nowLiveIds !== undefined && (!Array.isArray(nowLiveIds) || !nowLiveIds.every((id) => typeof id === 'string'))) return null;
      const dates = Object.fromEntries(Object.entries((parsed as DailyDropSnapshots).dates ?? {})
        .filter(([, value]) => Number.isFinite(value?.added) && Number.isFinite(value?.updated)));
      return { baseline, current, renameOrigins, nowLiveIds, dates };
    } catch {
      return null;
    }
  }

  private readViewedChangesSignature(): string | null {
    if (!this.storage) return null;
    try {
      return this.storage.getItem(CHANGES_VIEWED_SIGNATURE_STORAGE_KEY);
    } catch {
      return null;
    }
  }

  private changesSignature(changes: readonly DropChange[]): string {
    return JSON.stringify(changes
      .map((change) => {
        const key = { type: change.type, id: change.drop.id };
        switch (change.type) {
          case 'updated': return { ...key, addedRewards: change.addedRewards, removedRewards: change.removedRewards };
          case 'renamed': return { ...key, previousGameName: normalizeGameNameForComparison(change.previousGameName), gameName: normalizeGameNameForComparison(change.drop.gameName) };
          case 'nowLive': return { ...key, start: Date.parse(change.drop.startsAt!) };
          default: return key;
        }
      })
      .sort((left, right) => left.id.localeCompare(right.id) || left.type.localeCompare(right.type)));
  }

  private changedDropIds(previous: readonly ActiveDrop[], current: readonly ActiveDrop[]): Set<string> {
    return new Set(detectChanges(previous, current).map((change) => change.drop.id));
  }

  private persistSnapshots(snapshots: DailyDropSnapshots): void {
    this.sessionSnapshots = snapshots;
    if (!this.storage) return;
    try {
      this.storage.setItem(DAILY_SNAPSHOTS_STORAGE_KEY, JSON.stringify(snapshots));
      this.storageOutOfSync = false;
    } catch {
      this.storageOutOfSync = true;
      // Change detection remains available for this browser session.
    }
  }

  private isRenameOrigin(value: unknown): value is RenameOrigin {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const { id, gameName } = value as Record<string, unknown>;
    return typeof id === 'string' && !!id && typeof gameName === 'string' && !!gameName;
  }

  private isSnapshot(value: unknown): value is DatedDropSnapshot {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const { date, drops, observedAt } = value as Record<string, unknown>;
    if (observedAt !== undefined && !Number.isFinite(observedAt)) return false;
    return typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && Array.isArray(drops) && drops.every((drop) => this.isActiveDrop(drop));
  }

  private isActiveDrop(value: unknown): value is ActiveDrop {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const { id, gameName, rewardCount, rewards, endsAt, imageUrl } = value as Record<string, unknown>;
    return typeof id === 'string' && !!id
      && typeof gameName === 'string' && !!gameName
      && typeof rewardCount === 'number' && Number.isFinite(rewardCount)
      && (rewards === undefined || (Array.isArray(rewards) && rewards.every((reward) => typeof reward === 'string')))
      && typeof endsAt === 'string'
      && (imageUrl === undefined || typeof imageUrl === 'string');
  }

  private localDateKey(date: Date): string {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
}
