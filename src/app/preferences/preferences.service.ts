import { Injectable, computed, inject, signal } from '@angular/core';
import { BlacklistEntry } from './blacklist-entry';
import { BLACKLIST_ENTRIES_STORAGE_KEY, DISPLAY_PREFERENCES_STORAGE_KEY, FAVORITE_IDS_STORAGE_KEY, FAVORITE_NAMES_STORAGE_KEY, FAVORITE_OLD_NAMES_STORAGE_KEY, PREFERENCES_STORAGE, SETTINGS_UPDATED_AT_STORAGE_KEY, THEME_COLOR_STORAGE_KEY } from './preferences-storage';
import { PreferenceNotificationKind, PreferenceNotificationsService } from './preference-notifications.service';
import type { TrackerFavorite, TrackerIgnoredGame, TrackerSettings } from '../account/tracker-sync.models';
import { TrackerMutationDispatcherService } from '../account/tracker-mutation-dispatcher.service';
import { previousGameNames } from './previous-game-names';

export type ThemeColor = 'twitch-purple' | 'electric-blue' | 'neon-rose' | 'emerald-glow' | 'golden-amber';
export interface ThemeColorOption { readonly id: ThemeColor; readonly label: string; readonly accent: string; readonly hover: string; readonly text: string; readonly action: string; readonly actionHover: string; readonly foreground: string; readonly soft: string; }
const THEME_COLOR_OPTIONS: readonly ThemeColorOption[] = [
  { id: 'twitch-purple', label: 'Twitch Purple', accent: '#9147ff', hover: '#a970ff', text: '#c8a7ff', action: '#9147ff', actionHover: '#772ce8', foreground: '#fff', soft: '#2d1b44' },
  { id: 'electric-blue', label: 'Electric Blue', accent: '#3b82f6', hover: '#60a5fa', text: '#93c5fd', action: '#3b82f6', actionHover: '#60a5fa', foreground: '#172554', soft: '#172b4d' },
  { id: 'neon-rose', label: 'Neon Rose', accent: '#ec4899', hover: '#f472b6', text: '#f9a8d4', action: '#be185d', actionHover: '#9d174d', foreground: '#fff', soft: '#4a1934' },
  { id: 'emerald-glow', label: 'Emerald Glow', accent: '#22c55e', hover: '#4ade80', text: '#86efac', action: '#22c55e', actionHover: '#4ade80', foreground: '#123524', soft: '#143d27' },
  { id: 'golden-amber', label: 'Golden Amber', accent: '#f59e0b', hover: '#fbbf24', text: '#fcd34d', action: '#f59e0b', actionHover: '#fbbf24', foreground: '#18181b', soft: '#4a3212' },
];
const NO_OLD_NAMES: readonly string[] = [];

@Injectable({ providedIn: 'root' })
export class PreferencesService {
  private readonly storage = inject(PREFERENCES_STORAGE);
  private readonly notifications = inject(PreferenceNotificationsService);
  private readonly mutationDispatcher = inject(TrackerMutationDispatcherService);
  readonly favoriteIds = signal<ReadonlySet<string>>(this.readFavoriteIds());
  readonly favoriteNames = signal<ReadonlyMap<string, string>>(this.readFavoriteNames());
  readonly favoriteOldNames = signal<ReadonlyMap<string, readonly string[]>>(this.readFavoriteOldNames());
  readonly blacklistEntries = signal<readonly BlacklistEntry[]>(this.readBlacklistEntries());
  private readonly ignoredById = computed(() => new Map(this.blacklistEntries().map((game) => [game.id, game])));
  private latestProviderNames: ReadonlyMap<string, string> = new Map();
  private latestNamesObservedAt = '';
  readonly themeOptions = THEME_COLOR_OPTIONS;
  readonly themeColor = signal<ThemeColor>(this.readThemeColor());
  readonly showSubscriptions = signal(this.readDisplayPreferences().showSubscriptions);
  readonly showBadges = signal(this.readDisplayPreferences().showBadges);
  readonly showEmotes = signal(this.readDisplayPreferences().showEmotes);
  readonly selectedTheme = computed(() => this.themeOptions.find((theme) => theme.id === this.themeColor())!);
  private settingsUpdatedAt = this.readSettingsUpdatedAt();

