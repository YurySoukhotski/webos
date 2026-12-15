// The fallback for a response no schema path matched, and the guide filter
// for the small guide response: one bounded search over the body serves both.
import { log } from './log.js';
import { findObjects } from './search.js';
import { filterNavLists } from './nav-filters.js';
import { filterSectionList } from './item-filters.js';
import { removeEndcards, removePlayerAds } from './player-filters.js';
import { filterList, processActions } from './response-filters.js';
import { getItemTitle, titleMatchesFilter, effectiveBlockedWords } from './title-filter.js';
import { takeWhitelistVideo } from './whitelist-load.js';

// The lockupViewModel inside an item, whether it is the item's own (the classic
// and direct shape) or wrapped by the newer listItemViewModel
// (listItemViewModel.content.lockupViewModel). null when there is none.
function itemLockup(item) {
  if (!item || typeof item !== 'object') return null;
  if (item.lockupViewModel) return item.lockupViewModel;
  const li = item.listItemViewModel;
  if (li && li.content && li.content.lockupViewModel) return li.content.lockupViewModel;
  return null;
}

// A body no schema path matched and whose shape is the web (kevlar) browse/search
// one: findObjects() above misses the web containers (gridShelfViewModel,
// itemSectionRenderer, videoRenderer, shortsLockupViewModel), so the visible
// initial data is not filtered. Walk the whole body in place and prune what the
// title filter and the Shorts switch drop. Only reached on a MISS (rare on TV,
// common on web), so the recursive cost is acceptable.
function pruneWebContent(node, config) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (let i = node.length - 1; i >= 0; i--) {
      const reason = pruneWebItem(node[i], config);
      if (reason === 'shorts') {
        node.splice(i, 1);
      } else if (reason === 'video') {
        // Replace the removed video in place with a whitelist-pool one, so the
        // slot is filled with the user's own channels by default.
        const replacement = takeWhitelistVideo();
        if (replacement && node[i].videoRenderer) {
          node[i].videoRenderer = replacement;
        } else if (replacement && node[i].listItemViewModel) {
          // A modern web slot (listItemViewModel): swap it for a videoRenderer,
          // a shape the web renderer still knows, so the whitelist video shows.
          node[i] = { videoRenderer: replacement };
        } else {
          node.splice(i, 1);
        }
      } else {
        pruneWebContent(node[i], config);
      }
    }
    return;
  }
  const keys = Object.keys(node);
  for (let i = 0; i < keys.length; i++) {
    pruneWebContent(node[keys[i]], config);
  }
}

// 'shorts' (drop the whole Shorts shelf), 'video' (blacklist-matched, replace
// with a whitelist one), or false (keep, recurse).
function pruneWebItem(item, config) {
  if (!item || typeof item !== 'object') return false;
  if (config.removeGlobalShorts) {
    if (isWebShortsShelf(item)) return 'shorts';
    // An individual Short that is not inside a gridShelfViewModel shelf — a web
    // search result — is dropped too: the old shortsLockupViewModel model, or the
    // newer generic lockupViewModel whose contentType/endpoint marks it a Short.
    if (item.shortsLockupViewModel) return 'shorts';
    const lockup = itemLockup(item);
    if (lockup && isShortsLockup(lockup)) return 'shorts';
  }
  if (config.videoTitleFilter) {
    const title = getItemTitle(item);
    // Match against the EFFECTIVE words (built-in DEFAULT_BLOCKED_WORDS + the
    // configured ones, always an array): the raw config value may be a plain
    // string, which titleMatchesFilter (array-only) would never match.
    const words = effectiveBlockedWords(String(config.videoTitleWords || ''));
    if (title && titleMatchesFilter(title, words) !== null) return 'video';
  }
  return false;
}

