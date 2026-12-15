// Shelves and the items in them: ads, Shorts, live streams and guest prompts,
// removed in place; a shelf that ends up empty goes with its items.
import { UI_STRINGS, YT_CONSTANTS } from './constants.js';
import { wrapEmojiInTree } from './emoji-wrap.js';
import { forEachItemList } from '../../core/innertube.js';
import { getItemTitle, titleMatchesFilter } from './title-filter.js';
import { log } from './log.js';

/** A shelf's title text, from its own title or its header's avatar lockup; '' when it has none. */
function getShelfTitle(shelf) {
  if (!shelf) return '';
  return (
    shelf.title?.runs?.[0]?.text ||
    shelf.headerRenderer?.shelfHeaderRenderer?.avatarLockup?.avatarLockupRenderer?.title?.runs?.[0]
      ?.text ||
    // The web shelf header (unifiedShelfHeaderRenderer): a plain `content` string,
    // or a runs array.
    shelf.header?.unifiedShelfHeaderRenderer?.title?.content ||
    shelf.header?.unifiedShelfHeaderRenderer?.title?.runs?.[0]?.text ||
    ''
  );
}

/**
 * Is this item a live stream?
 *
 * The badge lives at, from an item in a shelf's item list:
 *   lockupViewModel.contentImage.thumbnailViewModel
 *     .overlays[].thumbnailBottomOverlayViewModel
 *     .badges[].thumbnailBadgeViewModel.badgeStyle
 *
 * Both arrays are searched rather than indexed at [0]: a thumbnail carries
 * several overlays (duration, progress, badges) and their order is not
 * guaranteed, so hardcoding the first entry would miss the badge whenever
 * anything else is attached to the thumbnail.
 *
 * The older tileRenderer shape is kept as a fallback so this keeps working if
 * the viewModel schema is swapped out again.
 */
function isLiveItem(item) {
  if (!item) return false;

  const overlays = item.lockupViewModel?.contentImage?.thumbnailViewModel?.overlays;
  if (Array.isArray(overlays)) {
    for (let i = 0; i < overlays.length; i++) {
      const badges = overlays[i]?.thumbnailBottomOverlayViewModel?.badges;
      if (!Array.isArray(badges)) continue;
      for (let b = 0; b < badges.length; b++) {
        if (badges[b]?.thumbnailBadgeViewModel?.badgeStyle === YT_CONSTANTS.BADGE_STYLE_LIVE) {
          return true;
        }
      }
    }
  }

  // Fallback 1: the tileRenderer schema this app already handles elsewhere.
  const tileBadges = item.tileRenderer?.header?.tileHeaderRenderer?.thumbnailOverlays;
  if (Array.isArray(tileBadges)) {
    for (let i = 0; i < tileBadges.length; i++) {
      const style = tileBadges[i]?.thumbnailOverlayTimeStatusRenderer?.style;
      if (
        style === YT_CONSTANTS.TIME_STATUS_STYLE_LIVE ||
        style === YT_CONSTANTS.TIME_STATUS_STYLE_LIVE_LONG
      ) {
        return true;
      }
    }
  }

  // Fallback 2: the tile's own content type.
  if (item.tileRenderer?.contentType === YT_CONSTANTS.CONTENT_TYPE_LIVE) return true;

  return false;
}

/**
 * Whether a Shorts item is an ad (flagged in its reelWatchEndpoint, or of the reel-ad video type).
 */
function isReelAd(item) {
  const endpoint = item.command?.reelWatchEndpoint;
  return (
    endpoint?.adClientParams?.isAd === true ||
    endpoint?.adClientParams?.isAd === 'true' ||
    endpoint?.videoType === YT_CONSTANTS.VIDEO_TYPE_REEL_AD
  );
}

/** Whether an item is an ad slot or the home page masthead ad. */
function hasAdRenderer(item) {
  return !!(item.adSlotRenderer || item.tvMastheadRenderer);
}

/** Whether an item is one of the sign-in nudges shown to guests. */
function isGuestPrompt(item) {
  return !!(
    item.feedNudgeRenderer ||
    item.alertWithActionsRenderer ||
    item.gridButtonRenderer?.title?.runs?.[0]?.text === UI_STRINGS.GUEST_PROMPT_TEXT
  );
}

/**
 * Whether an item is a Short: a Shorts tile, a reel item, or anything that opens the Shorts player.
 */