  setThemeColor(theme: ThemeColor): void {
    if (!this.themeOptions.some((option) => option.id === theme)) return;
    this.themeColor.set(theme);
    try { this.storage?.setItem(THEME_COLOR_STORAGE_KEY, theme); } catch { /* Theme remains available for this browser session. */ }
  }

  setAllRewardFilters(enabled: boolean): void {
    if (this.showSubscriptions() === enabled && this.showBadges() === enabled && this.showEmotes() === enabled) return;
    this.showSubscriptions.set(enabled);
    this.showBadges.set(enabled);
    this.showEmotes.set(enabled);
    this.persistDisplayPreferences();
    this.touchSettings();
    this.recordSettings();
  }

  setShowSubscriptions(show: boolean): void {
    if (this.showSubscriptions() === show) return;
    this.showSubscriptions.set(show);
    this.persistDisplayPreferences();
    this.touchSettings();
    this.recordSettings();
  }

  setShowBadges(show: boolean): void {
    if (this.showBadges() === show) return;
    this.showBadges.set(show);
    this.persistDisplayPreferences();
    this.touchSettings();
    this.recordSettings();
  }

  setShowEmotes(show: boolean): void {
    if (this.showEmotes() === show) return;
    this.showEmotes.set(show);
    this.persistDisplayPreferences();
    this.touchSettings();
    this.recordSettings();
  }

  restoreDisplayPreferences(): void {
    const preferences = this.readDisplayPreferences();
    this.showSubscriptions.set(preferences.showSubscriptions);
    this.showBadges.set(preferences.showBadges);
    this.showEmotes.set(preferences.showEmotes);
  }

  trackerSettings(): TrackerSettings {
    return { showSubscriptions: this.showSubscriptions(), showBadges: this.showBadges(), showEmotes: this.showEmotes(), updatedAt: this.settingsUpdatedAt };
  }

  trackerFavorites(updatedAt: string): readonly TrackerFavorite[] {
    return [...this.favoriteIds()].map((gameId) => {
      const oldNames = this.favoriteOldNames().get(gameId);
      return { gameId, gameName: this.favoriteNames().get(gameId) ?? null, updatedAt, ...(oldNames?.length ? { oldNames } : {}) };
    });
  }

  trackerIgnoredGames(updatedAt: string): readonly TrackerIgnoredGame[] {
    return this.blacklistEntries().map(({ id, gameName, oldNames, blacklistedAt }) => ({ gameId: id, gameName, updatedAt: blacklistedAt || updatedAt, ...(oldNames?.length ? { oldNames } : {}) }));
  }

  applyTrackerSettings(settings: TrackerSettings): void {
    this.showSubscriptions.set(settings.showSubscriptions);
    this.showBadges.set(settings.showBadges);
    this.showEmotes.set(settings.showEmotes ?? false);
    this.settingsUpdatedAt = settings.updatedAt;
    try {
      this.persistDisplayPreferences();
      this.storage?.setItem(SETTINGS_UPDATED_AT_STORAGE_KEY, settings.updatedAt);
    } catch { /* Settings remain available for this browser session. */ }
  }

  addFavorite(id: string, gameName?: string): void {
    if (!id) return;

    if (!this.favoriteIds().has(id)) {
      const ignored = this.ignoredById().get(id);
      gameName = gameName?.trim() || ignored?.gameName;
      const next = new Set(this.favoriteIds());
      next.add(id);
      this.favoriteIds.set(next);
      this.persist(next);
      this.mutationDispatcher.record({ type: 'favorite', gameId: id, gameName: gameName ?? this.nameFromId(id) });
      const oldNames = previousGameNames(gameName, [...(ignored?.oldNames ?? []), ignored?.gameName]);
      if (gameName && oldNames.length) {
        this.saveFavoriteOldNames(new Map(this.favoriteOldNames()).set(id, oldNames));
        this.mutationDispatcher.record({ type: 'game-name-history', list: 'favorite', gameId: id, gameName, oldNames });
      }
      this.notify('favorite-added', gameName ?? this.nameFromId(id));
    }
    if (gameName) this.updateGameNames(new Map([[id, gameName.trim()]]), new Date().toISOString());
  }