// The web Shorts shelf: a gridShelfViewModel headed 'Shorts' (or carrying the
// Shorts brand image, or whose contents are shortsLockupViewModel items).
function isWebShortsShelf(item) {
  const shelf = item.gridShelfViewModel;
  if (!shelf || typeof shelf !== 'object') return false;
  const head = shelf.header?.sectionHeaderViewModel?.headline;
  if (head) {
    if (head.content === 'Shorts' || head.runs?.[0]?.text === 'Shorts') return true;
  }
  const sources = shelf.header?.sectionHeaderViewModel?.leadingAccessory?.image?.sources;
  if (Array.isArray(sources)) {
    for (let i = 0; i < sources.length; i++) {
      if (sources[i]?.clientResource?.imageName === 'YOUTUBE_SHORTS_BRAND_24') return true;
    }
  }
  // Robust fallback: a grid shelf whose contents are shortsLockupViewModel items
  // is a Shorts shelf, even when the header title/brand check above misses.
  const contents = shelf.contents;
  if (Array.isArray(contents)) {
    for (let i = 0; i < contents.length; i++) {
      if (contents[i]?.shortsLockupViewModel) return true;
    }
  }
  return false;
}

// A modern lockupViewModel that is a Short: web search now wraps individual
// Shorts in the generic lockupViewModel (contentType 'SHORT', or a reel/shorts
// watch endpoint instead of a plain watchEndpoint).
function isShortsLockup(lockup) {
  if (!lockup || typeof lockup !== 'object') return false;
  if (lockup.contentType === 'SHORT') return true;
  const cmd = lockup.onTap && lockup.onTap.innertubeCommand;
  if (cmd && (cmd.reelWatchEndpoint || cmd.shortsWatchEndpoint)) return true;
  return false;
}

const NAV_NEEDLES = [
  'tvSecondaryNavRenderer',
  'guideRenderer',
  'pivotBarRenderer',
  'items',
  'tabs',
  'sections'
];

const FALLBACK_NEEDLES = [
  'playerOverlayRenderer',
  'pivot',
  'sectionListRenderer',
  'gridRenderer',
  'gridContinuation',
  'sectionListContinuation',
  'entries'
].concat(NAV_NEEDLES);

/** The guide lists in a findObjects() result, filtered. */
function filterNavFound(found, removeGlobalShorts, removeLiveVideos) {
  if (!removeGlobalShorts && !removeLiveVideos) return;
  filterNavLists(
    [
      found.tvSecondaryNavRenderer?.sections,
      found.guideRenderer?.items,
      found.pivotBarRenderer?.items,
      found.tabs,
      found.sections,
      found.items
    ],
    removeGlobalShorts,
    removeLiveVideos
  );
}

/**
 * The guide arrives in its own small response that matches no content schema:
 * searched for the guide and tab renderers (bounded) and filtered. The known
 * shape, BROWSE_TABS, goes through removeBlockedNavTabs instead.
 */
export function removeBlockedNavEntries(data, removeGlobalShorts, removeLiveVideos) {
  if (!data || typeof data !== 'object') return;
  filterNavFound(findObjects(data, NAV_NEEDLES, 8), removeGlobalShorts, removeLiveVideos);
}

/** A large body no schema path matched: the content and guide filters over whatever the search finds. */
export function applyFallbackFilters(data, config) {
  if (config.enableAdBlock) removePlayerAds(data);
  if (config.hideEndcards) removeEndcards(data);
  const found = findObjects(data, FALLBACK_NEEDLES, 10);
  filterNavFound(found, config.removeGlobalShorts, config.removeLiveVideos);

  if (config.enableAdBlock && found.playerOverlayRenderer?.timelyActionRenderers) {
    delete found.playerOverlayRenderer.timelyActionRenderers;
    log.debug('FALLBACK: Removed timelyActionRenderers');
  }
  filterSectionList(found.pivot?.sectionListRenderer?.contents, config, 'Fallback Pivot');
  filterSectionList(found.sectionListRenderer?.contents, config, 'Fallback sectionListRenderer');
  filterSectionList(
    found.sectionListContinuation?.contents,
    config,
    'Fallback sectionListContinuation'
  );

  filterList(found.gridRenderer?.items, config, 'FALLBACK (Grid)');
  filterList(found.gridContinuation?.items, config, 'FALLBACK (Grid Continuation)');
  filterList(found.entries, config, 'FALLBACK (Entries)');

  // A body can carry both.
  processActions(data.onResponseReceivedActions, config);
  processActions(data.onResponseReceivedEndpoints, config);

  // The web browse/search shape: the needle list above misses the web containers,
  // so the visible initial data is not filtered. Prune the whole body in place.
  if (config.videoTitleFilter || config.removeGlobalShorts) {
    pruneWebContent(data, config);
  }
}