function isShortsItem(item) {
  const tile = item.tileRenderer;
  if (
    tile &&
    (tile.style === YT_CONSTANTS.TILE_STYLE_SHORTS ||
      tile.contentType === YT_CONSTANTS.CONTENT_TYPE_SHORTS ||
      tile.onSelectCommand?.reelWatchEndpoint)
  ) {
    return true;
  }
  // The web Shorts item: a shortsLockupViewModel tile (its title is read by
  // getItemTitle in title-filter.js).
  if (item.shortsLockupViewModel) return true;
  // The web Shorts shelf (gridShelfViewModel): a whole block whose header says
  // "Shorts" (or carries the Shorts brand mark). Matching it here drops the
  // entire block, since it reaches filterItems as a single item.
  const gridShelf = item.gridShelfViewModel;
  if (gridShelf) {
    if (gridShelf.header?.sectionHeaderViewModel?.headline?.content === 'Shorts') return true;
    const sources = gridShelf.header?.sectionHeaderViewModel?.leadingAccessory?.image?.sources;
    if (Array.isArray(sources)) {
      for (let i = 0; i < sources.length; i++) {
        if (sources[i]?.clientResource?.imageName === 'YOUTUBE_SHORTS_BRAND_24') return true;
      }
    }
  }
  return !!(
    item.reelItemRenderer ||
    item.contentType === YT_CONSTANTS.CONTENT_TYPE_SHORTS ||
    item.onSelectCommand?.reelWatchEndpoint
  );
}

/**
 * The video title filter: cut the item when its title holds a forbidden word,
 * logging what the filter saw (debug level) so the received list can be tracked.
 * `word` is the matching word, so the log names the word that cut it.
 */
function dropByTitle(item, flags) {
  const title = getItemTitle(item);
  if (!title) return false;
  const word = titleMatchesFilter(title, flags.videoTitleWords);
  return word !== null;
}

/**
 * Whether an item (a tile, a lockup, a nudge) goes under the flags: the one
 * rule for items in a shelf, in a grid or continuation, and bare in a section
 * list.
 */
function shouldDropItem(item, flags) {
  if (flags.enableAdBlock && (hasAdRenderer(item) || isReelAd(item))) return true;
  if (flags.hideGuestSignInPrompts && isGuestPrompt(item)) return true;
  if (flags.removeGlobalShorts && isShortsItem(item)) return true;
  if (flags.removeLiveVideos && isLiveItem(item)) return true;
  // The title filter rides its own switch (not Ad Blocking's): a tile whose
  // title holds a forbidden word goes, logged as it is cut.
  return !!flags.videoTitleFilter && dropByTitle(item, flags);
}

/**
 * Whether any check applies to a shelf or to an item under the flags: every
 * one of them counts only with Ad Blocking on (flags.js).
 */
function anyContentCheck(flags) {
  return (
    !!flags.enableAdBlock ||
    !!flags.videoTitleFilter ||
    !!flags.removeGlobalShorts ||
    !!(flags.videoWhitelistWords && flags.videoWhitelistWords.length)
  );
}

/** Whether a whole shelf goes under the flags: the Shorts shelf by type or title, the titled shelves. */
function shouldDropShelf(shelf, flags) {
  const { removeGlobalShorts, removeTopLiveGames, removeMostRelevant } = flags;
  if (removeGlobalShorts && shelf.tvhtml5ShelfRendererType === YT_CONSTANTS.SHELF_TYPE_SHORTS) {
    return true;
  }
  if (!removeGlobalShorts && !removeTopLiveGames && !removeMostRelevant) return false;
  const title = getShelfTitle(shelf);
  return (
    (removeGlobalShorts && title === UI_STRINGS.SHORTS_TITLE) ||
    (removeTopLiveGames && title === UI_STRINGS.TOP_LIVE_GAMES_TITLE) ||
    (removeMostRelevant && title === UI_STRINGS.MOST_RELEVANT_TITLE)
  );
}

/**
 * One nested list filtered, counting the items it had in `pass.had` and the
 * items left in `pass.left`. Declared once, with the pass's state as its
 * argument, rather than as a closure for every shelf of every response.
 * skipEmoji: the caller's wrapEmojiInTree(item) walks the whole
 * section, nested items included.
 */
function filterNestedList(list, pass) {
  pass.had += list.length;
  filterItems(list, pass.config, true);
  pass.left += list.length;
}