  removeFavorite(id: string): void {
    const gameName = this.favoriteNames().get(id) ?? this.nameFromId(id);
    const next = new Set(this.favoriteIds());
    if (!next.delete(id)) return;

    this.favoriteIds.set(next);
    this.persist(next);
    this.mutationDispatcher.record({ type: 'unfavorite', gameId: id });
    if (this.favoriteNames().has(id)) {
      const names = new Map(this.favoriteNames());
      names.delete(id);
      this.favoriteNames.set(names);
      this.persistFavoriteNames(names);
    }
    if (this.favoriteOldNames().has(id)) {
      const history = new Map(this.favoriteOldNames());
      history.delete(id);
      this.saveFavoriteOldNames(history);
    }
    this.notify('favorite-removed', gameName);
  }

  clearFavorites(): void {
    if (!this.favoriteIds().size && !this.favoriteNames().size) return;

    const removedIds = [...this.favoriteIds()];
    const removed = removedIds.map((id) => this.favoriteNames().get(id) ?? this.nameFromId(id));
    const favoriteIds = new Set<string>();
    const favoriteNames = new Map<string, string>();
    this.favoriteIds.set(favoriteIds);
    this.favoriteNames.set(favoriteNames);
    this.persist(favoriteIds);
    this.persistFavoriteNames(favoriteNames);
    this.saveFavoriteOldNames(new Map());
    for (const id of removedIds) this.mutationDispatcher.record({ type: 'unfavorite', gameId: id });
    for (const gameName of removed) this.notify('favorite-removed', gameName);
  }

  oldNamesFor(id: string, currentName: string): readonly string[] {
    const favorite = this.favoriteOldNames().get(id) ?? NO_OLD_NAMES;
    const ignored = this.ignoredById().get(id)?.oldNames ?? NO_OLD_NAMES;
    return favorite.length || ignored.length ? previousGameNames(currentName, [...favorite, ...ignored]) : NO_OLD_NAMES;
  }

  rememberGameNames(games: readonly { id: string; gameName: string }[], observedAt = new Date().toISOString()): void {
    if (observedAt < this.latestNamesObservedAt) return;
    this.latestNamesObservedAt = observedAt;
    this.latestProviderNames = new Map(games.map(({ id, gameName }) => [id, gameName.trim()]));
    this.updateGameNames(this.latestProviderNames, observedAt);
  }

  private updateGameNames(observed: ReadonlyMap<string, string>, observedAt: string): void {
    let favoriteNames: Map<string, string> | undefined;
    let favoriteOldNames: Map<string, readonly string[]> | undefined;
    for (const id of this.favoriteIds()) {
      const name = observed.get(id);
      const previous = this.favoriteNames().get(id);
      if (!name || name === previous) continue;
      (favoriteNames ??= new Map(this.favoriteNames())).set(id, name);
      if (!previous) continue;
      const oldNames = previousGameNames(name, [...(this.favoriteOldNames().get(id) ?? []), previous === id ? null : previous]);
      if (oldNames.length) (favoriteOldNames ??= new Map(this.favoriteOldNames())).set(id, oldNames);
      else if (this.favoriteOldNames().has(id)) (favoriteOldNames ??= new Map(this.favoriteOldNames())).delete(id);
      this.mutationDispatcher.record({ type: 'game-name-history', list: 'favorite', gameId: id, gameName: name, oldNames, observedAt });
    }
    if (favoriteNames) {
      this.favoriteNames.set(favoriteNames);
      this.persistFavoriteNames(favoriteNames);
    }
    if (favoriteOldNames) this.saveFavoriteOldNames(favoriteOldNames);

    let ignoredChanged = false;
    const ignored = this.blacklistEntries().map((entry) => {
      const gameName = observed.get(entry.id);
      if (!gameName || gameName === entry.gameName) return entry;
      const oldNames = previousGameNames(gameName, [...(entry.oldNames ?? []), entry.gameName === entry.id ? null : entry.gameName]);
      ignoredChanged = true;
      this.mutationDispatcher.record({ type: 'game-name-history', list: 'ignore', gameId: entry.id, gameName, oldNames, observedAt });
      return { id: entry.id, gameName, blacklistedAt: entry.blacklistedAt, ...(oldNames.length ? { oldNames } : {}) };
    });
    if (ignoredChanged) {
      this.blacklistEntries.set(ignored);
      this.persistBlacklist(ignored);
    }
  }

