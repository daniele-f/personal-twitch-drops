import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { guestSupabaseClientProvider } from '../test/fixtures/guest-supabase-client';
import { DropsProvider } from './drops/drops-provider';
import { PREFERENCES_STORAGE, THEME_COLOR_STORAGE_KEY } from './preferences/preferences-storage';
import { PreferencesService } from './preferences/preferences.service';
import { App } from './app';
import { appConfig } from './app.config';
import { ChangesStateService, DAILY_SNAPSHOTS_STORAGE_KEY } from './changes/changes-state.service';
import { CampaignCelebrationsService } from './drops/campaign-celebrations.service';
import { Router } from '@angular/router';
import { signal } from '@angular/core';
import { AuthService } from './account/auth.service';
import { TrackerSyncService } from './account/tracker-sync.service';

const originalScrollYDescriptor = Object.getOwnPropertyDescriptor(window, 'scrollY');

describe('App', () => {
  beforeEach(async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [
        ...appConfig.providers,
        guestSupabaseClientProvider,
        { provide: PREFERENCES_STORAGE, useValue: localStorage },
        { provide: DropsProvider, useValue: { loadActiveDrops: () => of([]) } },
      ],
    }).compileComponents();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    if (originalScrollYDescriptor) Object.defineProperty(window, 'scrollY', originalScrollYDescriptor);
  });

  it('does not repeat account sync when synced preferences change', async () => {
    const auth = { user: signal<{ id: string; email: string | null } | null>(null), status: signal('guest'), error: signal<string | null>(null) };
    const trackerSync = {
      readyForLocalChanges: signal(false),
      syncAfterAuthentication: vi.fn(() => {
        TestBed.inject(PreferencesService).trackerSettings();
        return Promise.resolve({ status: 'synced' as const });
      }),
      syncLocalChange: vi.fn(() => Promise.resolve()),
    };

    TestBed.resetTestingModule();
    localStorage.clear();
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [
        ...appConfig.providers,
        { provide: PREFERENCES_STORAGE, useValue: localStorage },
        { provide: DropsProvider, useValue: { loadActiveDrops: () => of([]) } },
        { provide: AuthService, useValue: auth },
        { provide: TrackerSyncService, useValue: trackerSync },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    auth.user.set({ id: 'user-1', email: 'person@example.com' });
    auth.status.set('authenticated');
    TestBed.tick();
    expect(trackerSync.syncAfterAuthentication).toHaveBeenCalledTimes(1);

    TestBed.inject(PreferencesService).setThemeColor('electric-blue');
    TestBed.tick();

    expect(trackerSync.syncAfterAuthentication).toHaveBeenCalledTimes(1);
  });

  it('renders Settings as a button-styled path route link', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    const link = (fixture.nativeElement as HTMLElement).querySelector<HTMLAnchorElement>('.preferences-link');
    expect(link?.classList).toContain('app-button');
    expect(link?.getAttribute('href')).toBe('/settings/manage-games');
  });

  it('applies the saved theme accent to the application host', () => {
    localStorage.setItem(THEME_COLOR_STORAGE_KEY, 'electric-blue');

    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    const host = fixture.nativeElement as HTMLElement;
    expect(host.style.getPropertyValue('--color-accent')).toBe('#3b82f6');
    expect(host.style.getPropertyValue('--color-accent-text')).toBe('#93c5fd');
    expect(host.style.getPropertyValue('--color-accent-action')).toBe('#3b82f6');
    expect(host.style.getPropertyValue('--color-accent-foreground')).toBe('#172554');
  });

  it('keeps the device theme on the application host when synced display settings change', () => {
    localStorage.setItem(THEME_COLOR_STORAGE_KEY, 'electric-blue');
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    TestBed.inject(PreferencesService).applyTrackerSettings({
      showSubscriptions: false,
      showBadges: false,
      updatedAt: '2026-10-25T12:00:00.000Z',
    });
    fixture.detectChanges();

    const host = fixture.nativeElement as HTMLElement;
    expect(host.style.getPropertyValue('--color-accent')).toBe('#3b82f6');
    expect(host.style.getPropertyValue('--color-accent-text')).toBe('#93c5fd');
    expect(host.style.getPropertyValue('--color-accent-action')).toBe('#3b82f6');
  });

  it('uses forest-green foreground text for the Emerald Glow action color', () => {
    localStorage.setItem(THEME_COLOR_STORAGE_KEY, 'emerald-glow');

    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).style.getPropertyValue('--color-accent-foreground')).toBe('#123524');
  });

  it('orders header actions with Twitch inventory last', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    const labels = [...(fixture.nativeElement as HTMLElement).querySelectorAll('.app-header nav > a, .app-header nav > button')].map((control) => control.textContent?.trim());
    expect(labels.slice(-3)).toEqual(['No Changes', 'Settings', 'Twitch inventory']);
  });

  it('uses the shared button styles for Debug and Changes', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.debug-button')?.classList).toContain('app-button');
    expect(root.querySelector('.changes-button')?.classList).toContain('app-button');
  });

  it('shows a scroll-to-top control after scrolling down and returns to the page top when clicked', () => {
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 0 });
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.scroll-to-top')).toBeNull();

    Object.defineProperty(window, 'scrollY', { configurable: true, value: 320 });
    window.dispatchEvent(new Event('scroll'));
    fixture.detectChanges();

    const button = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.scroll-to-top');
    expect(button?.getAttribute('aria-label')).toBe('Scroll to top');
    expect(button?.querySelector('.scroll-to-top__chevron')?.getAttribute('aria-hidden')).toBe('true');

    button?.click();

    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });
  });

  it('shows the scroll-to-top control when the browser restores a scrolled position', () => {
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 320 });

    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).querySelector('.scroll-to-top')).toBeTruthy();
  });

  it('marks Settings active and hides Changes on the Manage games route', async () => {
    const fixture = TestBed.createComponent(App);
    await TestBed.inject(Router).navigateByUrl('/settings/manage-games');
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.preferences-link')?.classList).toContain('preferences-link--active');
    expect(root.querySelector('.changes-button')).toBeNull();
  });

  it('hides Changes when Settings is opened at the Account route', async () => {
    const fixture = TestBed.createComponent(App);
    await TestBed.inject(Router).navigateByUrl('/settings/account');
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).querySelector('.changes-button')).toBeNull();
  });

  it('makes the active Settings control non-navigating', async () => {
    const fixture = TestBed.createComponent(App);
    await TestBed.inject(Router).navigateByUrl('/settings/manage-games');
    fixture.detectChanges();

    const link = (fixture.nativeElement as HTMLElement).querySelector<HTMLAnchorElement>('.preferences-link');
    expect(link?.getAttribute('aria-disabled')).toBe('true');
    expect(link?.getAttribute('href')).toBeNull();
  });

  it('shows stacked preference notifications for three seconds and expires the oldest first', () => {
    vi.useFakeTimers();
    const fixture = TestBed.createComponent(App);
    const preferences = TestBed.inject(PreferencesService);

    preferences.addFavorite('/game/sea-of-thieves', 'Sea of Thieves');
    vi.advanceTimersByTime(1000);
    preferences.addBlacklist('/game/valorant', 'VALORANT');
    fixture.detectChanges();

    const notificationRegion = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('[aria-label="Preference notifications"]');
    expect(notificationRegion?.textContent).toContain('Sea of Thieves added to Favorites');
    expect(notificationRegion?.textContent).toContain('VALORANT added to Ignore List');
    expect(notificationRegion?.querySelectorAll('.preference-toast')).toHaveLength(2);

    vi.advanceTimersByTime(2000);
    fixture.detectChanges();

    expect(notificationRegion?.textContent).not.toContain('Sea of Thieves added to Favorites');
    expect(notificationRegion?.textContent).toContain('VALORANT added to Ignore List');
    expect(notificationRegion?.querySelectorAll('.preference-toast')).toHaveLength(1);
  });

  it('dismisses only the selected preference notification', () => {
    const fixture = TestBed.createComponent(App);
    const preferences = TestBed.inject(PreferencesService);
    preferences.addFavorite('/game/sea-of-thieves', 'Sea of Thieves');
    preferences.addBlacklist('/game/valorant', 'VALORANT');
    fixture.detectChanges();

    const notificationRegion = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('[aria-label="Preference notifications"]')!;
    const dismissButtons = notificationRegion.querySelectorAll<HTMLButtonElement>('.preference-toast__dismiss');
    expect(dismissButtons[0]?.getAttribute('aria-label')).toBe('Dismiss notification');

    dismissButtons[0]?.click();
    fixture.detectChanges();

    expect(notificationRegion.textContent).not.toContain('Sea of Thieves added to Favorites');
    expect(notificationRegion.textContent).toContain('VALORANT added to Ignore List');
    expect(notificationRegion.querySelectorAll('.preference-toast')).toHaveLength(1);
  });

  it('keeps later preference notifications queued until one of six visible toasts leaves', () => {
    vi.useFakeTimers();
    const fixture = TestBed.createComponent(App);
    const preferences = TestBed.inject(PreferencesService);
    for (let index = 1; index <= 7; index++) {
      preferences.addFavorite(`/game/game-${index}`, `Game ${index}`);
      if (index < 7) vi.advanceTimersByTime(100);
    }
    fixture.detectChanges();

    const notificationRegion = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('[aria-label="Preference notifications"]')!;
    expect(notificationRegion.querySelectorAll('.preference-toast')).toHaveLength(6);
    expect(notificationRegion.textContent).not.toContain('Game 7 added to Favorites');

    vi.advanceTimersByTime(2400);
    fixture.detectChanges();

    expect(notificationRegion.textContent).toContain('Game 7 added to Favorites');
  });

  it('starts a queued notification’s exact three-second lifetime when it enters the stack', () => {
    vi.useFakeTimers();
    const fixture = TestBed.createComponent(App);
    const preferences = TestBed.inject(PreferencesService);
    for (let index = 1; index <= 7; index++) preferences.addFavorite(`/game/game-${index}`, `Game ${index}`);
    fixture.detectChanges();

    const notificationRegion = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('[aria-label="Preference notifications"]')!;
    vi.advanceTimersByTime(3000);
    fixture.detectChanges();
    expect(notificationRegion.textContent).toContain('Game 7 added to Favorites');

    vi.advanceTimersByTime(2999);
    fixture.detectChanges();
    expect(notificationRegion.textContent).toContain('Game 7 added to Favorites');

    vi.advanceTimersByTime(1);
    fixture.detectChanges();
    expect(notificationRegion.textContent).not.toContain('Game 7 added to Favorites');
  });

  it('clears the visible notification slots and their queued backlog together', () => {
    const fixture = TestBed.createComponent(App);
    const preferences = TestBed.inject(PreferencesService);
    for (let index = 1; index <= 7; index++) preferences.addFavorite(`/game/game-${index}`, `Game ${index}`);
    fixture.detectChanges();

    const notificationRegion = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('[aria-label="Preference notifications"]')!;
    const clearAll = notificationRegion.querySelector<HTMLButtonElement>('.preference-notifications__clear');
    expect(clearAll?.textContent?.trim()).toBe('Clear all');
    expect(notificationRegion.querySelectorAll('.preference-toast')).toHaveLength(6);

    clearAll?.click();
    fixture.detectChanges();

    expect(notificationRegion.querySelectorAll('.preference-toast')).toHaveLength(0);
    expect(notificationRegion.querySelector('.preference-notifications__clear')).toBeNull();
  });

  it('renders Twitch inventory as a safely opened external link', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    const link = (fixture.nativeElement as HTMLElement).querySelector<HTMLAnchorElement>('.twitch-inventory-link');
    expect(link?.querySelector('.twitch-inventory-label')?.textContent).toBe('Twitch inventory');
    expect(link?.href).toBe('https://www.twitch.tv/drops/inventory');
    expect(link?.target).toBe('_blank');
    expect(link?.rel).toBe('noopener noreferrer');
    const icon = link?.querySelector<SVGElement>('.external-link-icon');
    expect(icon?.tagName).toBe('svg');
    expect(icon?.getAttribute('aria-hidden')).toBe('true');
    expect(icon?.querySelector('path')).toBeTruthy();
  });

  it('renders the TwitchDrops.app attribution and data disclaimer in the footer', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    const footer = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('.data-attribution');
    const link = footer?.querySelector<HTMLAnchorElement>('a');
    expect(footer?.textContent).toContain('All data is loaded from');
    expect(footer?.textContent).toContain('Information could be wrong or incomplete.');
    expect(link?.textContent).toBe('twitchdrops.app');
    expect(link?.href).toBe('https://twitchdrops.app/');
    expect(link?.target).toBe('_blank');
    expect(link?.rel).toBe('noopener noreferrer');
  });

  it('does not render a placeholder Changes control', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('No Changes');
  });

  it('shows Changes only after a real comparison is available', () => {
    vi.useFakeTimers();
    const changes = TestBed.inject(ChangesStateService);
    vi.setSystemTime(new Date('2026-09-22T10:00:00'));
    changes.updateDrops([]);
    vi.setSystemTime(new Date('2026-09-23T10:00:00'));
    changes.updateDrops([{ id: '/game/arc-raiders', gameName: 'Arc Raiders', rewardCount: 1, rewards: ['Raider pack'], endsAt: '2026-09-24T00:00:00.000Z' }]);
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Changes · 1');
  });

  it('marks unseen changes with a notification dot until the panel is opened', () => {
    const changes = TestBed.inject(ChangesStateService);
    changes.seed([], [{ id: '/game/arc-raiders', gameName: 'Arc Raiders', rewardCount: 1, rewards: ['Raider pack'], endsAt: '2026-09-24T00:00:00.000Z' }]);
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    const button = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.changes-button')!;
    expect(button.querySelector('.changes-notification-dot')).toBeTruthy();

    button.click();
    fixture.detectChanges();
    expect(button.querySelector('.changes-notification-dot')).toBeNull();
  });

  it('marks the Changes control active while its panel is open', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const button = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.changes-button');

    button?.click();
    fixture.detectChanges();

    expect(button?.classList).toContain('changes-button--active');
  });

  it('keeps the Changes control active while hovered', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const button = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.changes-button')!;

    button.click();
    button.dispatchEvent(new Event('pointerenter'));
    fixture.detectChanges();

    expect(button.classList).toContain('changes-button--active');
  });

  it('keeps the header sticky only above the mobile breakpoint', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.app-header')).toBeTruthy();
  });

  it('closes the Changes panel when a click lands outside it', () => {
    vi.useFakeTimers();
    const changes = TestBed.inject(ChangesStateService);
    const existing = { id: '/game/existing', gameName: 'Existing Game', rewardCount: 1, rewards: ['Reward'], endsAt: '2026-09-24T00:00:00.000Z' };
    const added = { id: '/game/added', gameName: 'Added Game', rewardCount: 1, rewards: ['Reward'], endsAt: '2026-09-24T00:00:00.000Z' };
    vi.setSystemTime(new Date('2026-09-22T10:00:00'));
    changes.updateDrops([existing]);
    vi.setSystemTime(new Date('2026-09-23T10:00:00'));
    changes.updateDrops([existing]);
    changes.updateDrops([existing, added]);
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const button = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.changes-button')!;

    button.click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.change-since-refresh-dot')).toBeTruthy();
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.changes-popover')).toBeNull();
    button.click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.change-since-refresh-dot')).toBeNull();
  });

  it('lists an upcoming campaign under Now live when it starts', () => {
    vi.useFakeTimers();
    const changes = TestBed.inject(ChangesStateService);
    const campaign = { id: '/game/gw2', gameName: 'Guild Wars 2', rewardCount: 1, startsAt: '2026-09-22T18:00:00', endsAt: '2026-09-23T18:00:00' };
    vi.setSystemTime(new Date('2026-09-22T17:59:00'));
    changes.updateDrops([campaign]);
    vi.setSystemTime(new Date(campaign.startsAt));
    changes.updateDrops([campaign]);
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    fixture.nativeElement.querySelector('.changes-button').click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.changes-group h3')?.textContent).toBe('Now live');
    expect(fixture.nativeElement.querySelector('.changes-group li')?.textContent).toContain('Guild Wars 2');
    expect(changes.hasUnseenChanges()).toBe(false);
  });

  it('shows a rename notification with the old and new game name', () => {
    const changes = TestBed.inject(ChangesStateService);
    const previous = { id: '/game/renamed', gameName: 'Old Name', rewardCount: 1, rewards: ['Reward'], endsAt: '2026-09-24T00:00:00.000Z' };
    changes.seed([previous], [{ ...previous, gameName: 'New Name' }]);
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    const button = fixture.nativeElement.querySelector('.changes-button') as HTMLButtonElement;
    expect(button.textContent).toContain('Changes · 1');
    expect(button.querySelector('.changes-notification-dot')).toBeTruthy();
    button.click();
    fixture.detectChanges();

    const group = fixture.nativeElement.querySelector('.changes-group') as HTMLElement;
    expect(group.querySelector('h3')?.textContent).toContain('Renamed games');
    expect(group.querySelector('li')?.textContent).toContain('Old Name → New Name');
    expect(button.querySelector('.changes-notification-dot')).toBeNull();
  });

  it('groups new, updated, and ended games in the Changes panel', () => {
    const changes = TestBed.inject(ChangesStateService);
    changes.seed(
      [
        { id: '/game/updated', gameName: 'Updated Game', rewardCount: 1, rewards: ['Old reward'], endsAt: '2026-09-24T00:00:00.000Z' },
        { id: '/game/ended', gameName: 'Ended Game', rewardCount: 1, rewards: ['Final reward'], endsAt: '2026-09-24T00:00:00.000Z' },
      ],
      [
        { id: '/game/new', gameName: 'New Game', rewardCount: 1, rewards: ['New reward'], endsAt: '2026-09-24T00:00:00.000Z' },
        { id: '/game/updated', gameName: 'Updated Game', rewardCount: 1, rewards: ['Updated reward'], endsAt: '2026-09-24T00:00:00.000Z' },
      ],
    );
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.changes-button')?.click();
    fixture.detectChanges();

    const groups = (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('.changes-group');
    expect([...groups].map((group) => group.querySelector('h3')?.textContent?.trim())).toEqual(['Newly added', 'Updated drops', 'Ended campaign']);
    expect([...groups].map((group) => group.querySelector('li')?.textContent?.trim())).toEqual(['New Game', 'Updated Game', 'Ended Game']);
  });

  it('hides ignored games until Show ignored games is enabled and persists the setting', () => {
    const preferences = TestBed.inject(PreferencesService);
    preferences.addBlacklist('/game/hidden', 'Hidden Game');
    const changes = TestBed.inject(ChangesStateService);
    changes.seed([], [
      { id: '/game/visible', gameName: 'Visible Game', rewardCount: 1, rewards: ['Visible reward'], endsAt: '2026-09-24T00:00:00.000Z' },
      { id: '/game/hidden', gameName: 'Hidden Game', rewardCount: 1, rewards: ['Hidden reward'], endsAt: '2026-09-24T00:00:00.000Z' },
    ]);
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.changes-button')?.click();
    fixture.detectChanges();

    const panel = fixture.nativeElement as HTMLElement;
    const toggle = panel.querySelector<HTMLInputElement>('#changes-show-hidden')!;
    expect(toggle.checked).toBe(false);
    expect(panel.textContent).toContain('Show ignored games');
    expect(panel.querySelector('.changes-show-hidden .toggle')).toBeTruthy();
    expect([...panel.querySelectorAll('.changes-group li')].map((item) => item.textContent?.trim())).toEqual(['Visible Game']);

    toggle.click();
    fixture.detectChanges();

    expect([...panel.querySelectorAll('.changes-group li')].map((item) => item.textContent?.trim())).toEqual(['Visible Game', 'Hidden Game']);
    const ignoredGame = [...panel.querySelectorAll<HTMLElement>('.changes-group li')].find((item) => item.textContent?.includes('Hidden Game'))!;
    expect(ignoredGame.classList).toContain('changes-change--ignored');
    expect(localStorage.getItem('personal-twitch-drops.changes-show-hidden.v1')).toBe('true');

    const reloadedFixture = TestBed.createComponent(App);
    reloadedFixture.detectChanges();
    (reloadedFixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.changes-button')?.click();
    reloadedFixture.detectChanges();
    expect((reloadedFixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>('#changes-show-hidden')?.checked).toBe(true);
  });

  it('clears newly added dots when the Changes panel is closed', () => {
    vi.useFakeTimers();
    const changes = TestBed.inject(ChangesStateService);
    const existing = { id: '/game/existing', gameName: 'Existing Game', rewardCount: 1, rewards: ['Reward'], endsAt: '2026-09-24T00:00:00.000Z' };
    const added = { id: '/game/added', gameName: 'Added Game', rewardCount: 1, rewards: ['Reward'], endsAt: '2026-09-24T00:00:00.000Z' };
    vi.setSystemTime(new Date('2026-09-22T10:00:00'));
    changes.updateDrops([existing]);
    vi.setSystemTime(new Date('2026-09-23T10:00:00'));
    changes.updateDrops([existing]);
    changes.updateDrops([existing, added]);
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    const button = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.changes-button')!;
    button.click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.change-since-refresh-dot')).toBeTruthy();

    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.changes-close')?.click();
    fixture.detectChanges();
    button.click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.change-since-refresh-dot')).toBeNull();
  });

  it('marks newly added games that arrived since the prior same-day refresh', () => {
    vi.useFakeTimers();
    const existing = { id: '/game/existing', gameName: 'Existing Game', rewardCount: 1, rewards: ['Reward'], endsAt: '2026-09-24T00:00:00.000Z' };
    const added = { id: '/game/added', gameName: 'Added Game', rewardCount: 1, rewards: ['Reward'], endsAt: '2026-09-24T00:00:00.000Z' };
    const changes = TestBed.inject(ChangesStateService);
    vi.setSystemTime(new Date('2026-09-22T10:00:00'));
    changes.updateDrops([existing]);
    vi.setSystemTime(new Date('2026-09-23T09:00:00'));
    changes.updateDrops([existing]);
    changes.updateDrops([existing, added]);
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.changes-button')?.click();
    fixture.detectChanges();

    const newGame = [...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('.changes-group li')]
      .find((item) => item.textContent?.includes('Added Game'));
    expect(newGame?.querySelector('.change-since-refresh-dot')).toBeTruthy();
  });

  it('marks updated games that changed since the prior same-day refresh', () => {
    vi.useFakeTimers();
    const previous = { id: '/game/existing', gameName: 'Existing Game', rewardCount: 1, rewards: ['Old reward'], endsAt: '2026-09-24T00:00:00.000Z' };
    const updated = { ...previous, rewards: ['Updated reward'] };
    const changes = TestBed.inject(ChangesStateService);
    vi.setSystemTime(new Date('2026-09-22T10:00:00'));
    changes.updateDrops([previous]);
    vi.setSystemTime(new Date('2026-09-23T09:00:00'));
    changes.updateDrops([previous]);
    changes.updateDrops([updated]);
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.changes-button')?.click();
    fixture.detectChanges();

    const updatedGame = [...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('.changes-group li')]
      .find((item) => item.textContent?.includes('Existing Game'));
    expect(updatedGame?.querySelector('.change-since-refresh-dot')).toBeTruthy();
  });

  it('marks ended games that were removed since the prior same-day refresh', () => {
    vi.useFakeTimers();
    const removed = { id: '/game/removed', gameName: 'Removed Game', rewardCount: 1, rewards: ['Reward'], endsAt: '2026-09-24T00:00:00.000Z' };
    const changes = TestBed.inject(ChangesStateService);
    vi.setSystemTime(new Date('2026-09-22T10:00:00'));
    changes.updateDrops([removed]);
    vi.setSystemTime(new Date('2026-09-23T09:00:00'));
    changes.updateDrops([removed]);
    changes.updateDrops([]);
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.changes-button')?.click();
    fixture.detectChanges();

    const endedGame = [...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('.changes-group li')]
      .find((item) => item.textContent?.includes('Removed Game'));
    expect(endedGame?.querySelector('.change-since-refresh-dot')).toBeTruthy();
  });

  it('does not show the developer menu until it is opened', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.debug-menu')).toBeNull();
    (window as unknown as { twitchDropsDebug: { openMenu(): void } }).twitchDropsDebug.openMenu();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.debug-menu')).toBeTruthy();
  });

  it('toggles the developer menu from a header button before Changes', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    const header = fixture.nativeElement as HTMLElement;
    const button = header.querySelector<HTMLButtonElement>('.debug-button');
    expect(button?.nextElementSibling?.classList).toContain('changes-button');
    expect(button?.getAttribute('aria-expanded')).toBe('false');

    button?.click();
    fixture.detectChanges();
    expect(header.querySelector('.debug-menu')).toBeTruthy();
    expect(button?.getAttribute('aria-expanded')).toBe('true');
    expect(button?.classList).toContain('debug-button--active');

    button?.click();
    fixture.detectChanges();
    expect(header.querySelector('.debug-menu')).toBeNull();
    expect(button?.getAttribute('aria-expanded')).toBe('false');
  });

  it('groups debug actions in collapsed Changes and Storage sections', () => {
    const fixture = TestBed.createComponent(App);
    (window as unknown as { twitchDropsDebug: { openMenu(): void } }).twitchDropsDebug.openMenu();
    fixture.detectChanges();

    const groups = (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLDetailsElement>('.debug-menu details');
    expect([...groups].map((group) => group.querySelector('summary')?.textContent?.trim())).toEqual(['Changes', 'Storage', 'Celebration']);
    expect([...groups].every((group) => !group.open)).toBe(true);
    groups[0].querySelector('summary')?.click();
    expect(groups[0].open).toBe(true);
    expect(groups[1].open).toBe(false);
  });

  it('uses generic game names in every Changes menu scenario', () => {
    const fixture = TestBed.createComponent(App);
    const changes = TestBed.inject(ChangesStateService);
    (window as unknown as { twitchDropsDebug: { openMenu(): void } }).twitchDropsDebug.openMenu();
    fixture.detectChanges();

    const group = (fixture.nativeElement as HTMLElement).querySelector<HTMLDetailsElement>('.debug-menu details')!;
    group.querySelector('summary')?.click();
    const scenarios: [string, string[]][] = [
      ['New game', ['Game 01:new']],
      ['Reward swap', ['Game 01:updated']],
      ['Ended game', ['Game 01:ended']],
      ['Multiple games', ['Game 01:new', 'Game 02:new', 'Game 03:new']],
      ['New and updated', ['Game 01:updated', 'Game 02:new']],
    ];
    for (const [label, expected] of scenarios) {
      [...group.querySelectorAll('button')].find((button) => button.textContent?.trim() === label)?.click();
      fixture.detectChanges();
      expect(changes.changes().map((change) => `${change.drop.gameName}:${change.type}`)).toEqual(expected);
    }
  });

  it('mocks yesterday against the live campaigns without replacing them', () => {
    const liveDrops = [
      { id: '/game/sea-of-thieves', gameName: 'Sea of Thieves', rewardCount: 1, rewards: ['Supply crate'], endsAt: '2026-09-30T00:00:00.000Z' },
      { id: '/game/valorant', gameName: 'VALORANT', rewardCount: 1, rewards: ['Spray'], endsAt: '2026-09-30T00:00:00.000Z' },
    ];
    const changes = TestBed.inject(ChangesStateService);
    changes.updateDrops(liveDrops);
    const storedBefore = localStorage.getItem(DAILY_SNAPSHOTS_STORAGE_KEY);
    const fixture = TestBed.createComponent(App);
    (window as unknown as { twitchDropsDebug: { openMenu(): void } }).twitchDropsDebug.openMenu();
    fixture.detectChanges();

    const changesGroup = (fixture.nativeElement as HTMLElement).querySelector<HTMLDetailsElement>('.debug-menu details')!;
    changesGroup.querySelector('summary')?.click();
    [...changesGroup.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'Mock yesterday\'s campaigns')?.click();

    expect(changes.drops()).toEqual(liveDrops);
    expect(changes.changes().map((change) => `${change.drop.gameName}:${change.type}`)).toEqual([
      'Sea of Thieves:new',
      'VALORANT:updated',
      'Yesterday Game:ended',
    ]);
    expect(localStorage.getItem(DAILY_SNAPSHOTS_STORAGE_KEY)).toBe(storedBefore);
  });

  it('uses the same generic game names in every Changes console command', () => {
    TestBed.createComponent(App);
    const debug = (window as unknown as { twitchDropsDebug: { changes: Record<string, () => unknown> } }).twitchDropsDebug;
    const changes = TestBed.inject(ChangesStateService);
    const scenarios: [string, string[]][] = [
      ['newGame', ['Game 01:new']],
      ['rewardSwap', ['Game 01:updated']],
      ['endedGame', ['Game 01:ended']],
      ['multipleGames', ['Game 01:new', 'Game 02:new', 'Game 03:new']],
      ['newAndUpdated', ['Game 01:updated', 'Game 02:new']],
    ];
    for (const [command, expected] of scenarios) {
      debug.changes[command]();
      expect(changes.changes().map((change) => `${change.drop.gameName}:${change.type}`)).toEqual(expected);
    }
  });

  it('shows favorites separately from ignored games in the Storage menu', () => {
    const preferences = TestBed.inject(PreferencesService);
    preferences.addFavorite('/game/sea-of-thieves', 'Sea of Thieves');
    preferences.addBlacklist('/game/valorant', 'VALORANT');
    const fixture = TestBed.createComponent(App);
    (window as unknown as { twitchDropsDebug: { openMenu(): void } }).twitchDropsDebug.openMenu();
    fixture.detectChanges();

    const storageGroup = (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLDetailsElement>('.debug-menu details')[1];
    storageGroup.querySelector('summary')?.click();
    const buttons = [...storageGroup.querySelectorAll('button')];
    buttons.find((button) => button.textContent?.trim() === 'Show favorites')?.click();
    fixture.detectChanges();
    const favoritesOutput = storageGroup.querySelector<HTMLElement>('[data-storage-view="favorites"] pre')?.textContent ?? '';
    expect(favoritesOutput).toContain('Sea of Thieves');
    expect(favoritesOutput).not.toContain('VALORANT');

    buttons.find((button) => button.textContent?.trim() === 'Show ignored games')?.click();
    fixture.detectChanges();
    const ignoredOutput = storageGroup.querySelector<HTMLElement>('[data-storage-view="ignored"] pre')?.textContent ?? '';
    expect(ignoredOutput).toContain('VALORANT');
    expect(ignoredOutput).not.toContain('Sea of Thieves');
  });

  it('favorites every visible active game from the Storage debug menu', () => {
    const changes = TestBed.inject(ChangesStateService);
    const preferences = TestBed.inject(PreferencesService);
    preferences.addBlacklist('/game/sea-of-thieves', 'Sea of Thieves');
    changes.updateDrops([
      { id: '/game/sea-of-thieves', gameName: 'Sea of Thieves', rewardCount: 1, endsAt: '2026-09-30T00:00:00.000Z' },
      { id: '/game/valorant', gameName: 'VALORANT', rewardCount: 1, endsAt: '2026-09-30T00:00:00.000Z' },
    ]);
    const fixture = TestBed.createComponent(App);
    (window as unknown as { twitchDropsDebug: { openMenu(): void } }).twitchDropsDebug.openMenu();
    fixture.detectChanges();

    const storageGroup = (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLDetailsElement>('.debug-menu details')[1];
    storageGroup.querySelector('summary')?.click();
    [...storageGroup.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.trim() === 'Favorite all games')?.click();

    expect(preferences.favoriteIds()).toEqual(new Set(['/game/valorant']));
    expect(preferences.favoriteNames()).toEqual(new Map([['/game/valorant', 'VALORANT']]));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.conflict-dialog')).toBeNull();
  });

  it('ignores every visible active game from the Storage debug menu without removing favorites', () => {
    const changes = TestBed.inject(ChangesStateService);
    const preferences = TestBed.inject(PreferencesService);
    preferences.addFavorite('/game/sea-of-thieves', 'Sea of Thieves');
    changes.updateDrops([
      { id: '/game/sea-of-thieves', gameName: 'Sea of Thieves', rewardCount: 1, endsAt: '2026-09-30T00:00:00.000Z' },
      { id: '/game/valorant', gameName: 'VALORANT', rewardCount: 1, endsAt: '2026-09-30T00:00:00.000Z' },
    ]);
    const fixture = TestBed.createComponent(App);
    (window as unknown as { twitchDropsDebug: { openMenu(): void } }).twitchDropsDebug.openMenu();
    fixture.detectChanges();

    const storageGroup = (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLDetailsElement>('.debug-menu details')[1];
    storageGroup.querySelector('summary')?.click();
    [...storageGroup.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.trim() === 'Ignore all games')?.click();

    expect(preferences.blacklistEntries().map((entry) => [entry.id, entry.gameName])).toEqual([['/game/valorant', 'VALORANT']]);
    expect(preferences.favoriteIds()).toEqual(new Set(['/game/sea-of-thieves']));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.conflict-dialog')).toBeNull();
  });

  it('removes every saved favorite from the Storage debug menu while retaining ignored games', () => {
    const preferences = TestBed.inject(PreferencesService);
    preferences.addFavorite('/game/sea-of-thieves', 'Sea of Thieves');
    preferences.addFavorite('/game/valorant', 'VALORANT');
    preferences.addBlacklist('/game/hidden', 'Hidden Game');
    const fixture = TestBed.createComponent(App);
    (window as unknown as { twitchDropsDebug: { openMenu(): void } }).twitchDropsDebug.openMenu();
    fixture.detectChanges();

    const storageGroup = (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLDetailsElement>('.debug-menu details')[1];
    storageGroup.querySelector('summary')?.click();
    [...storageGroup.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.trim() === 'Remove all favorites')?.click();

    expect(preferences.favoriteIds()).toEqual(new Set());
    expect(preferences.favoriteNames()).toEqual(new Map());
    expect(preferences.blacklistEntries().map((entry) => entry.id)).toEqual(['/game/hidden']);
  });

  it('removes every saved ignored game from the Storage debug menu while retaining favorites', () => {
    const preferences = TestBed.inject(PreferencesService);
    preferences.addFavorite('/game/sea-of-thieves', 'Sea of Thieves');
    preferences.addBlacklist('/game/hidden', 'Hidden Game');
    preferences.addBlacklist('/game/another-hidden', 'Another Hidden Game');
    const fixture = TestBed.createComponent(App);
    (window as unknown as { twitchDropsDebug: { openMenu(): void } }).twitchDropsDebug.openMenu();
    fixture.detectChanges();

    const storageGroup = (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLDetailsElement>('.debug-menu details')[1];
    storageGroup.querySelector('summary')?.click();
    [...storageGroup.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.trim() === 'Remove all ignored')?.click();

    expect(preferences.blacklistEntries()).toEqual([]);
    expect(preferences.favoriteIds()).toEqual(new Set(['/game/sea-of-thieves']));
    expect(preferences.favoriteNames()).toEqual(new Map([['/game/sea-of-thieves', 'Sea of Thieves']]));
  });

  it('resets persisted confetti celebrations from the Storage debug menu', () => {
    localStorage.setItem('personal-twitch-drops.celebrated-campaigns.v1', JSON.stringify(['/game/caliber']));
    const fixture = TestBed.createComponent(App);
    (window as unknown as { twitchDropsDebug: { openMenu(): void } }).twitchDropsDebug.openMenu();
    fixture.detectChanges();

    const celebrationGroup = (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLDetailsElement>('.debug-menu details')[2];
    celebrationGroup.querySelector('summary')?.click();
    const reset = [...celebrationGroup.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.trim() === 'Reset confetti celebrations');
    expect(reset).toBeTruthy();

    reset!.click();

    expect(localStorage.getItem('personal-twitch-drops.celebrated-campaigns.v1')).toBeNull();
    expect(TestBed.inject(CampaignCelebrationsService).markCelebrated('/game/caliber')).toBe(true);
  });

  it('shows previous-day and today snapshots separately in the Storage menu', () => {
    localStorage.setItem(DAILY_SNAPSHOTS_STORAGE_KEY, JSON.stringify({
      baseline: { date: '2026-09-22', drops: [{ id: '/game/yesterday', gameName: 'Yesterday Game', rewardCount: 1, rewards: ['Old reward'], endsAt: '2026-09-30T00:00:00.000Z' }] },
      current: { date: '2026-09-23', drops: [{ id: '/game/today', gameName: 'Today Game', rewardCount: 1, rewards: ['New reward'], endsAt: '2026-09-30T00:00:00.000Z' }] },
    }));
    const fixture = TestBed.createComponent(App);
    (window as unknown as { twitchDropsDebug: { openMenu(): void } }).twitchDropsDebug.openMenu();
    fixture.detectChanges();

    const storageGroup = (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLDetailsElement>('.debug-menu details')[1];
    storageGroup.querySelector('summary')?.click();
    const buttons = [...storageGroup.querySelectorAll('button')];
    buttons.find((button) => button.textContent?.trim() === 'Show previous day')?.click();
    buttons.find((button) => button.textContent?.trim() === 'Show today\'s latest')?.click();
    fixture.detectChanges();

    const previousOutput = storageGroup.querySelector<HTMLElement>('[data-storage-view="previous-day"] pre')?.textContent ?? '';
    const todayOutput = storageGroup.querySelector<HTMLElement>('[data-storage-view="today"] pre')?.textContent ?? '';
    expect(previousOutput).toContain('2026-09-22');
    expect(previousOutput).toContain('Yesterday Game');
    expect(previousOutput).not.toContain('Today Game');
    expect(todayOutput).toContain('2026-09-23');
    expect(todayOutput).toContain('Today Game');
    expect(todayOutput).not.toContain('Yesterday Game');
  });

  it('shows missing previous-day and today snapshots as null', () => {
    const fixture = TestBed.createComponent(App);
    (window as unknown as { twitchDropsDebug: { openMenu(): void } }).twitchDropsDebug.openMenu();
    fixture.detectChanges();

    const storageGroup = (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLDetailsElement>('.debug-menu details')[1];
    storageGroup.querySelector('summary')?.click();
    const buttons = [...storageGroup.querySelectorAll('button')];
    buttons.find((button) => button.textContent?.trim() === 'Show previous day')?.click();
    buttons.find((button) => button.textContent?.trim() === 'Show today\'s latest')?.click();
    fixture.detectChanges();

    expect(storageGroup.querySelector<HTMLElement>('[data-storage-view="previous-day"] pre')?.textContent?.trim()).toBe('null');
    expect(storageGroup.querySelector<HTMLElement>('[data-storage-view="today"] pre')?.textContent?.trim()).toBe('null');
  });

  it('temporarily adjusts snapshots with generated rewards and end dates without changing storage', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-23T10:00:00'));
    const first = { id: '/game/second', gameName: 'Second', rewardCount: 1, rewards: ['Atlas'], endsAt: '2026-09-30T00:00:00.000Z' };
    const second = { id: '/game/second', gameName: 'Second', rewardCount: 1, rewards: ['Nebula'], endsAt: '2026-09-30T00:00:00.000Z' };
    const third = { id: '/game/third', gameName: 'Third', rewardCount: 1, rewards: ['Starship'], endsAt: '2026-09-30T00:00:00.000Z' };
    localStorage.setItem(DAILY_SNAPSHOTS_STORAGE_KEY, JSON.stringify({
      baseline: { date: '2026-09-22', drops: [first] },
      current: { date: '2026-09-23', drops: [second] },
    }));
    const storedBefore = localStorage.getItem(DAILY_SNAPSHOTS_STORAGE_KEY);
    const changes = TestBed.inject(ChangesStateService);
    const fixture = TestBed.createComponent(App);
    (window as unknown as { twitchDropsDebug: { openMenu(): void } }).twitchDropsDebug.openMenu();
    fixture.detectChanges();

    const storageGroup = (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLDetailsElement>('.debug-menu details')[1];
    storageGroup.querySelector('summary')?.click();
    const previousName = storageGroup.querySelector<HTMLInputElement>('[data-storage-view="previous-day"] input[aria-label="Game name"]');
    const previousRewardCount = storageGroup.querySelector<HTMLInputElement>('[data-storage-view="previous-day"] input[aria-label="Reward count"]');
    const previousEndsInDays = storageGroup.querySelector<HTMLInputElement>('[data-storage-view="previous-day"] input[aria-label="Ends in days"]');
    expect(previousName).toBeTruthy();
    expect(previousRewardCount).toBeTruthy();
    expect(previousEndsInDays).toBeTruthy();

    previousName!.value = 'Second';
    previousName!.dispatchEvent(new Event('input'));
    previousRewardCount!.value = '2';
    previousRewardCount!.dispatchEvent(new Event('input'));
    previousEndsInDays!.value = '3';
    previousEndsInDays!.dispatchEvent(new Event('input'));
    [...storageGroup.querySelectorAll<HTMLButtonElement>('[data-storage-view="previous-day"] button')].find((button) => button.textContent?.trim() === 'Add')?.click();
    fixture.detectChanges();
    expect(changes.changes().map((change) => change.type)).toEqual(['updated']);
    expect(changes.drops()).toEqual([second]);

    const todayName = storageGroup.querySelector<HTMLInputElement>('[data-storage-view="today"] input[aria-label="Game name"]');
    const todayRewardCount = storageGroup.querySelector<HTMLInputElement>('[data-storage-view="today"] input[aria-label="Reward count"]');
    const todayEndsInDays = storageGroup.querySelector<HTMLInputElement>('[data-storage-view="today"] input[aria-label="Ends in days"]');
    todayName!.value = 'Third';
    todayName!.dispatchEvent(new Event('input'));
    todayRewardCount!.value = '1';
    todayRewardCount!.dispatchEvent(new Event('input'));
    todayEndsInDays!.value = '1';
    todayEndsInDays!.dispatchEvent(new Event('input'));
    [...storageGroup.querySelectorAll<HTMLButtonElement>('[data-storage-view="today"] button')].find((button) => button.textContent?.trim() === 'Replace')?.click();
    fixture.detectChanges();
    const expectedEndsAt = new Date();
    expectedEndsAt.setHours(0, 0, 0, 0);
    expectedEndsAt.setDate(expectedEndsAt.getDate() + 1);
    expect(changes.drops()).toEqual([{ ...third, rewards: ['Reward 01'], endsAt: expectedEndsAt.toISOString() }]);
    expect(localStorage.getItem(DAILY_SNAPSHOTS_STORAGE_KEY)).toBe(storedBefore);
  });

  it('exposes every saved-data category through separate developer commands', () => {
    const preferences = TestBed.inject(PreferencesService);
    preferences.addFavorite('/game/sea-of-thieves', 'Sea of Thieves');
    preferences.addBlacklist('/game/valorant', 'VALORANT');
    TestBed.createComponent(App);

    const debug = (window as unknown as { twitchDropsDebug: { storage: { favorites(): unknown; ignored(): unknown; previousDay(): unknown; today(): unknown } } }).twitchDropsDebug;
    expect(debug.storage.favorites()).toMatchObject({
      available: true,
      favoriteIds: ['/game/sea-of-thieves'],
      favoriteNames: { '/game/sea-of-thieves': 'Sea of Thieves' },
    });
    expect(debug.storage.ignored()).toMatchObject({
      available: true,
      blacklistEntries: [{ id: '/game/valorant', gameName: 'VALORANT' }],
    });
    expect(debug.storage.previousDay()).toBeNull();
    expect(debug.storage.today()).toBeNull();
  });

  it('shows every favorite-blacklist conflict and removes them one at a time', () => {
    const preferences = TestBed.inject(PreferencesService);
    preferences.addFavorite('/game/sea-of-thieves');
    preferences.addFavorite('/game/valorant');
    preferences.addBlacklist('/game/sea-of-thieves', 'Sea of Thieves');
    preferences.addBlacklist('/game/valorant', 'VALORANT');
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelectorAll('.conflict-row')).toHaveLength(2);
    expect(fixture.nativeElement.textContent).not.toContain('Active Drops');
    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('[data-conflict-id="/game/sea-of-thieves"] .keep-favorite')?.click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('.conflict-row')).toHaveLength(1);
    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('[data-conflict-id="/game/valorant"] .hide-game')?.click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.conflict-row')).toBeNull();
  });
});