/**
 * Filters a shelf's lists in place and says whether the shelf stays: not
 * when its type or title is blocked, and not when the filtering emptied it.
 * A shelf we emptied has to go with its items: left in place it still has a
 * title and a content box, so the app renders the header plus a
 * <ytlr-ghost-surface> of skeleton tiles and waits forever for content that
 * was already removed (the "Live now" row of grey boxes). Only a shelf the
 * filter emptied: one whose content uses some other renderer was never
 * filtered here, and one that arrived with an empty list was not emptied here.
 */
function shelfSurvives(item, config, contextName, pass) {
  const shelf = item.shelfRenderer;
  if (shouldDropShelf(shelf, config)) return false;
  pass.had = 0;
  pass.left = 0;
  const lists = forEachItemList(item, filterNestedList, pass);
  if (lists > 0 && pass.had > 0 && pass.left === 0) {
    log.debug(
      `${contextName ? contextName + ': ' : ''}Dropped emptied shelf "${getShelfTitle(shelf)}"`
    );
    return false;
  }
  return true;
}

// skipEmoji: see filterItems below.
export function filterSectionList(contents, config, contextName = '', skipEmoji = false) {
  if (!Array.isArray(contents) || contents.length === 0) return;
  const enableLegacyEmojiFix = skipEmoji ? false : config.enableLegacyEmojiFix;
  // With nothing to check the pass would walk every shelf to keep everything.
  if (!enableLegacyEmojiFix && !anyContentCheck(config)) return;
  const initialCount = contents.length;
  const pass = { config, had: 0, left: 0 };
  let writeIdx = 0;

  for (let i = 0; i < contents.length; i++) {
    const item = contents[i];
    let keepItem = true;

    if (item.shelfRenderer) {
      keepItem = shelfSurvives(item, config, contextName, pass);
    } else if (forEachItemList(item, filterNestedList, pass) === 0) {
      // A bare grid or horizontal list keeps its (filtered) place; anything
      // else is an item of its own.
      if (shouldDropItem(item, config)) keepItem = false;
    }

    if (keepItem) {
      if (enableLegacyEmojiFix) wrapEmojiInTree(item);
      if (writeIdx !== i) contents[writeIdx] = item;
      writeIdx++;
    }
  }
  contents.length = writeIdx;

  const removed = initialCount - writeIdx;
  if (removed > 0) {
    log.debug(
      `${contextName ? contextName + ': ' : ''}Filtered ${removed} top-level items from ${initialCount}`
    );
  }
}

// skipEmoji: set when the caller runs its own wrapEmojiInTree over an
// ancestor of these items, so each tile is walked once.
export function filterItems(items, config, skipEmoji) {
  if (!Array.isArray(items) || items.length === 0) return;
  const enableLegacyEmojiFix = skipEmoji ? false : config.enableLegacyEmojiFix;
  // Whether any per-item check applies at all; otherwise the loop is skipped.
  const anyCheck = anyContentCheck(config);
  if (!anyCheck && !enableLegacyEmojiFix) return;

  // The whitelist (title-filter.js): good videos promoted to the front of the
  // list, so a slot emptied by the forbidden-word filter is filled with a good
  // one rather than left as a hole.
  const whitelistWords = config.videoWhitelistWords;
  const fill = anyCheck && whitelistWords && whitelistWords.length > 0;

  if (!fill) {
    // No whitelist: the plain in-place compaction (the hot path, unchanged).
    let writeIdx = 0;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (anyCheck && shouldDropItem(item, config)) continue;
      if (enableLegacyEmojiFix) wrapEmojiInTree(item);
      if (writeIdx !== i) items[writeIdx] = item;
      writeIdx++;
    }
    items.length = writeIdx;
    return;
  }

  // Whitelist fill: keep the survivors in order, then pull the whitelist ones
  // to the front. A cut item is dropped; a whitelist item goes to the front once.
  const out = [];
  const wl = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (anyCheck && shouldDropItem(item, config)) continue; // cut
    if (enableLegacyEmojiFix) wrapEmojiInTree(item);
    if (titleMatchesFilter(getItemTitle(item), whitelistWords) !== null) {
      wl.push(item);
    } else {
      out.push(item);
    }
  }
  const total = wl.length + out.length;
  for (let i = 0; i < wl.length; i++) items[i] = wl[i];
  for (let i = 0; i < out.length; i++) items[wl.length + i] = out[i];
  items.length = total;
}