  addBlacklist(id: string, gameName: string): void {
    gameName = gameName.trim();
    if (!id || !gameName || this.blacklistEntries().some((entry) => entry.id === id)) return;

    const oldNames = previousGameNames(gameName, [...(this.favoriteOldNames().get(id) ?? []), this.favoriteNames().get(id)]);
    const next = [{ id, gameName, blacklistedAt: new Date().toISOString(), ...(oldNames.length ? { oldNames } : {}) }, ...this.blacklistEntries()];
    this.blacklistEntries.set(next);
    this.persistBlacklist(next);
    this.mutationDispatcher.record({ type: 'ignore', gameId: id, gameName });
    if (oldNames.length) this.mutationDispatcher.record({ type: 'game-name-history', list: 'ignore', gameId: id, gameName, oldNames });
    this.notify('ignored-added', gameName);
  }

  removeBlacklist(id: string): void {
    const gameName = this.blacklistEntries().find((entry) => entry.id === id)?.gameName;
    const next = this.blacklistEntries().filter((entry) => entry.id !== id);
    if (next.length === this.blacklistEntries().length) return;

    this.blacklistEntries.set(next);
    this.persistBlacklist(next);
    this.mutationDispatcher.record({ type: 'unignore', gameId: id });
    if (gameName) this.notify('ignored-removed', gameName);
  }

  clearBlacklist(): void {
    if (!this.blacklistEntries().length) return;

    const removedEntries = this.blacklistEntries();
    const removed = removedEntries.map((entry) => entry.gameName);
    const entries: readonly BlacklistEntry[] = [];
    this.blacklistEntries.set(entries);
    this.persistBlacklist(entries);
    for (const entry of removedEntries) this.mutationDispatcher.record({ type: 'unignore', gameId: entry.id });
    for (const gameName of removed) this.notify('ignored-removed', gameName);
  }

  replaceLists(
    favorites: readonly { id: string; gameName?: string; oldNames?: readonly string[] }[],
    blacklist: readonly BlacklistEntry[],
    origin: 'user' | 'sync' | 'recovery' | 'import' = 'user',
    accountNameTimes?: ReadonlyMap<string, number>,
  ): void {
    const previousFavoriteIds = this.favoriteIds();
    const previousFavoriteNames = this.favoriteNames();
    const previousBlacklist = this.blacklistEntries();
    const favoriteIds = new Set(favorites.map((favorite) => favorite.id));
    const favoriteNames = new Map(favorites.flatMap((favorite) => favorite.gameName ? [[favorite.id, favorite.gameName.trim()] as const] : []));
    const blacklistEntries = blacklist.map(({ oldNames, ...game }) => {
      const history = previousGameNames(game.gameName, oldNames);
      return history.length ? { ...game, oldNames: history } : game;
    }).sort((left, right) => right.blacklistedAt.localeCompare(left.blacklistedAt));

    this.favoriteIds.set(favoriteIds);
    this.favoriteNames.set(favoriteNames);
    this.blacklistEntries.set(blacklistEntries);
    this.persist(favoriteIds);
    this.persistFavoriteNames(favoriteNames);
    this.saveFavoriteOldNames(new Map(favorites.flatMap(({ id, gameName, oldNames }) => {
      const history = previousGameNames(gameName, oldNames);
      return history.length ? [[id, history] as const] : [];
    })));
    this.persistBlacklist(blacklistEntries);
    if (origin === 'sync' && this.latestNamesObservedAt) {
      const observedAt = Date.parse(this.latestNamesObservedAt);
      const names = new Map([...this.latestProviderNames].filter(([id]) => observedAt >= (accountNameTimes?.get(id) ?? 0)));
      this.updateGameNames(names, this.latestNamesObservedAt);
    }
    if (origin === 'user') this.notifyListReplacement(previousFavoriteIds, previousFavoriteNames, previousBlacklist, favoriteIds, favoriteNames, blacklistEntries);
  }

