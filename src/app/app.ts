import { supabaseConfig } from '../environments/supabase';
import { AfterViewInit, Component, computed, effect, ElementRef, HostListener, inject, isDevMode, signal, untracked, viewChild } from '@angular/core';
import { CollectedRewardsService } from './drops/collected-rewards.service';
import { ActiveDrop } from './drops/active-drop';
import { ChangesStateService, DAILY_SNAPSHOTS_STORAGE_KEY } from './changes/changes-state.service';
import { DropChange } from './changes/change-detection';
import { Router, RouterLink, RouterOutlet } from '@angular/router';
import { ConflictResolutionComponent } from './conflict-resolution/conflict-resolution';
import { PreferencesService } from './preferences/preferences.service';
import { BLACKLIST_ENTRIES_STORAGE_KEY, FAVORITE_IDS_STORAGE_KEY, FAVORITE_NAMES_STORAGE_KEY, PREFERENCES_STORAGE } from './preferences/preferences-storage';
import { ButtonDirective } from './ui/button.directive';
import { CampaignCelebrationsService } from './drops/campaign-celebrations.service';
import { PreferenceNotificationsComponent } from './ui/preference-notifications';
import { ToggleComponent } from './ui/toggle';
import { AccountDialogComponent } from './account/account-dialog';
import { AccountDialogStateService } from './account/account-dialog-state.service';
import { AuthService } from './account/auth.service';
import { TrackerSyncService } from './account/tracker-sync.service';
import { TrackerMutationDispatcherService } from './account/tracker-mutation-dispatcher.service';
import { SyncChoiceDialogComponent } from './account/sync-choice-dialog';

export const CHANGES_SHOW_HIDDEN_STORAGE_KEY = 'personal-twitch-drops.changes-show-hidden.v1';
const SCROLL_TO_TOP_THRESHOLD = 320;

@Component({
  imports: [ButtonDirective, ConflictResolutionComponent, PreferenceNotificationsComponent, RouterLink, RouterOutlet, ToggleComponent, AccountDialogComponent, SyncChoiceDialogComponent],
  selector: 'app-root',
  templateUrl: './app.html',
  host: {
    '[style.--color-accent]': 'preferences.selectedTheme().accent',
    '[style.--color-accent-hover]': 'preferences.selectedTheme().hover',
    '[style.--color-accent-text]': 'preferences.selectedTheme().text',
    '[style.--color-accent-action]': 'preferences.selectedTheme().action',
    '[style.--color-accent-action-hover]': 'preferences.selectedTheme().actionHover',
    '[style.--color-accent-foreground]': 'preferences.selectedTheme().foreground',
    '[style.--color-accent-soft]': 'preferences.selectedTheme().soft',
  },
})
export class App implements AfterViewInit {
  protected readonly router = inject(Router);
  protected readonly preferences = inject(PreferencesService);
  // Rotate the original purple artwork toward the selected theme without tinting neutral pixels.
  protected readonly logoThemeFilter = computed(() => {
    switch (this.preferences.themeColor()) {
      case 'electric-blue': return 'hue-rotate(-48deg)';
      case 'neon-rose': return 'hue-rotate(65deg)';
      case 'emerald-glow': return 'hue-rotate(-123deg)';
      case 'golden-amber': return 'hue-rotate(133deg)';
      default: return 'none';
    }
  });
  protected readonly auth = inject(AuthService);
  protected readonly accountEnabled = supabaseConfig.enabled;
  private readonly trackerSync = inject(TrackerSyncService);
  private readonly mutationDispatcher = inject(TrackerMutationDispatcherService);
  private readonly collectedRewards = inject(CollectedRewardsService);
  private readonly storage = inject(PREFERENCES_STORAGE);
  protected readonly changesState = inject(ChangesStateService);
  private readonly celebrations = inject(CampaignCelebrationsService);
  protected readonly changeGroups: readonly { readonly type: DropChange['type']; readonly label: string }[] = [
    { type: 'new', label: 'Newly added' },
    { type: 'nowLive', label: 'Now live' },
    { type: 'updated', label: 'Updated drops' },
    { type: 'renamed', label: 'Renamed games' },
    { type: 'ended', label: 'Ended campaign' },
  ];
  private readonly changesButton = viewChild<ElementRef<HTMLElement>>('changesButton');
  private readonly changesPanel = viewChild<ElementRef<HTMLElement>>('changesPanel');
  private readonly navigationToggle = viewChild<ElementRef<HTMLButtonElement>>('navigationToggle');
  private readonly headerActions = viewChild<ElementRef<HTMLElement>>('headerActions');
  protected readonly navigationOpen = signal(false);

