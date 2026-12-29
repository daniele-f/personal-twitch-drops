import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, Subject, throwError } from 'rxjs';
import { ChangesStateService } from '../changes/changes-state.service';
import { CollectedRewardsService } from '../drops/collected-rewards.service';
import { ActiveDrop } from '../drops/active-drop';
import { DropsProvider } from '../drops/drops-provider';
import { CelebrationConfettiService } from '../drops/celebration-confetti.service';
import { PREFERENCES_STORAGE } from '../preferences/preferences-storage';
import { PreferencesService } from '../preferences/preferences.service';
import { DropListComponent } from './drop-list';

describe('DropListComponent', () => {
  let fixture: ComponentFixture<DropListComponent>;
  const loadDropDetails = vi.fn();
  const sea: ActiveDrop = { id: '/game/sea-of-thieves', gameName: 'Sea of Thieves', rewardCount: 8, rewards: ['Coral Crown', 'Sailor’s Chest'], endsAt: '2026-09-28T12:00:00.000Z', imageUrl: 'https://cdn.example.test/sea.png', publisher: 'Rare', watchDuration: '1h–4h watch' };
  const valorant: ActiveDrop = { id: '/game/valorant', gameName: 'VALORANT', rewardCount: 1, endsAt: '2026-09-29T12:00:00.000Z' };

  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();
    loadDropDetails.mockReset();
    loadDropDetails.mockReturnValue(of({ requirementByReward: {}, badgeRewardNames: [] }));
    await TestBed.configureTestingModule({
      imports: [DropListComponent],
      providers: [provideRouter([]), { provide: PREFERENCES_STORAGE, useValue: localStorage }, { provide: DropsProvider, useValue: { loadDropDetails } }, { provide: CelebrationConfettiService, useValue: { launch: vi.fn() } }],
    }).compileComponents();
    fixture = TestBed.createComponent(DropListComponent);
  });

  function render(favoriteDrops: readonly ActiveDrop[] = [], activeDrops: readonly ActiveDrop[] = [sea]): void {
    fixture.componentRef.setInput('favoriteDrops', favoriteDrops);
    fixture.componentRef.setInput('activeDrops', activeDrops);
    fixture.componentRef.setInput('loading', false);
    fixture.detectChanges();
  }

  function sortBy(key: string) {
    const field = fixture.nativeElement.querySelector('.drop-order select') as HTMLSelectElement;
    field.value = key;
    field.dispatchEvent(new Event('change'));
    fixture.detectChanges();
  }

  function ids() {
    return Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('li[data-drop-id]'), row => row.getAttribute('data-drop-id'));
  }

  it('reverses name order and restores it with the toolbar in Favorites', () => {
    render([], [valorant, sea]);
    sortBy('name');
    expect(ids()).toEqual([sea.id, valorant.id]);
    fixture.nativeElement.querySelector('.drop-order button').click();
    fixture.detectChanges();
    expect(ids()).toEqual([valorant.id, sea.id]);
    fixture.destroy();
    fixture = TestBed.createComponent(DropListComponent);
    render([sea, valorant], []);
    expect(ids()).toEqual([valorant.id, sea.id]);
    const button = fixture.nativeElement.querySelector('.drop-order button') as HTMLButtonElement;
    expect(button.nextElementSibling?.tagName).toBe('SELECT');
    expect(button.textContent?.trim()).toBe('');
    expect(button.querySelector('svg')).toBeTruthy();
    expect(button.getAttribute('aria-label')).toContain('Z to A');
    button.click();
    fixture.detectChanges();
    expect(button.title).toContain('Sort order: A to Z');
    expect(ids()).toEqual([sea.id, valorant.id]);
  });

  it('keeps the arrow direction across sort fields until explicitly reversed', () => {
    render([], [sea, valorant]);
    const button = fixture.nativeElement.querySelector('.drop-order button') as HTMLButtonElement;
    const arrow = () => button.querySelector('path')?.getAttribute('d');
    const up = arrow();
    sortBy('completion');
    expect(arrow()).toBe(up);
    expect(button.title).toContain('Sort order: Least first');
    button.click();
    fixture.detectChanges();
    const down = arrow();
    expect(down).not.toBe(up);
    for (const key of ['name', 'added', 'updated', 'time']) {
      sortBy(key);
      expect(arrow()).toBe(down);
    }
    expect(ids()).toEqual([valorant.id, sea.id]);
  });

  it.each(['favorite', 'active'])('keeps an edited %s in place through collapse until sorting again', section => {
    const drops = [sea, { ...valorant, rewards: ['Skin'] }];
    if (section === 'favorite') render(drops, []);
    else render([], drops);
    sortBy('completion');
    const toggle = fixture.nativeElement.querySelector('.drop-title button') as HTMLButtonElement;
    toggle.click();
    fixture.detectChanges();
    const checkbox = fixture.nativeElement.querySelector('.reward-collection-checkbox') as HTMLInputElement;
    for (const checked of [true, false, true]) {
      checkbox.click();
      fixture.detectChanges();
      expect(checkbox.checked).toBe(checked);
      expect(ids()).toEqual([sea.id, valorant.id]);
      expect(toggle.getAttribute('aria-expanded')).toBe('true');
    }
    toggle.click();
    fixture.detectChanges();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(ids()).toEqual([sea.id, valorant.id]);
    sortBy('name');
    sortBy('completion');
    expect(ids()).toEqual([valorant.id, sea.id]);
  });

  it('holds multiple edited cards in place until the list refreshes', () => {
    render([], [{ ...sea, rewardCount: 2 }, { ...valorant, rewardCount: 2, rewards: ['Skin', 'Badge'] }]);
    sortBy('completion');
    for (const id of [sea.id, valorant.id]) {
      const card = fixture.nativeElement.querySelector(`li[data-drop-id="${id}"]`) as HTMLElement;
      card.querySelector<HTMLButtonElement>('.drop-title button')!.click();
      fixture.detectChanges();
      card.querySelector<HTMLElement>(id === sea.id ? '.mark-all-collected' : '.reward-collection-checkbox')!.click();
      fixture.detectChanges();
      expect(ids()).toEqual([sea.id, valorant.id]);
    }
    fixture.componentRef.setInput('favoritePreloadRequestId', 2);
    fixture.detectChanges();
    expect(ids()).toEqual([valorant.id, sea.id]);
  });

  it('orders by fraction collected and reacts to newly collected rewards', () => {
    const rewards = TestBed.inject(CollectedRewardsService);
    rewards.setCollected(sea.id, 'Coral Crown', true);
    render([], [sea, { ...valorant, rewards: ['Skin'] }]);
    sortBy('completion');
    fixture.nativeElement.querySelector('.drop-order button').click();
    fixture.detectChanges();
    expect(ids()).toEqual([sea.id, valorant.id]);
    rewards.setCollected(valorant.id, 'Skin', true);
    fixture.detectChanges();
    expect(ids()).toEqual([valorant.id, sea.id]);
  });

  it('distinguishes a new campaign from a later reward change', () => {
    const changes = TestBed.inject(ChangesStateService);
    const clock = vi.spyOn(Date, 'now');
    try {
      clock.mockReturnValue(1000);
      changes.updateDrops([sea]);
      clock.mockReturnValue(2000);
      changes.updateDrops([sea, valorant]);
      clock.mockReturnValue(3000);
      changes.updateDrops([{ ...sea, rewards: ['Crown'] }, valorant]);
      render([], [sea, valorant]);
      fixture.nativeElement.querySelector('.drop-order button').click();
      fixture.detectChanges();
      sortBy('added');
      expect(ids()).toEqual([valorant.id, sea.id]);
      sortBy('updated');
      expect(ids()).toEqual([sea.id, valorant.id]);
    } finally { clock.mockRestore(); }
  });

  function rewardFilterSwitches(scope: ParentNode = fixture.nativeElement): NodeListOf<HTMLInputElement> {
    const trigger = scope.querySelector<HTMLButtonElement>('.reward-filter-trigger')!;
    if (trigger.getAttribute('aria-expanded') === 'false') trigger.click();
    fixture.detectChanges();
    return scope.querySelectorAll<HTMLInputElement>('.reward-filter-menu input[type="checkbox"]');
  }

  it('opens name history on favorite and ignored cards without opening rewards', () => {
    const preferences = TestBed.inject(PreferencesService);
    preferences.addFavorite(sea.id, 'Old favorite title');
    preferences.addBlacklist(valorant.id, 'Old ignored title');
    preferences.rememberGameNames([sea, valorant]);
    fixture.componentRef.setInput('searchActive', true);
    fixture.componentRef.setInput('ignoredDropIds', new Set([valorant.id]));
    render([sea], [valorant]);

    const cards = (fixture.nativeElement as HTMLElement).querySelectorAll('article.drop-row');
    expect(cards.length).toBe(2);
    for (const [card, oldName] of [[cards[0], 'Old favorite title'], [cards[1], 'Old ignored title']] as const) {
      const panel = card.querySelector<HTMLElement>('app-game-name-history [popover]')!;
      expect(panel.hidden).toBe(true);
      card.querySelector<HTMLButtonElement>('app-game-name-history button')!.click();
      fixture.detectChanges();
      expect(panel.hidden).toBe(false);
      expect(panel.querySelector('ul')?.textContent).toBe(oldName);
      expect(card.classList.contains('drop-row--expanded')).toBe(false);
    }
  });

  it('hides emotes independently and restores them when the filter is cleared', () => {
    const campaign = { ...sea, rewards: ['Badge Reward', 'Emote Reward'] };
    loadDropDetails.mockReturnValue(of({ requirementByReward: {}, badgeRewardNames: ['Badge Reward'], emoteRewardNames: ['Emote Reward'] }));
    render([campaign], []);
    fixture.nativeElement.querySelector('.favorite-details-toggle').click();
    fixture.detectChanges();
    const emoteSwitch = rewardFilterSwitches()[2];
    expect(emoteSwitch).toBeDefined();
    emoteSwitch.click();
    fixture.detectChanges();
    expect([...fixture.nativeElement.querySelectorAll('.reward-name')].map((reward: Element) => reward.textContent?.trim())).toEqual(['Badge Reward']);
    expect(JSON.parse(localStorage.getItem('personal-twitch-drops.display-preferences.v1')!).showEmotes).toBe(true);
    emoteSwitch.click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('.reward-name').length).toBe(2);
  });

  it('reuses active campaign details when the list is recreated within five minutes', () => {
    render();
    expect(loadDropDetails).toHaveBeenCalledTimes(1);
    fixture.destroy();

    fixture = TestBed.createComponent(DropListComponent);
    render();

    expect(loadDropDetails).toHaveBeenCalledTimes(1);
  });

  it('hides Favorites when empty and renders active Drops', () => {
    render();
    expect(fixture.nativeElement.querySelector('.favorites-section')).toBeFalsy();
    expect(fixture.nativeElement.textContent).toContain('Sea of Thieves');
  });

  it('labels an upcoming campaign with its start countdown', () => {
    const startsAt = new Date(Date.now() + 90 * 60_000).toISOString();
    const endsAt = new Date(Date.now() + 10 * 24 * 60 * 60_000).toISOString();
    const upcoming = {
      id: '/game/hitman-world-of-assassination',
      gameName: 'HITMAN World of Assassination',
      rewardCount: 1,
      startsAt,
      endsAt,
    } as ActiveDrop;
    render([], [upcoming]);

    const countdown = (fixture.nativeElement as HTMLElement).querySelector('[data-drop-id="/game/hitman-world-of-assassination"] time');
    expect(countdown?.textContent?.trim()).toBe('Starts in 1h 30m — Ends in 10d');
    expect(countdown?.getAttribute('datetime')).toBe(startsAt);

    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.active-details-toggle--card')!.click();
    fixture.detectChanges();

    const campaignDate = (fixture.nativeElement as HTMLElement).querySelector<HTMLTimeElement>('.drop-end-time');
    expect(campaignDate?.textContent?.trim()).toMatch(/^Ends /);
    expect(campaignDate?.getAttribute('datetime')).toBe(endsAt);
    expect(campaignDate?.title).toBeTruthy();
  });

  it('places upcoming campaigns before active campaigns in both lists', () => {
    const startsSoon = new Date(Date.now() + 60 * 60_000).toISOString();
    const startsLater = new Date(Date.now() + 2 * 60 * 60_000).toISOString();
    const endsLater = new Date(Date.now() + 3 * 24 * 60 * 60_000).toISOString();
    const upcomingSoon = { ...sea, id: '/game/upcoming-soon', gameName: 'Upcoming Soon', startsAt: startsSoon, endsAt: endsLater } as ActiveDrop;
    const upcomingLater = { ...sea, id: '/game/upcoming-later', gameName: 'Upcoming Later', startsAt: startsLater, endsAt: endsLater } as ActiveDrop;
    const active = { ...sea, id: '/game/active', gameName: 'Active', endsAt: endsLater } as ActiveDrop;
    const expectedOrder = ['/game/upcoming-soon', '/game/upcoming-later', '/game/active'];

    render([active, upcomingLater, upcomingSoon], [active, upcomingLater, upcomingSoon]);

    const page = fixture.nativeElement as HTMLElement;
    expect([...page.querySelectorAll('.favorites-section [data-drop-id]')].map((row) => row.getAttribute('data-drop-id'))).toEqual(expectedOrder);
    expect([...page.querySelectorAll('.active-section [data-drop-id]')].map((row) => row.getAttribute('data-drop-id'))).toEqual(expectedOrder);
  });

  it('labels the upcoming and started campaign groups in both lists only when both groups exist', () => {
    const upcoming = { ...sea, id: '/game/upcoming', gameName: 'Upcoming', startsAt: new Date(Date.now() + 60 * 60_000).toISOString() } as ActiveDrop;
    const started = { ...sea, id: '/game/started', gameName: 'Started' } as ActiveDrop;

    render([started, upcoming], [started, upcoming]);

    const page = fixture.nativeElement as HTMLElement;
    expect(page.querySelector('.favorites-section .campaign-group-label--upcoming')?.textContent).toContain('Upcoming');
    expect(page.querySelector('.favorites-section .campaign-group-label--started')?.textContent).toContain('Now live');
    expect(page.querySelector('.active-section .campaign-group-label--upcoming')?.textContent).toContain('Upcoming');
    expect(page.querySelector('.active-section .campaign-group-label--started')?.textContent).toContain('Now live');

    render([started], [upcoming]);

    expect(page.querySelectorAll('.campaign-group-label')).toHaveLength(0);
  });

  it('shows a No active Drops heading with right-aligned controls when no drops are visible', () => {
    render([], []);

    const heading = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('.active-section .section-heading');
    expect(heading?.querySelector('h2')?.textContent?.trim()).toBe('No active Drops');
    expect(heading?.querySelector('.section-heading-actions')).toBeTruthy();
  });

  it('marks a newly active game with a New pill', () => {
    fixture.componentRef.setInput('newDropIds', new Set(['/game/sea-of-thieves']));
    render();

    expect(fixture.nativeElement.querySelector('[data-drop-id="/game/sea-of-thieves"]')?.textContent).toContain('New');
  });

  it('marks an updated game with an Updated pill before its favorite star', () => {
    fixture.componentRef.setInput('updatedDropIds', new Set(['/game/sea-of-thieves']));
    render();

    const row = (fixture.nativeElement as HTMLElement).querySelector('[data-drop-id="/game/sea-of-thieves"]');
    expect(row?.textContent).toContain('Updated');
    expect(row?.querySelector('.updated-pill')?.compareDocumentPosition(row.querySelector('.favorite-star')!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('keeps the unfavorite star beside a changed favorite tag', () => {
    fixture.componentRef.setInput('newDropIds', new Set(['/game/sea-of-thieves']));
    render([sea], []);

    const row = (fixture.nativeElement as HTMLElement).querySelector('[data-drop-id="/game/sea-of-thieves"]');
    expect(row?.querySelector('.new-pill')?.textContent).toBe('New');
    expect(row?.querySelector('.favorite-star')).toBeTruthy();
  });

  it('places favorite tags, star, and disclosure chevron in the active-row action order', () => {
    fixture.componentRef.setInput('updatedDropIds', new Set(['/game/sea-of-thieves']));
    render([sea], []);

    const rowEnd = (fixture.nativeElement as HTMLElement).querySelector('[data-drop-id="/game/sea-of-thieves"] .row-end')!;
    const actions = rowEnd.querySelector('.row-actions')!;
    expect([...rowEnd.children].map((element) => element.className)).toEqual(['updated-pill', 'row-actions']);
    expect([...actions.children].map((element) => element.className)).toEqual([
      'favorite-star favorite-star--selected',
      'favorite-details-toggle favorite-details-toggle--icon',
    ]);
  });

  it('keeps a changed game tag and its actions in one row-end group', () => {
    fixture.componentRef.setInput('updatedDropIds', new Set(['/game/sea-of-thieves']));
    render();

    const rowEnd = fixture.nativeElement.querySelector('[data-drop-id="/game/sea-of-thieves"] .row-end');
    expect(rowEnd?.querySelector('.updated-pill')).toBeTruthy();
    expect(rowEnd?.querySelector('.favorite-star')).toBeTruthy();
    expect(rowEnd?.querySelector('.blacklist-button')).toBeTruthy();
  });

  it('uses a fixed SVG icon for the active-row ignore action', () => {
    render();

    const ignoreButton = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.active-section .blacklist-button');
    const icon = ignoreButton?.querySelector<SVGElement>('.blacklist-button__icon');
    expect(icon?.getAttribute('viewBox')).toBe('0 0 24 24');
    expect(icon?.querySelector('circle')).toBeTruthy();
    expect(icon?.querySelector('path')).toBeTruthy();
  });

  it('renders Favorites before Active Drops without duplicating rows', () => {
    render([sea], [valorant]);
    const headings = [...fixture.nativeElement.querySelectorAll('h2')].map((heading: HTMLElement) => heading.textContent?.trim());
    expect(headings).toEqual(['Favorites (1)', 'Active Drops (1)']);
    expect(fixture.nativeElement.querySelectorAll('[data-drop-id="/game/sea-of-thieves"]')).toHaveLength(1);
  });

  it('marks an individual reward collected when its card is clicked', () => {
    render([sea], []);
    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('[data-drop-id="/game/sea-of-thieves"] .favorite-details-toggle--card')!.click();
    fixture.detectChanges();

    const reward = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('.reward-card')!;
    const checkbox = reward.querySelector<HTMLInputElement>('input[aria-label="Mark Coral Crown as collected"]')!;
    reward.click();
    fixture.detectChanges();

    expect(checkbox.checked).toBe(true);
    expect(reward.classList).toContain('reward-card--collected');
    expect(localStorage.getItem('personal-twitch-drops.collected-rewards.v1')).toBe(JSON.stringify({ '/game/sea-of-thieves': ['Coral Crown'] }));
  });

  it('replaces a collected reward requirement with a green pill and restores it when uncollected', () => {
    loadDropDetails.mockReturnValue(of({ requirementByReward: { 'Coral Crown': 'Watch 2h' }, badgeRewardNames: [] }));
    render([sea], []);
    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('[data-drop-id="/game/sea-of-thieves"] .favorite-details-toggle--card')!.click();
    fixture.detectChanges();

    const reward = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('.reward-card')!;
    expect(reward.querySelector('.reward-requirement')?.textContent?.replace(/\s+/g, ' ').trim()).toBe('Watch 2h');

    reward.click();
    fixture.detectChanges();

    const collected = reward.querySelector<HTMLElement>('.reward-requirement')!;
    expect(collected.textContent?.trim()).toBe('Collected');
    expect(collected.classList).toContain('reward-requirement--collected');

    reward.click();
    fixture.detectChanges();

    expect(reward.querySelector('.reward-requirement')?.textContent?.replace(/\s+/g, ' ').trim()).toBe('Watch 2h');
  });

  it('shows collected progress in the campaign subtitle', () => {
    render([sea], []);
    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('[data-drop-id="/game/sea-of-thieves"] .favorite-details-toggle--card')!.click();
    fixture.detectChanges();

    (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('.reward-card')!.click();
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).querySelector('[data-drop-id="/game/sea-of-thieves"] .drop-copy p')?.textContent).toContain('1/8 rewards');
  });

  it('updates the active banner as filters hide and reveal the last missing reward', () => {
    loadDropDetails.mockReturnValue(of({ requirementByReward: {}, badgeRewardNames: ['Badge'] }));
    render([], [{ ...sea, rewardCount: 2, rewards: ['Crown', 'Badge'] }]);
    const banner = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('.drop-row--active')!;
    banner.querySelector<HTMLButtonElement>('.active-details-toggle--card')!.click();
    fixture.detectChanges();
    fixture.nativeElement.querySelector('[aria-label="Mark Crown as collected"]').click();
    fixture.detectChanges();
    expect(banner.dataset['completion']).toBeUndefined();

    rewardFilterSwitches()[1].click();
    fixture.detectChanges();
    expect(banner.dataset['completion']).toBe('visible');

    rewardFilterSwitches()[1].click();
    fixture.detectChanges();
    expect(banner.dataset['completion']).toBeUndefined();
    fixture.nativeElement.querySelector('[aria-label="Mark Badge as collected"]').click();
    fixture.detectChanges();
    rewardFilterSwitches()[1].click();
    fixture.detectChanges();
    expect(banner.dataset['completion']).toBe('all');
  });

  it('marks all rewards for the expanded campaign collected from the game-links row', () => {
    render([sea], []);
    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('[data-drop-id="/game/sea-of-thieves"] .favorite-details-toggle--card')!.click();
    fixture.detectChanges();

    const button = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.mark-all-collected')!;
    button.click();
    fixture.detectChanges();

    expect([...((fixture.nativeElement as HTMLElement).querySelectorAll<HTMLInputElement>('.reward-collection-checkbox'))].every((checkbox) => checkbox.checked)).toBe(true);
    expect(fixture.nativeElement.querySelectorAll('.reward-card--collected')).toHaveLength(2);
    expect(button.textContent?.trim()).toBe('Clear collected');
    expect(fixture.nativeElement.querySelector('.drop-row--favorite').dataset.completion).toBe('all');

    button.click();
    fixture.detectChanges();

    expect([...((fixture.nativeElement as HTMLElement).querySelectorAll<HTMLInputElement>('.reward-collection-checkbox'))].every((checkbox) => !checkbox.checked)).toBe(true);
    expect(button.textContent?.trim()).toBe('Mark all collected');
    expect(fixture.nativeElement.querySelector('.drop-row--favorite').dataset.completion).toBeUndefined();
  });

  it('marks only rewards shown by the reward filters collected', () => {
    const filteredCampaign = { ...sea, rewards: ['Visible Reward', 'Subscriber Reward', 'Badge Reward'] } as ActiveDrop;
    loadDropDetails.mockReturnValue(of({
      requirementByReward: { 'Subscriber Reward': '1 sub' },
      badgeRewardNames: ['Badge Reward'],
    }));
    render([filteredCampaign], []);
    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('[data-drop-id="/game/sea-of-thieves"] .favorite-details-toggle--card')!.click();
    fixture.detectChanges();

    rewardFilterSwitches()[0].click();
    rewardFilterSwitches()[1].click();
    fixture.detectChanges();

    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.mark-all-collected')!.click();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelectorAll('.reward-card--collected')).toHaveLength(1);
    expect(localStorage.getItem('personal-twitch-drops.collected-rewards.v1')).toBe(JSON.stringify({ '/game/sea-of-thieves': ['Visible Reward'] }));
  });

  function uncheckAndRecheckReward(): void {
    for (const checked of [false, true]) {
      const checkbox = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>('.reward-collection-checkbox')!;
      checkbox.click();
      fixture.detectChanges();
      expect(checkbox.checked).toBe(checked);
    }
  }

  it('launches confetti once for visible rewards and once for the full campaign', () => {
    const launch = vi.spyOn(TestBed.inject(CelebrationConfettiService), 'launch');
    const filteredCampaign = { ...sea, rewards: ['Visible Reward', 'Subscriber Reward', 'Badge Reward'] } as ActiveDrop;
    loadDropDetails.mockReturnValue(of({
      requirementByReward: { 'Subscriber Reward': '1 sub' },
      badgeRewardNames: ['Badge Reward'],
    }));
    render([filteredCampaign], []);
    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('[data-drop-id="/game/sea-of-thieves"] .favorite-details-toggle--card')!.click();
    fixture.detectChanges();

    rewardFilterSwitches()[0].click();
    rewardFilterSwitches()[1].click();
    fixture.detectChanges();

    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.mark-all-collected')!.click();
    fixture.detectChanges();
    expect(launch).toHaveBeenCalledOnce();

    uncheckAndRecheckReward();
    expect(launch).toHaveBeenCalledOnce();

    rewardFilterSwitches()[0].click();
    rewardFilterSwitches()[1].click();
    fixture.detectChanges();
    expect(launch).toHaveBeenCalledOnce();
    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.mark-all-collected')!.click();
    fixture.detectChanges();

    expect(launch).toHaveBeenCalledTimes(2);
  });

  it('does not celebrate full completion again as visible completion after a recheck', () => {
    const launch = vi.spyOn(TestBed.inject(CelebrationConfettiService), 'launch');
    render([sea], []);
    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('[data-drop-id="/game/sea-of-thieves"] .favorite-details-toggle--card')!.click();
    fixture.detectChanges();

    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.mark-all-collected')!.click();
    fixture.detectChanges();

    expect(launch).toHaveBeenCalledOnce();
    uncheckAndRecheckReward();
    expect(launch).toHaveBeenCalledOnce();
  });

  it('shows the visible drop total beside each section heading', () => {
    const secondActiveDrop = { ...valorant, id: '/game/apex-legends', gameName: 'Apex Legends' } as ActiveDrop;
    render([sea], [valorant, secondActiveDrop]);

    const headings = [...fixture.nativeElement.querySelectorAll('h2')].map((heading: HTMLElement) => heading.textContent?.trim());
    expect(headings).toEqual(['Favorites (1)', 'Active Drops (2)']);
  });

  it('links the Favorites manage action to the favorites preferences section', () => {
    render([sea], []);

    const manage = (fixture.nativeElement as HTMLElement).querySelector<HTMLAnchorElement>('.favorites-manage');
    expect(manage?.textContent?.trim()).toBe('Manage');
    expect(manage?.getAttribute('href')).toBe('/settings/manage-games');
  });

  it('opens a Filters menu that explains the reward types it can hide', () => {
    render();

    const heading = (fixture.nativeElement as HTMLElement).querySelector('.active-section .section-heading');
    const controls = heading?.querySelector('.section-heading-actions');
    const filters = controls?.querySelector<HTMLButtonElement>('.reward-filter-trigger');

    expect(controls?.querySelector('.favorites-manage')?.textContent?.trim()).toBe('Manage');
    expect(filters?.textContent?.trim()).toContain('Filters');
    expect(filters?.textContent?.trim()).toContain('0 active');
    expect(filters?.getAttribute('aria-expanded')).toBe('false');

    filters?.click();
    fixture.detectChanges();

    const menu = controls?.querySelector('.reward-filter-menu');
    const switches = menu?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    expect(filters?.getAttribute('aria-expanded')).toBe('true');
    expect(menu?.textContent).toContain('Subscriber rewards');
    expect(menu?.textContent).toContain('Hide rewards requiring a channel subscription');
    expect(menu?.textContent).toContain('Badge rewards');
    expect(menu?.textContent).toContain('Hide rewards that grant a Twitch badge');
    expect(switches?.[0].checked).toBe(false);
    expect(switches?.[1].checked).toBe(false);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();
    expect(filters?.getAttribute('aria-expanded')).toBe('false');
    expect(controls?.querySelector('.reward-filter-menu')).toBeNull();

    filters?.click();
    fixture.detectChanges();
    document.body.click();
    fixture.detectChanges();
    expect(filters?.getAttribute('aria-expanded')).toBe('false');
    expect(controls?.querySelector('.reward-filter-menu')).toBeNull();
  });

  it('enables all reward filters from a partial selection and clears them together', () => {
    render();
    const switches = rewardFilterSwitches();
    const toggle = fixture.nativeElement.querySelector('.reward-filter-all') as HTMLButtonElement;
    switches[1].click();
    fixture.detectChanges();
    expect(toggle.textContent?.trim()).toBe('Enable all');
    toggle.click();
    fixture.detectChanges();
    expect(Array.from(switches, input => input.checked)).toEqual([true, true, true]);
    expect(toggle.textContent?.trim()).toBe('Disable all');
    expect(fixture.nativeElement.querySelector('.reward-filter-count').textContent).toContain('3 active');
    toggle.click();
    fixture.detectChanges();
    expect(Array.from(switches, input => input.checked)).toEqual([false, false, false]);
    expect(toggle.textContent?.trim()).toBe('Enable all');
    expect(fixture.nativeElement.querySelector('.reward-filter-count').textContent).toContain('0 active');
    expect(JSON.parse(localStorage.getItem('personal-twitch-drops.display-preferences.v1')!))
      .toEqual({ showSubscriptions: false, showBadges: false, showEmotes: false });
  });

  it('restores persisted Subs and Badges switches', () => {
    localStorage.setItem('personal-twitch-drops.display-preferences.v1', JSON.stringify({ showSubscriptions: true, showBadges: true, showEmotes: false }));
    fixture.destroy();
    fixture = TestBed.createComponent(DropListComponent);
    render();

    const switches = rewardFilterSwitches();
    expect(switches[0].checked).toBe(true);
    expect(switches[1].checked).toBe(true);
  });

  it('persists changed Subs and Badges switches', () => {
    render();

    rewardFilterSwitches()[0].click();
    rewardFilterSwitches()[1].click();

    expect(localStorage.getItem('personal-twitch-drops.display-preferences.v1')).toBe(JSON.stringify({ showSubscriptions: true, showBadges: true, showEmotes: false }));
  });

  it('hides subscription and badge rewards only when their switches are checked', () => {
    const favorite = { ...sea, rewards: ['Watch Reward', 'Subscription Reward', 'Badge Reward'] } as ActiveDrop;
    loadDropDetails.mockReturnValue(of({
      requirementByReward: { 'Watch Reward': '1h watch', 'Subscription Reward': '1 sub', 'Badge Reward': '2h watch' },
      badgeRewardNames: ['Badge Reward'],
    }));
    render([favorite], []);

    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.favorite-details-toggle')!.click();
    fixture.detectChanges();
    expect([...fixture.nativeElement.querySelectorAll('.reward-name')].map((reward: Element) => reward.textContent?.trim())).toEqual([
      'Watch Reward', 'Badge Reward', 'Subscription Reward',
    ]);

    rewardFilterSwitches()[0].click();
    rewardFilterSwitches()[1].click();
    fixture.detectChanges();

    expect([...fixture.nativeElement.querySelectorAll('.reward-name')].map((reward: Element) => reward.textContent?.trim())).toEqual(['Watch Reward']);
  });

  it('explains when a visible campaign has rewards hidden by the active filters', () => {
    const mixedCampaign = {
      ...sea,
      id: '/game/control-resonant',
      gameName: 'CONTROL Resonant',
      rewardCount: 5,
      rewards: ['Sierra Suit', 'Sierra Vest', 'Sierra Helmet', 'Sierra Mold', 'Subscriber Reward'],
    } as ActiveDrop;
    loadDropDetails.mockReturnValue(of({
      requirementByReward: { 'Subscriber Reward': '1 sub' },
      badgeRewardNames: [],
    }));
    render([], [mixedCampaign]);

    const switches = rewardFilterSwitches();
    switches[0].click();
    fixture.detectChanges();

    const hiddenCount = (fixture.nativeElement as HTMLElement).querySelector('[data-drop-id="/game/control-resonant"] .hidden-reward-count');
    expect(hiddenCount?.textContent?.trim()).toBe('1 hidden');
    expect(hiddenCount?.getAttribute('title')).toBe('Hidden by active reward filters');
  });

  it('withholds unclassified rewards while their details are loading', () => {
    const favorite = { ...sea, rewards: ['Subscription Reward'], watchDuration: undefined } as ActiveDrop;
    const details = new Subject<{ requirementByReward: Record<string, string>; badgeRewardNames: string[] }>();
    loadDropDetails.mockReturnValue(details);
    render([favorite], []);

    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.favorite-details-toggle')!.click();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelectorAll('.reward-card')).toHaveLength(0);
    expect(fixture.nativeElement.querySelector('.reward-details')?.textContent).toContain('Loading requirement…');
    expect(fixture.nativeElement.querySelector('.reward-details')?.textContent).not.toContain('Current reward details are unavailable.');
  });

  it('removes favorite and active games when every reward is hidden by checked filters', () => {
    const subscriptionOnly = { ...sea, id: '/game/subscription-only', gameName: 'Subscription Only', rewards: ['Subscription Reward'] } as ActiveDrop;
    const badgeOnly = { ...sea, id: '/game/badge-only', gameName: 'Badge Only', rewards: ['Badge Reward'] } as ActiveDrop;
    const watchOnly = { ...sea, id: '/game/watch-only', gameName: 'Watch Only', rewards: ['Watch Reward'] } as ActiveDrop;
    loadDropDetails.mockImplementation((id: string) => of(
      id === subscriptionOnly.id
        ? { requirementByReward: { 'Subscription Reward': '1 sub' }, badgeRewardNames: [] }
        : id === badgeOnly.id
          ? { requirementByReward: { 'Badge Reward': '1h watch' }, badgeRewardNames: ['Badge Reward'] }
          : { requirementByReward: { 'Watch Reward': '1h watch' }, badgeRewardNames: [] },
    ));
    render([subscriptionOnly], [badgeOnly, watchOnly]);
    fixture.detectChanges();

    const switches = rewardFilterSwitches();
    switches[0].click();
    switches[1].click();
    fixture.detectChanges();

    const page = fixture.nativeElement as HTMLElement;
    expect(page.querySelector('[data-drop-id="/game/subscription-only"]')).toBeNull();
    expect(page.querySelector('[data-drop-id="/game/badge-only"]')).toBeNull();
    expect(page.querySelector('[data-drop-id="/game/watch-only"]')?.textContent).toContain('Watch Only');
    expect(page.querySelector('.favorites-section')).toBeNull();
    expect(page.querySelector('.active-section .section-heading')?.textContent).toContain('Manage');
  });

  it('shows a search result hidden by reward filters with an explanatory state', () => {
    const subscriptionOnly = { ...sea, id: '/game/subscription-only', gameName: 'Subscription Only', rewards: ['Subscription Reward'] } as ActiveDrop;
    loadDropDetails.mockReturnValue(of({ requirementByReward: { 'Subscription Reward': '1 sub' }, badgeRewardNames: [] }));
    fixture.componentRef.setInput('searchActive', true);
    fixture.componentRef.setInput('ignoredDropIds', new Set([subscriptionOnly.id]));
    render([], [subscriptionOnly]);

    const switches = rewardFilterSwitches();
    switches[0].click();
    fixture.detectChanges();

    const row = (fixture.nativeElement as HTMLElement).querySelector('[data-drop-id="/game/subscription-only"]');
    expect(row?.textContent).toContain('Subscription Only');
    expect(row?.textContent).toContain('Ignored');
    expect(row?.textContent).toContain('Hidden by reward filter');
  });

  it('shows hidden game and reward counts in Filters', () => {
    const subscriptionOnly = { ...sea, id: '/game/subscription-only', gameName: 'Subscription Only', rewards: ['Subscription Reward'] } as ActiveDrop;
    const mixed = { ...sea, id: '/game/mixed', gameName: 'Mixed', rewards: ['Watch Reward', 'Subscription Reward'] } as ActiveDrop;
    loadDropDetails.mockImplementation((id: string) => of(
      id === subscriptionOnly.id
        ? { requirementByReward: { 'Subscription Reward': '1 sub' }, badgeRewardNames: [] }
        : { requirementByReward: { 'Watch Reward': '1h watch', 'Subscription Reward': '1 sub' }, badgeRewardNames: [] },
    ));
    render([], [subscriptionOnly, mixed]);

    const switches = rewardFilterSwitches();
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).querySelector('.reward-filter-summary')?.textContent?.trim()).toBe('0 games hidden · 0 rewards hidden');

    switches[0].click();
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).querySelector('.reward-filter-summary')?.textContent?.trim()).toBe('1 game hidden · 2 rewards hidden');
  });

  it('reclassifies a game when a refresh changes its reward set', () => {
    const initial = { ...sea, id: '/game/changing-game', gameName: 'Changing Game', rewards: ['Watch Reward'] } as ActiveDrop;
    const changed = { ...initial, rewards: ['Subscription Reward'] } as ActiveDrop;
    loadDropDetails.mockImplementation((id: string) => of(
      id === initial.id && fixture.componentInstance.favoriteDrops()[0]?.rewards?.[0] === 'Subscription Reward'
        ? { requirementByReward: { 'Subscription Reward': '1 sub' }, badgeRewardNames: [] }
        : { requirementByReward: { 'Watch Reward': '1h watch' }, badgeRewardNames: [] },
    ));
    render([initial], []);
    rewardFilterSwitches()[0].click();
    fixture.detectChanges();
    fixture.componentRef.setInput('favoriteDrops', [changed]);
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).querySelector('[data-drop-id="/game/changing-game"]')).toBeNull();
  });

  it('keeps keyboard focus on Filters when it moves from Favorites to Active Drops', async () => {
    const badgeOnly = { ...sea, id: '/game/badge-only', gameName: 'Badge Only', rewards: ['Badge Reward'] } as ActiveDrop;
    loadDropDetails.mockReturnValue(of({ requirementByReward: { 'Badge Reward': '1h watch' }, badgeRewardNames: ['Badge Reward'] }));
    render([badgeOnly], []);

    const favoriteBadgeSwitch = rewardFilterSwitches((fixture.nativeElement as HTMLElement).querySelector('.favorites-section')!)[1];
    favoriteBadgeSwitch.focus();
    favoriteBadgeSwitch.click();
    await fixture.whenStable();

    expect(document.activeElement).toBe((fixture.nativeElement as HTMLElement).querySelector('.active-section .reward-filter-trigger'));
  });

  it('keeps focus on the selected filter checkbox when its section remains visible', async () => {
    render([sea], [valorant]);
    const page = fixture.nativeElement as HTMLElement;
    const activeSwitch = rewardFilterSwitches(page.querySelector('.favorites-section')!)[1];
    activeSwitch.focus();
    activeSwitch.click();
    await fixture.whenStable();

    expect(document.activeElement).toBe(activeSwitch);
    const ids = [...page.querySelectorAll('[id]')].map((element) => element.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('reclassifies a game when a refresh changes the campaign end time but not its rewards', () => {
    const initial = { ...sea, id: '/game/changing-campaign', gameName: 'Changing Campaign', rewards: ['Reward'], endsAt: '2026-09-28T12:00:00.000Z' } as ActiveDrop;
    const changed = { ...initial, endsAt: '2026-09-29T12:00:00.000Z' } as ActiveDrop;
    loadDropDetails.mockImplementation(() => of(
      fixture.componentInstance.favoriteDrops()[0]?.endsAt === changed.endsAt
        ? { requirementByReward: { Reward: '1 sub' }, badgeRewardNames: [] }
        : { requirementByReward: { Reward: '1h watch' }, badgeRewardNames: [] },
    ));
    render([initial], []);
    rewardFilterSwitches()[0].click();
    fixture.detectChanges();
    fixture.componentRef.setInput('favoriteDrops', [changed]);
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).querySelector('[data-drop-id="/game/changing-campaign"]')).toBeNull();
  });

  it('retries a failed detail lookup after the drops refresh', () => {
    const drop = { ...sea, id: '/game/retry-game', gameName: 'Retry Game', rewards: ['Reward'] } as ActiveDrop;
    loadDropDetails.mockReturnValueOnce(throwError(() => new Error('Unavailable'))).mockReturnValueOnce(of({
      requirementByReward: { Reward: '1 sub' }, badgeRewardNames: [],
    }));
    render([drop], []);
    rewardFilterSwitches()[0].click();
    fixture.detectChanges();
    fixture.componentRef.setInput('favoriteDrops', [{ ...drop }]);
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).querySelector('[data-drop-id="/game/retry-game"]')).toBeNull();
  });

  it('emits a favorite request from an active row star', () => {
    const favoriteRequested = vi.fn();
    fixture.componentInstance.favoriteRequested.subscribe(favoriteRequested);
    render();
    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('[data-drop-id="/game/sea-of-thieves"] .favorite-star')?.click();
    expect(favoriteRequested).toHaveBeenCalledWith(sea);
  });

  it('emits the active drop from its blacklist button', () => {
    const blacklistRequested = vi.fn();
    fixture.componentInstance.blacklistRequested.subscribe(blacklistRequested);
    render();

    const button = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('[data-drop-id="/game/sea-of-thieves"] .blacklist-button');
    expect(button?.title).toBe('Ignore');
    expect(button?.getAttribute('aria-label')).toBe('Ignore Sea of Thieves');
    button?.click();

    expect(blacklistRequested).toHaveBeenCalledWith(sea);
  });

  it('does not render a blacklist button on favorite rows', () => {
    render([sea], []);

    expect(fixture.nativeElement.querySelector('.favorites-section .blacklist-button')).toBeNull();
  });

  it('shows the selected favorite’s current rewards below its row', () => {
    const valorantFavorite: ActiveDrop = { ...valorant, rewards: ['Arcade Spray'] };
    render([sea, valorantFavorite], []);

    const seaToggle = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('[data-drop-id="/game/sea-of-thieves"] .favorite-details-toggle');
    expect(seaToggle).toBeTruthy();
    seaToggle!.click();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[data-drop-id="/game/sea-of-thieves"] .reward-details')?.textContent).toContain('Coral Crown');

    const valorantToggle = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('[data-drop-id="/game/valorant"] .favorite-details-toggle');
    valorantToggle!.click();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[data-drop-id="/game/sea-of-thieves"] .reward-details')).toBeNull();
    expect(fixture.nativeElement.querySelector('[data-drop-id="/game/valorant"] .reward-details')?.textContent).toContain('Arcade Spray');
  });

  it('shows an active game’s current rewards when its disclosure chevron is opened', () => {
    render([], [sea]);

    const toggle = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.active-section .favorite-details-toggle--icon');
    expect(toggle).toBeTruthy();
    toggle?.click();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[data-drop-id="/game/sea-of-thieves"] .reward-details')?.textContent).toContain('Coral Crown');
  });

  it('scrolls an opened reward panel into view when its bottom falls below the viewport', async () => {
    const scrollIntoView = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: scrollIntoView });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ bottom: window.innerHeight + 1 } as DOMRect);
    render([sea], []);

    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.favorite-details-toggle')!.click();
    fixture.detectChanges();
    await fixture.whenStable();

    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'end' });
  });

  it('scrolls to the expanded card bottom after its reward details load', async () => {
    const details = new Subject<{ requirementByReward: Record<string, string>; badgeRewardNames: string[] }>();
    const scrollIntoView = vi.fn();
    let detailsLoaded = false;
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: scrollIntoView });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return { bottom: this.matches('[data-drop-id]') && detailsLoaded ? window.innerHeight + 1 : window.innerHeight } as DOMRect;
    });
    loadDropDetails.mockReturnValue(details);
    render([], [sea]);

    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.favorite-details-toggle')!.click();
    fixture.detectChanges();
    detailsLoaded = true;
    details.next({ requirementByReward: {}, badgeRewardNames: [] });
    details.complete();
    fixture.detectChanges();
    await fixture.whenStable();

    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'end' });
  });

  it('scrolls when reopening a card while its collapsed panel is leaving the DOM', async () => {
    const page = fixture.nativeElement as HTMLElement;
    const toggle = (): HTMLButtonElement => page.querySelector<HTMLButtonElement>('.favorite-details-toggle')!;
    const scrollIntoView = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: scrollIntoView });
    render([sea], []);

    toggle().click();
    fixture.detectChanges();
    await fixture.whenStable();
    toggle().click();
    fixture.detectChanges();
    await fixture.whenStable();

    const leavingCard = document.createElement('li');
    const leavingDetails = document.createElement('section');
    leavingDetails.id = `reward-details-${sea.id}`;
    leavingCard.append(leavingDetails);
    page.insertBefore(leavingCard, page.firstChild);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return { bottom: this === leavingCard ? window.innerHeight : window.innerHeight + 1 } as DOMRect;
    });
    scrollIntoView.mockClear();

    toggle().click();
    fixture.detectChanges();
    await fixture.whenStable();

    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'end' });
  });

  it('scrolls a favorite card after its expansion animation reaches its full height', async () => {
    const scrollIntoView = vi.fn();
    let expansionComplete = false;
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: scrollIntoView });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return { bottom: this.matches('[data-drop-id]') && expansionComplete ? window.innerHeight + 1 : window.innerHeight } as DOMRect;
    });
    render([sea], []);

    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.favorite-details-toggle')!.click();
    fixture.detectChanges();
    await fixture.whenStable();
    expansionComplete = true;
    (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('.reward-details-container')!.dispatchEvent(new Event('animationend'));

    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'end' });
  });

  it('leaves the measured gap before the next card when scrolling an expanded card', async () => {
    const scrollMargins: string[] = [];
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: function (this: HTMLElement) { scrollMargins.push(this.style.scrollMarginBottom); },
    });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.matches('[data-drop-id="/game/sea-of-thieves"]')) return { bottom: window.innerHeight + 1 } as DOMRect;
      if (this.matches('[data-drop-id="/game/valorant"]')) return { top: window.innerHeight + 13 } as DOMRect;
      return {} as DOMRect;
    });
    render([sea, valorant], []);

    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('[data-drop-id="/game/sea-of-thieves"] .favorite-details-toggle')!.click();
    fixture.detectChanges();
    await fixture.whenStable();

    expect(scrollMargins).toContain('12px');
  });

  it('preloads reward classifications for every campaign but links only for favorites', () => {
    render([sea], [valorant]);

    expect(loadDropDetails).toHaveBeenCalledWith(sea.id, sea.gameName);
    expect(loadDropDetails).toHaveBeenCalledWith(valorant.id);
    expect(loadDropDetails).not.toHaveBeenCalledWith(valorant.id, valorant.gameName);
  });

  it('preloads complete details when an active game becomes a favorite', () => {
    render([], [sea]);

    expect(loadDropDetails).toHaveBeenCalledWith(sea.id);
    fixture.componentRef.setInput('favoriteDrops', [sea]);
    fixture.componentRef.setInput('activeDrops', []);
    fixture.detectChanges();

    expect(loadDropDetails).toHaveBeenCalledWith(sea.id, sea.gameName);
  });

  it('loads complete details for a non-favorite only when it is opened', () => {
    render([], [sea, valorant]);

    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('[data-drop-id="/game/sea-of-thieves"] .favorite-details-toggle--icon')!.click();
    fixture.detectChanges();

    expect(loadDropDetails).toHaveBeenCalledWith(sea.id, sea.gameName);
    expect(loadDropDetails).toHaveBeenCalledWith(valorant.id);
    expect(loadDropDetails).not.toHaveBeenCalledWith(valorant.id, valorant.gameName);
  });

  it('retries a failed detail lookup when the game becomes a favorite', () => {
    loadDropDetails.mockImplementation((_id: string, gameName?: string) => gameName
      ? throwError(() => new Error('Unavailable'))
      : of({ requirementByReward: {}, badgeRewardNames: [] }));
    render([], [sea]);
    const toggle = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.favorite-details-toggle--icon')!;

    toggle.click();
    fixture.detectChanges();
    fixture.componentRef.setInput('favoriteDrops', [{ ...sea }]);
    fixture.componentRef.setInput('activeDrops', []);
    fixture.detectChanges();

    expect(loadDropDetails.mock.calls.filter((call) => call[0] === sea.id && call[1] === sea.gameName)).toHaveLength(2);
  });

  it('opens an active game’s rewards when its card is clicked', () => {
    render([], [sea]);

    const card = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.active-section .active-details-toggle--card');
    expect(card).toBeTruthy();
    card?.click();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[data-drop-id="/game/sea-of-thieves"] .reward-details')?.textContent).toContain('Coral Crown');
  });

  it('uses the favorite card image as part of the reward disclosure button', () => {
    render([sea], []);

    const toggle = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.favorite-details-toggle');
    expect(toggle?.querySelector<HTMLImageElement>('.cover-image')?.alt).toBe('Sea of Thieves');
    toggle!.click();
    fixture.detectChanges();

    expect(toggle?.getAttribute('aria-expanded')).toBe('true');
  });

  it('marks an expanded favorite card as selected', () => {
    render([sea], []);
    const row = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('[data-drop-id="/game/sea-of-thieves"] .drop-row');
    const toggle = row?.querySelector<HTMLButtonElement>('.favorite-details-toggle');

    expect(row?.classList).not.toContain('drop-row--expanded');
    toggle!.click();
    fixture.detectChanges();
    expect(row?.classList).toContain('drop-row--expanded');
  });

  it('keeps a favorite disclosure in a flexible card column', () => {
    render([sea], []);

    const row = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('[data-drop-id="/game/sea-of-thieves"] .drop-row');
    expect(getComputedStyle(row!).gridTemplateColumns).not.toContain('3.5rem');
  });

  it('renders supplied reward thumbnails in the selected favorite’s reward strip', () => {
    const seaWithRewardImage = { ...sea, rewardImages: ['https://cdn.example.test/coral-crown.png'] } as ActiveDrop;
    render([seaWithRewardImage], []);

    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.favorite-details-toggle')!.click();
    fixture.detectChanges();

    const thumbnail = (fixture.nativeElement as HTMLElement).querySelector<HTMLImageElement>('.reward-card img');
    expect(thumbnail?.src).toBe('https://cdn.example.test/coral-crown.png');
    expect(thumbnail?.alt).toBe('Coral Crown');
  });

  it('shows publisher, watch range, and an exact end-time tooltip for an expanded favorite', () => {
    render([sea], []);

    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.favorite-details-toggle')!.click();
    fixture.detectChanges();

    const details = fixture.nativeElement.querySelector('.reward-details') as HTMLElement;
    const endTime = details.querySelector<HTMLTimeElement>('.drop-end-time');
    expect(details.textContent).toContain('Rare');
    expect(details.textContent).toContain('1h–4h watch');
    expect(endTime?.getAttribute('datetime')).toBe(sea.endsAt);
    expect(endTime?.title).toContain('2026');
  });

  it('renders the TwitchDrops details link between eligible streams and Steam for an opened game', () => {
    loadDropDetails.mockReturnValue(of({
      requirementByReward: {},
      badgeRewardNames: [],
      primaryLink: { label: 'Steam', url: 'https://store.steampowered.com/app/1172470/Apex_Legends/' },
      detailsUrl: 'https://twitchdrops.app/game/apex-legends',
      streamersUrl: 'https://www.twitch.tv/directory/category/apex-legends',
    }));
    render([sea], []);

    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.favorite-details-toggle')!.click();
    fixture.detectChanges();

    const links = [...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLAnchorElement>('.game-links a')];
    expect(links.map((link) => ({ label: link.textContent?.trim(), url: link.href }))).toEqual([
      { label: 'Watch eligible streams', url: 'https://www.twitch.tv/directory/category/apex-legends' },
      { label: 'Drop details', url: 'https://twitchdrops.app/game/apex-legends' },
      { label: 'Steam', url: 'https://store.steampowered.com/app/1172470/Apex_Legends/' },
    ]);
    expect(links.every((link) => link.target === '_blank' && link.rel === 'noopener noreferrer')).toBe(true);
  });

  it('logs the Steam link after a game is opened', () => {
    const consoleLog = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    loadDropDetails.mockReturnValue(of({
      requirementByReward: {}, badgeRewardNames: [], primaryLink: { label: 'Steam', url: 'https://store.steampowered.com/app/123456/' },
    }));
    render([], [sea]);

    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.favorite-details-toggle--icon')!.click();

    expect(consoleLog).toHaveBeenCalledWith('[Game links] Sea of Thieves: Steam — https://store.steampowered.com/app/123456/');
  });

  it.each([
    [{ label: 'Official website' as const, url: 'https://example-game.test/' }, '[Game links] Sea of Thieves: Official website — https://example-game.test/'],
    [undefined, '[Game links] Sea of Thieves: None'],
  ])('logs the resolved primary-link state after a game is opened', (primaryLink, expectedMessage) => {
    const consoleLog = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    loadDropDetails.mockReturnValue(of({ requirementByReward: {}, badgeRewardNames: [], ...(primaryLink ? { primaryLink } : {}) }));
    render([], [sea]);

    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.favorite-details-toggle--icon')!.click();

    expect(consoleLog).toHaveBeenCalledWith(expectedMessage);
  });

  it('shows the remaining time in the card summary and the end date in expanded details', () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-09-26T12:00:00.000Z'));
    render([sea], []);

    const card = fixture.nativeElement.querySelector('[data-drop-id="/game/sea-of-thieves"]') as HTMLElement;
    expect(card.querySelector('.drop-copy p')?.textContent?.trim()).toBe('8 rewards · 2d left');

    card.querySelector<HTMLButtonElement>('.favorite-details-toggle')!.click();
    fixture.detectChanges();

    expect(card.querySelector('.drop-end-time')?.textContent?.trim()).toBe('Ends Sep 28');
  });

  it('shows the exact end time as a tooltip for the card countdown', () => {
    render([sea], []);

    const countdown = (fixture.nativeElement as HTMLElement).querySelector<HTMLTimeElement>('[data-drop-id="/game/sea-of-thieves"] .drop-copy time');
    expect(countdown?.textContent?.trim()).toMatch(/\d+[dh] left/);
    expect(countdown?.getAttribute('datetime')).toBe(sea.endsAt);
    expect(countdown?.title).toContain('2026');
  });

  it('shows a subscription requirement and labels badge rewards after loading drop details', () => {
    const eldenRing: ActiveDrop = {
      id: '/game/elden-ring',
      gameName: 'ELDEN RING',
      rewardCount: 1,
      rewards: ['Sorcerer Rogier'],
      endsAt: '2026-09-28T12:00:00.000Z',
    };
    loadDropDetails.mockReturnValue(of({
      requirementByReward: { 'Sorcerer Rogier': '1 sub' },
      badgeRewardNames: ['Sorcerer Rogier'],
    }));
    render([eldenRing], []);

    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.favorite-details-toggle')!.click();
    fixture.detectChanges();

    const details = fixture.nativeElement.querySelector('.reward-details') as HTMLElement;
    expect(loadDropDetails).toHaveBeenCalledWith('/game/elden-ring', 'ELDEN RING');
    expect(details.textContent).toContain('1 sub');
    expect(details.querySelector('.reward-type')?.textContent).toContain('Badge');
  });

  it('orders timed rewards by watch duration and places a badge tag beneath its image', () => {
    const rewards = ['Twelve Hour Reward', 'Subscription Reward', 'Two Hour Reward', 'Four Hour Reward'];
    const favorite = { ...sea, rewards, rewardImages: rewards.map((reward) => `https://cdn.example.test/${reward}.png`) } as ActiveDrop;
    loadDropDetails.mockReturnValue(of({
      requirementByReward: {
        'Twelve Hour Reward': '12h watch',
        'Subscription Reward': '1 sub',
        'Two Hour Reward': '2h watch',
        'Four Hour Reward': '4h watch',
      },
      badgeRewardNames: ['Subscription Reward'],
    }));
    render([favorite], []);

    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.favorite-details-toggle')!.click();
    fixture.detectChanges();

    const cards = [...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('.reward-card')];
    expect(cards.map((card) => card.querySelector('.reward-name')?.textContent?.trim())).toEqual([
      'Two Hour Reward', 'Four Hour Reward', 'Twelve Hour Reward', 'Subscription Reward',
    ]);
    const badge = cards.at(-1)?.querySelector('.reward-type');
    expect(badge?.parentElement?.classList).toContain('reward-media');
    expect(cards.at(-1)?.classList).toContain('reward-card--badge');
    expect(cards[0].querySelector('.reward-requirement')?.classList).toContain('reward-requirement--watch');
    expect(cards.at(-1)?.querySelector('.reward-requirement')?.classList).toContain('reward-requirement--subscription');
  });

  it('centers a reward requirement in a row below its name', () => {
    const favorite = { ...sea, rewards: ['Coral Crown'] } as ActiveDrop;
    loadDropDetails.mockReturnValue(of({
      requirementByReward: { 'Coral Crown': '1h watch' }, badgeRewardNames: [],
    }));
    render([favorite], []);

    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.favorite-details-toggle')!.click();
    fixture.detectChanges();

    const card = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('.reward-card');
    const requirement = card?.querySelector<HTMLElement>('.reward-requirement');
    expect(card).toContain(requirement);
  });

  it('reserves five equal reward columns on desktop', () => {
    render([{ ...sea, rewards: ['Coral Crown'] }], []);

    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.favorite-details-toggle')!.click();
    fixture.detectChanges();

    const grid = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('.reward-grid');
    expect(grid?.querySelectorAll('.reward-card')).toHaveLength(1);
  });

  it('keeps the reward panel usable when drop details cannot be loaded', () => {
    const eldenRing: ActiveDrop = {
      id: '/game/elden-ring', gameName: 'ELDEN RING', rewardCount: 1, rewards: ['Sorcerer Rogier'], endsAt: '2026-09-28T12:00:00.000Z',
    };
    loadDropDetails.mockReturnValue(throwError(() => new Error('Unavailable')));
    render([eldenRing], []);

    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.favorite-details-toggle')!.click();
    fixture.detectChanges();

    const details = fixture.nativeElement.querySelector('.reward-details') as HTMLElement;
    expect(details.textContent).toContain('Current reward details are unavailable.');
    expect(details.textContent).not.toContain('Loading requirement…');
  });

  it('requires a second click to unfavorite a favorite game', () => {
    const unfavoriteRequested = vi.fn();
    fixture.componentInstance.unfavoriteRequested.subscribe(unfavoriteRequested);
    render([sea], []);

    const star = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.favorites-section .favorite-star')!;
    expect(star.getAttribute('aria-label')).toBe('Unfavorite Sea of Thieves');

    star.click();
    fixture.detectChanges();
    expect(star.textContent?.trim()).toBe('Confirm');
    expect(unfavoriteRequested).not.toHaveBeenCalled();

    star.click();
    expect(unfavoriteRequested).toHaveBeenCalledWith(sea);
  });

  it('cancels unfavorite confirmation when the pointer leaves the star', () => {
    render([sea], []);
    const star = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.favorites-section .favorite-star')!;

    star.click();
    star.dispatchEvent(new Event('pointerleave'));
    fixture.detectChanges();

    expect(star.getAttribute('aria-label')).toBe('Unfavorite Sea of Thieves');
  });

  it('keeps unfavorite confirmation armed after a touch pointer leaves the star', () => {
    const unfavoriteRequested = vi.fn();
    fixture.componentInstance.unfavoriteRequested.subscribe(unfavoriteRequested);
    render([sea], []);
    const star = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.favorites-section .favorite-star')!;

    star.click();
    star.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'touch' }));
    fixture.detectChanges();

    expect(star.textContent?.trim()).toBe('Confirm');
    star.click();
    expect(unfavoriteRequested).toHaveBeenCalledWith(sea);
  });

  it('shows three decorative skeleton rows while Drops are loading', () => {
    fixture.componentRef.setInput('favoriteDrops', []);
    fixture.componentRef.setInput('activeDrops', []);
    fixture.componentRef.setInput('loading', true);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('.drop-row--skeleton')).toHaveLength(3);
  });

  it('keeps campaign cards as semantic articles while applying the shared card behavior', () => {
    render([sea], []);
    const card = (fixture.nativeElement as HTMLElement).querySelector('.drop-row--favorite');
    expect(card?.tagName).toBe('ARTICLE');
    expect(card?.hasAttribute('appGameCard')).toBe(true);
  });
});