  private readFavoriteIds(): ReadonlySet<string> {
    if (!this.storage) return new Set();

    try {
      const value = this.storage.getItem(FAVORITE_IDS_STORAGE_KEY);
      const parsed: unknown = value === null ? [] : JSON.parse(value);
      if (!Array.isArray(parsed) || parsed.some((id) => typeof id !== 'string' || !id)) return new Set();
      return new Set(parsed);
    } catch {
      return new Set();
    }
  }

  private readThemeColor(): ThemeColor {
    try {
      const stored = this.storage?.getItem(THEME_COLOR_STORAGE_KEY);
      return this.themeOptions.some((theme) => theme.id === stored) ? stored as ThemeColor : 'twitch-purple';
    } catch {
      return 'twitch-purple';
    }
  }

  private readDisplayPreferences(): { readonly showSubscriptions: boolean; readonly showBadges: boolean; readonly showEmotes: boolean } {
    try {
      const stored = this.storage?.getItem(DISPLAY_PREFERENCES_STORAGE_KEY);
      const parsed: unknown = stored == null ? {} : JSON.parse(stored);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { showSubscriptions: false, showBadges: false, showEmotes: false };
      const preferences = parsed as Record<string, unknown>;
      return { showSubscriptions: preferences['showSubscriptions'] === true, showBadges: preferences['showBadges'] === true, showEmotes: preferences['showEmotes'] === true };
    } catch {
      return { showSubscriptions: false, showBadges: false, showEmotes: false };
    }
  }

  private readSettingsUpdatedAt(): string {
    try {
      const value = this.storage?.getItem(SETTINGS_UPDATED_AT_STORAGE_KEY);
      return value && !Number.isNaN(Date.parse(value)) ? value : new Date(0).toISOString();
    } catch {
      return new Date(0).toISOString();
    }
  }

  private touchSettings(): void {
    this.settingsUpdatedAt = new Date().toISOString();
    try { this.storage?.setItem(SETTINGS_UPDATED_AT_STORAGE_KEY, this.settingsUpdatedAt); } catch { /* Storage is optional. */ }
  }

  private recordSettings(): void {
    this.mutationDispatcher.record({ type: 'settings', showSubscriptions: this.showSubscriptions(), showBadges: this.showBadges(), showEmotes: this.showEmotes() });
  }

  private readBlacklistEntries(): readonly BlacklistEntry[] {
    if (!this.storage) return [];

    try {
      const value = this.storage.getItem(BLACKLIST_ENTRIES_STORAGE_KEY);
      const parsed: unknown = value === null ? [] : JSON.parse(value);
      if (!Array.isArray(parsed)) return [];

      const byId = new Map<string, BlacklistEntry>();
      for (const entry of parsed) {
        if (!this.isBlacklistEntry(entry)) continue;
        const current = byId.get(entry.id);
        if (!current || entry.blacklistedAt > current.blacklistedAt) {
          const { oldNames, ...game } = entry;
          const history = previousGameNames(entry.gameName, oldNames);
          byId.set(entry.id, history.length ? { ...game, oldNames: history } : game);
        }
      }

      return [...byId.values()].sort((left, right) => right.blacklistedAt.localeCompare(left.blacklistedAt));
    } catch {
      return [];
    }
  }

  private readFavoriteNames(): ReadonlyMap<string, string> {
    if (!this.storage) return new Map();
    try {
      const value = this.storage.getItem(FAVORITE_NAMES_STORAGE_KEY);
      const parsed: unknown = value === null ? {} : JSON.parse(value);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return new Map();
      return new Map(Object.entries(parsed).filter(([id, name]) => this.favoriteIds().has(id) && typeof name === 'string' && name.trim()).map(([id, name]) => [id, name as string]));
    } catch {
      return new Map();
    }
  }

  private persist(favoriteIds: ReadonlySet<string>): void {
    if (!this.storage) return;

    try {
      if (favoriteIds.size === 0) this.storage.removeItem(FAVORITE_IDS_STORAGE_KEY);
      else this.storage.setItem(FAVORITE_IDS_STORAGE_KEY, JSON.stringify([...favoriteIds]));
    } catch {
      // Preferences remain available for this browser session.
    }
  }