  protected toggleNavigation(): void {
    if (!this.navigationOpen()) this.closeChangesPanel();
    this.navigationOpen.update((open) => !open);
  }

  @HostListener('document:keydown.escape')
  protected closeNavigationOnEscape(): void {
    if (!this.navigationOpen()) return;
    this.navigationOpen.set(false);
    this.navigationToggle()?.nativeElement.focus();
  }

  @HostListener('document:pointerdown', ['$event'])
  protected closeNavigationOnOutsideClick(event: MouseEvent): void {
    if (!this.navigationOpen() || !(event.target instanceof Node)) return;
    if (this.navigationToggle()?.nativeElement.contains(event.target) || this.headerActions()?.nativeElement.contains(event.target)) return;
    this.navigationOpen.set(false);
  }
  protected readonly changesOpen = signal(false);
  protected readonly accountDialog = inject(AccountDialogStateService);
  protected readonly accountOpen = this.accountDialog.opened;
  protected readonly syncChoiceOpen = signal(false);
  protected readonly syncMessage = signal<string | null>(null);
  protected readonly showScrollToTop = signal(false);
  protected readonly showHiddenChanges = signal(this.readShowHiddenChanges());
  protected readonly debugMenuEnabled = isDevMode();
  protected readonly debugMenuOpen = signal(false);
  protected readonly debugFavoritesInfo = signal<string | null>(null);
  protected readonly debugIgnoredInfo = signal<string | null>(null);
  protected readonly debugPreviousDayInfo = signal<string | null>(null);
  protected readonly debugTodayInfo = signal<string | null>(null);
  protected readonly debugPreviousGameName = signal('');
  protected readonly debugPreviousRewardCount = signal('1');
  protected readonly debugPreviousEndsInDays = signal('1');
  protected readonly debugTodayGameName = signal('');
  protected readonly debugTodayRewardCount = signal('1');
  protected readonly debugTodayEndsInDays = signal('1');
  protected readonly debugPreviousError = signal<string | null>(null);
  protected readonly debugTodayError = signal<string | null>(null);
  private temporaryPrevious: readonly ActiveDrop[] | null = null;
  private temporaryToday: readonly ActiveDrop[] | null = null;
  private accountSyncInProgress = false;
  protected readonly conflicts = computed(() => {
    const favorites = this.preferences.favoriteIds();
    return this.preferences.blacklistEntries().filter((entry) => favorites.has(entry.id));
  });
  constructor() {
    effect(() => {
      if (!this.auth.user() || this.auth.status() === 'password-recovery') return;
      untracked(() => void this.syncAccount());
    });
    effect(() => {
      if (this.auth.status() === 'password-recovery') this.accountOpen.set(true);
    });
    effect(() => {
      const user = this.auth.user();
      const ready = this.trackerSync.readyForLocalChanges();
      const mutations = this.mutationDispatcher.mutations();
      if (user && ready && mutations.length) untracked(() => void this.trackerSync.syncLocalChange());
    });
    if (this.debugMenuEnabled) (window as Window & { twitchDropsDebug?: unknown }).twitchDropsDebug = { openMenu: () => this.debugMenuOpen.set(true), showAll: () => ['Available debug commands:', '- twitchDropsDebug.openMenu() — Open the debug menu.', '- twitchDropsDebug.changes.showAll() — List change scenarios.', '- twitchDropsDebug.storage.favorites() — Show saved favorites.', '- twitchDropsDebug.storage.ignored() — Show ignored games.', '- twitchDropsDebug.storage.previousDay() — Show the previous-day snapshot.', '- twitchDropsDebug.storage.today() — Show today\'s latest snapshot.'].join('\n'), storage: { favorites: () => this.showFavorites(), ignored: () => this.showIgnored(), previousDay: () => this.readSnapshots().baseline, today: () => this.readSnapshots().current }, changes: {
      showAll: () => ['Available change scenarios:', '- twitchDropsDebug.changes.newGame() — Show one new game.', '- twitchDropsDebug.changes.rewardSwap() — Show a same-count reward swap.', '- twitchDropsDebug.changes.endedGame() — Show an ended game.', '- twitchDropsDebug.changes.multipleGames() — Show three new games.', '- twitchDropsDebug.changes.newAndUpdated() — Show a new and an updated game.', '- twitchDropsDebug.changes.mockYesterday() — Compare live campaigns with a temporary mock of yesterday.', '- twitchDropsDebug.changes.clear() — Reset the scenario.'].join('\n'),
      newGame: () => this.seed([], [this.drop('Game 01', ['Raider pack'])]), rewardSwap: () => this.seed([this.drop('Game 01', ['Atlas', 'Cosmic'])], [this.drop('Game 01', ['Atlas', 'Nebula'])]), endedGame: () => this.seed([this.drop('Game 01', ['Supply crate'])], []), multipleGames: () => this.seed([], [this.drop('Game 01', ['Raider pack']), this.drop('Game 02', ['Moon dust']), this.drop('Game 03', ['Garage decal'])]), newAndUpdated: () => this.seed([this.drop('Game 01', ['Atlas', 'Cosmic'])], [this.drop('Game 01', ['Atlas', 'Nebula']), this.drop('Game 02', ['Raider pack'])]), mockYesterday: () => this.mockYesterday(), clear: () => { const changes = this.changesState.clear(); this.changesOpen.set(false); return changes; },
    } };
  }
  ngAfterViewInit(): void {
    this.updateScrollToTopVisibility();
  }
  protected async syncAccount(): Promise<void> {
    if (this.accountSyncInProgress) return;
    this.accountSyncInProgress = true;
    try {
      const result = await this.trackerSync.syncAfterAuthentication();
      this.syncMessage.set(result.status === 'error' ? result.message ?? 'Sync could not be completed.' : null);
      if (this.trackerSync.reconciliation?.()) this.syncChoiceOpen.set(true);
    } finally {
      this.accountSyncInProgress = false;
    }
  }
  protected keepFavorite(id: string): void { this.preferences.removeBlacklist(id); }
  protected hideGame(id: string): void { this.preferences.removeFavorite(id); }
  protected isSettingsRoute(): boolean {
    return this.router.url.startsWith('/settings');
  }
  protected isPrivacyRoute(): boolean {
    return this.router.isActive('/privacy', {
      paths: 'exact',
      queryParams: 'ignored',
      fragment: 'ignored',
      matrixParams: 'ignored',
    });
  }
  protected toggleChangesPanel(): void {
    const opening = !this.changesOpen();
    if (opening) {
      this.changesOpen.set(true);
      this.changesState.markChangesViewed();
    } else {
      this.closeChangesPanel();
    }
  }
  protected closeChangesPanel(): void {
    this.changesState.clearChangedSinceLastRefresh();
    this.changesOpen.set(false);
  }
  @HostListener('window:scroll')
  protected updateScrollToTopVisibility(): void {
    this.showScrollToTop.set(window.scrollY >= SCROLL_TO_TOP_THRESHOLD);
  }
  protected scrollToTop(): void {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  @HostListener('document:click', ['$event'])
  protected closeChangesOnOutsideClick(event: MouseEvent): void {
    this.closeNavigationOnOutsideClick(event);
    if (!this.changesOpen() || !(event.target instanceof Node)) return;
    if (this.changesButton()?.nativeElement.contains(event.target) || this.changesPanel()?.nativeElement.contains(event.target)) return;
    this.closeChangesPanel();
  }
  protected changesOf(type: DropChange['type']): readonly DropChange[] {
    const hiddenIds = new Set(this.preferences.blacklistEntries().map((entry) => entry.id));
    return this.changesState.changes().filter((change) => change.type === type && (this.showHiddenChanges() || !hiddenIds.has(change.drop.id)));
  }
  protected isIgnoredChange(change: DropChange): boolean {
    return this.showHiddenChanges() && this.preferences.blacklistEntries().some((entry) => entry.id === change.drop.id);
  }
  protected setShowHiddenChanges(showHidden: boolean): void {
    this.showHiddenChanges.set(showHidden);
    try { this.storage?.setItem(CHANGES_SHOW_HIDDEN_STORAGE_KEY, String(showHidden)); } catch { /* Storage is optional. */ }
  }
  protected debugNewGame(): void { this.seed([], [this.drop('Game 01', ['Raider pack'])]); }
  protected debugRewardSwap(): void { this.seed([this.drop('Game 01', ['Atlas', 'Cosmic'])], [this.drop('Game 01', ['Atlas', 'Nebula'])]); }
  protected debugGameRename(): void {
    const previous = this.drop('Game 01', ['Atlas']);
    this.seed([previous], [{ ...previous, gameName: 'Game 01 Remastered' }]);
  }
  protected debugEndedGame(): void { this.seed([this.drop('Game 01', ['Supply crate'])], []); }
  protected debugMultipleGames(): void { this.seed([], [this.drop('Game 01', ['Raider pack']), this.drop('Game 02', ['Moon dust']), this.drop('Game 03', ['Garage decal'])]); }
  protected debugNewAndUpdated(): void { this.seed([this.drop('Game 01', ['Atlas', 'Cosmic'])], [this.drop('Game 01', ['Atlas', 'Nebula']), this.drop('Game 02', ['Raider pack'])]); }
  protected debugMockYesterday(): void { this.mockYesterday(); }
  protected debugClear(): void { this.changesState.clear(); this.changesOpen.set(false); }
  protected debugFavoriteAllGames(): void { for (const drop of this.debugActiveDrops()) this.preferences.addFavorite(drop.id, drop.gameName); }
  protected debugIgnoreAllGames(): void { for (const drop of this.debugActiveDrops()) this.preferences.addBlacklist(drop.id, drop.gameName); }
  protected debugRemoveAllFavorites(): void { this.preferences.clearFavorites(); }
  protected debugRemoveAllIgnored(): void { this.preferences.clearBlacklist(); }
  protected debugShowFavorites(): void { this.debugFavoritesInfo.set(JSON.stringify(this.showFavorites(), null, 2)); }
  protected debugShowIgnored(): void { this.debugIgnoredInfo.set(JSON.stringify(this.showIgnored(), null, 2)); }
  protected debugShowPreviousDay(): void { this.debugPreviousDayInfo.set(JSON.stringify(this.readSnapshots().baseline, null, 2)); }
  protected debugShowToday(): void { this.debugTodayInfo.set(JSON.stringify(this.readSnapshots().current, null, 2)); }
  protected debugResetConfettiCelebrations(): void { this.celebrations.clearCelebrations(); }
  protected debugAdjustPrevious(mode: 'add' | 'replace'): void { this.adjustSnapshot('previous', mode); }
  protected debugAdjustToday(mode: 'add' | 'replace'): void { this.adjustSnapshot('today', mode); }
  private debugActiveDrops(): readonly ActiveDrop[] {
    const favorites = this.preferences.favoriteIds();
    const ignored = new Set(this.preferences.blacklistEntries().map((entry) => entry.id));
    return this.changesState.drops().filter((drop) => !favorites.has(drop.id) && !ignored.has(drop.id));
  }
  private showFavorites(): { available: boolean; favoriteIds: unknown; favoriteNames: unknown } {
    if (!this.storage) return { available: false, favoriteIds: [], favoriteNames: {} };
    try {
      return {
        available: true,
        favoriteIds: this.readStoredValue(FAVORITE_IDS_STORAGE_KEY),
        favoriteNames: this.readStoredValue(FAVORITE_NAMES_STORAGE_KEY, {}),
      };
    } catch {
      return { available: false, favoriteIds: [], favoriteNames: {} };
    }
  }
  private showIgnored(): { available: boolean; blacklistEntries: unknown } {
    if (!this.storage) return { available: false, blacklistEntries: [] };
    try { return { available: true, blacklistEntries: this.readStoredValue(BLACKLIST_ENTRIES_STORAGE_KEY) }; }
    catch { return { available: false, blacklistEntries: [] }; }
  }
  private readSnapshots(): { baseline: unknown; current: unknown } {
    if (!this.storage) return { baseline: null, current: null };
    try {
      const value = this.readStoredValue(DAILY_SNAPSHOTS_STORAGE_KEY, null);
      if (!value || typeof value !== 'object' || Array.isArray(value)) return { baseline: null, current: null };
      const snapshots = value as Record<string, unknown>;
      return { baseline: snapshots['baseline'] ?? null, current: snapshots['current'] ?? null };
    } catch {
      return { baseline: null, current: null };
    }
  }
  private adjustSnapshot(target: 'previous' | 'today', mode: 'add' | 'replace'): void {
    const setError = target === 'previous' ? this.debugPreviousError : this.debugTodayError;
    try {
      const drop = this.createDebugDrop(target);
      const existing = target === 'previous' ? this.temporaryPrevious ?? this.snapshotDrops('baseline') ?? [] : this.temporaryToday ?? this.snapshotDrops('current') ?? this.changesState.drops();
      const next = mode === 'add' ? this.mergeDrops(existing, [drop]) : [drop];
      if (target === 'previous') this.temporaryPrevious = next;
      else this.temporaryToday = next;
      setError.set(null);
      this.applyTemporarySnapshots();
    } catch {
      setError.set('Enter a game name, a reward count of at least 1, and a whole number of days.');
    }
  }
  private createDebugDrop(target: 'previous' | 'today'): ActiveDrop {
    const gameName = (target === 'previous' ? this.debugPreviousGameName() : this.debugTodayGameName()).trim();
    const rewardCountInput = target === 'previous' ? this.debugPreviousRewardCount() : this.debugTodayRewardCount();
    const endsInDaysInput = target === 'previous' ? this.debugPreviousEndsInDays() : this.debugTodayEndsInDays();
    const rewardCount = Number(rewardCountInput);
    const endsInDays = Number(endsInDaysInput);
    if (!gameName || !Number.isInteger(rewardCount) || rewardCount < 1 || !Number.isInteger(endsInDays) || endsInDays < 0) throw new Error('Invalid debug drop.');
    const endsAt = new Date();
    endsAt.setHours(0, 0, 0, 0);
    endsAt.setDate(endsAt.getDate() + endsInDays);
    return this.drop(gameName, Array.from({ length: rewardCount }, (_, index) => `Reward ${String(index + 1).padStart(2, '0')}`), endsAt.toISOString());
  }
  private applyTemporarySnapshots(): void {
    const previous = this.temporaryPrevious ?? this.snapshotDrops('baseline') ?? [];
    const current = this.temporaryToday ?? this.snapshotDrops('current') ?? this.changesState.drops();
    this.seed(previous, current);
  }
  private snapshotDrops(snapshot: 'baseline' | 'current'): readonly ActiveDrop[] | null {
    const value = this.readSnapshots()[snapshot];
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const drops = (value as Record<string, unknown>)['drops'];
    return Array.isArray(drops) && drops.every((drop) => this.isActiveDrop(drop)) ? drops : null;
  }
  private mergeDrops(existing: readonly ActiveDrop[], additions: readonly ActiveDrop[]): readonly ActiveDrop[] {
    const byId = new Map(existing.map((drop) => [drop.id, drop]));
    for (const drop of additions) byId.set(drop.id, drop);
    return [...byId.values()];
  }
  private isActiveDrop(value: unknown): value is ActiveDrop {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const { id, gameName, rewardCount, rewards, endsAt, imageUrl } = value as Record<string, unknown>;
    return typeof id === 'string' && !!id && typeof gameName === 'string' && !!gameName
      && typeof rewardCount === 'number' && Number.isFinite(rewardCount)
      && (rewards === undefined || (Array.isArray(rewards) && rewards.every((reward) => typeof reward === 'string')))
      && typeof endsAt === 'string' && (imageUrl === undefined || typeof imageUrl === 'string');
  }
  private mockYesterday(): readonly unknown[] {
    const current = this.changesState.drops();
    const previous = [...current.slice(1)];
    if (previous[0]) {
      const rewards = [...(previous[0].rewards ?? []), 'Debug yesterday-only reward'];
      previous[0] = { ...previous[0], rewardCount: rewards.length, rewards };
    }
    previous.push(this.drop('Yesterday Game', ['Expired reward']));
    return this.seed(previous, current);
  }
  private readStoredValue(key: string, emptyValue: unknown = []): unknown {
    const raw = this.storage?.getItem(key);
    if (raw === null || raw === undefined) return emptyValue;
    try { return JSON.parse(raw); } catch { return raw; }
  }
  private readShowHiddenChanges(): boolean {
    try { return this.storage?.getItem(CHANGES_SHOW_HIDDEN_STORAGE_KEY) === 'true'; } catch { return false; }
  }
  private seed(previous: readonly ActiveDrop[], current: readonly ActiveDrop[]): readonly unknown[] { const changes = this.changesState.seed(previous, current); this.changesOpen.set(true); return changes; }
  private drop(gameName: string, rewards: readonly string[], endsAt = '2026-09-30T00:00:00.000Z'): ActiveDrop { return { id: `/game/${gameName.toLowerCase().replaceAll(' ', '-')}`, gameName, rewardCount: rewards.length, rewards, endsAt }; }
}