  private readFavoriteOldNames(): ReadonlyMap<string, readonly string[]> {
    try {
      const parsed: unknown = JSON.parse(this.storage?.getItem(FAVORITE_OLD_NAMES_STORAGE_KEY) ?? '{}');
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return new Map();
      return new Map(Object.entries(parsed).flatMap(([id, names]) => {
        const history = previousGameNames(this.favoriteNames().get(id), names);
        return this.favoriteIds().has(id) && history.length ? [[id, history] as const] : [];
      }));
    } catch {
      return new Map();
    }
  }

  private saveFavoriteOldNames(history: ReadonlyMap<string, readonly string[]>): void {
    this.favoriteOldNames.set(history);
    try {
      if (history.size) this.storage?.setItem(FAVORITE_OLD_NAMES_STORAGE_KEY, JSON.stringify(Object.fromEntries(history)));
      else this.storage?.removeItem(FAVORITE_OLD_NAMES_STORAGE_KEY);
    } catch { /* Preferences remain available for this browser session. */ }
  }

  private persistBlacklist(entries: readonly BlacklistEntry[]): void {
    if (!this.storage) return;

    try {
      if (entries.length === 0) this.storage.removeItem(BLACKLIST_ENTRIES_STORAGE_KEY);
      else this.storage.setItem(BLACKLIST_ENTRIES_STORAGE_KEY, JSON.stringify(entries));
    } catch {
      // Preferences remain available for this browser session.
    }
  }

  private persistFavoriteNames(names: ReadonlyMap<string, string>): void {
    if (!this.storage) return;
    try {
      if (names.size === 0) this.storage.removeItem(FAVORITE_NAMES_STORAGE_KEY);
      else this.storage.setItem(FAVORITE_NAMES_STORAGE_KEY, JSON.stringify(Object.fromEntries(names)));
    } catch {
      // Preferences remain available for this browser session.
    }
  }

  private persistDisplayPreferences(): void {
    try { this.storage?.setItem(DISPLAY_PREFERENCES_STORAGE_KEY, JSON.stringify({ showSubscriptions: this.showSubscriptions(), showBadges: this.showBadges(), showEmotes: this.showEmotes() })); } catch { /* Storage is optional. */ }
  }

  private isBlacklistEntry(value: unknown): value is BlacklistEntry {
    if (!value || typeof value !== 'object') return false;
    const { id, gameName, blacklistedAt } = value as Record<string, unknown>;
    if (typeof id !== 'string' || !id || typeof gameName !== 'string' || !gameName || typeof blacklistedAt !== 'string') return false;

    const date = new Date(blacklistedAt);
    return !Number.isNaN(date.valueOf());
  }

  private notifyListReplacement(previousFavoriteIds: ReadonlySet<string>, previousFavoriteNames: ReadonlyMap<string, string>, previousBlacklist: readonly BlacklistEntry[], favoriteIds: ReadonlySet<string>, favoriteNames: ReadonlyMap<string, string>, blacklistEntries: readonly BlacklistEntry[]): void {
    const previousBlacklistById = new Map(previousBlacklist.map((entry) => [entry.id, entry]));
    const blacklistById = new Map(blacklistEntries.map((entry) => [entry.id, entry]));
    for (const id of previousFavoriteIds) if (!favoriteIds.has(id)) this.notify('favorite-removed', previousFavoriteNames.get(id) ?? this.nameFromId(id));
    for (const id of favoriteIds) if (!previousFavoriteIds.has(id)) this.notify('favorite-added', favoriteNames.get(id) ?? this.nameFromId(id));
    for (const [id, entry] of previousBlacklistById) if (!blacklistById.has(id)) this.notify('ignored-removed', entry.gameName);
    for (const [id, entry] of blacklistById) if (!previousBlacklistById.has(id)) this.notify('ignored-added', entry.gameName);
  }

  private notify(kind: PreferenceNotificationKind, gameName: string): void { this.notifications.show(kind, gameName); }
  private nameFromId(id: string): string { return (id.split('/').filter(Boolean).at(-1) || id).replace(/[-_]+/g, ' ').replace(/\b[a-z]/g, (letter) => letter.toUpperCase()); }
}
