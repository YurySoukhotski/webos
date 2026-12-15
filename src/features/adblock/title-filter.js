// The video title filter: cut recommended videos whose title contains a
// forbidden word, and log the videos a response carries so you can track what
// comes in and what gets cut.
//
// This module holds the pure helpers (word parsing, title extraction, matching)
// and the runtime console API. The drop decision and the per-video logging
// happen in item-filters.js, where the items of every list are walked, so the
// filter reaches home rows, "up next", search and continuations alike.
import { configRead, configWrite } from '../../core/config.js';
import { CONFIG_KEYS } from './constants.js';

const ENABLE_KEY = CONFIG_KEYS.VIDEO_TITLE_FILTER;
const WORDS_KEY = CONFIG_KEYS.VIDEO_TITLE_WORDS;
const WHITELIST_KEY = CONFIG_KEYS.VIDEO_WHITELIST_WORDS;

/**
 * The forbidden words from the setting: comma, semicolon or newline separated,
 * trimmed and lower-cased, empties dropped. Matching is a case-insensitive
 * substring, so "4k" catches "4K" and "[4K]".
 */
export function parseTitleWords(raw) {
  if (!raw || typeof raw !== 'string') return [];
  const words = [];
  const parts = raw.split(/[,;\n]/);
  for (let i = 0; i < parts.length; i++) {
    const word = parts[i].trim().toLowerCase();
    if (word) words.push(word);
  }
  return words;
}

/**
 * The built-in forbidden words: add one per line to block every recommended
 * video (or search result) whose title contains it, case-insensitive. Rebuild
 * (npm run build:modern) and reload to apply. Words set at runtime with
 * __ytafVideoFilter.setWords layer on top of these, so the built-in list is
 * always in effect.
 */
export const DEFAULT_BLOCKED_WORDS = [
  'спрунки',
  'sprunki',
  // 'слово',
  // 'фраза-из-нескольких-слов',
];

/** Trim, lower-case and dedupe a list of words, preserving order. */
function normalizeWords(words) {
  const seen = {};
  const out = [];
  for (let i = 0; i < words.length; i++) {
    const word = String(words[i] || '').trim().toLowerCase();
    if (word && !seen[word]) {
      seen[word] = true;
      out.push(word);
    }
  }
  return out;
}

/**
 * The active forbidden words: the built-in list plus any set at runtime in the
 * config, deduped. The built-in words are always in effect.
 */
export function effectiveBlockedWords(configRawWords) {
  return normalizeWords(DEFAULT_BLOCKED_WORDS.concat(parseTitleWords(configRawWords)));
}

/**
 * The built-in whitelist words: add one per line. A recommended video (or
 * search result) whose title contains one of these is promoted to the front of
 * its list, so a slot emptied by the forbidden-word filter is filled with a good
 * video. Rebuild (npm run build:modern) and reload to apply. Words set at
 * runtime with __ytafVideoFilter.setWhitelist layer on top of these.
 */
export const DEFAULT_WHITELIST_WORDS = [
  'бодо бородо',
  'кот кубокот',
  'развлечёба',
];

/**
 * The active whitelist words: the built-in list plus any set at runtime in the
 * config, deduped. The built-in words are always in effect.
 */
export function effectiveWhitelistWords(configRawWords) {
  return normalizeWords(DEFAULT_WHITELIST_WORDS.concat(parseTitleWords(configRawWords)));
}

/** A {simpleText} or {runs:[{text}]} title node to one string. */
function titleFromText(title) {
  if (!title) return '';
  if (typeof title.simpleText === 'string') return title.simpleText;
  if (Array.isArray(title.runs)) {
    let out = '';
    for (let i = 0; i < title.runs.length; i++) out += title.runs[i]?.text || '';
    return out;
  }
  return '';
}

/**
 * The title text of a video item, across the shapes the TV app uses: the
 * tileRenderer tile (tileMetadataRenderer.title, as DeArrow reads it), the newer
 * lockupViewModel (the first text part of its metadata rows), and the classic
 * renderers. '' when the item carries no title (it is not a video tile).
 */
export function getItemTitle(item) {
  if (!item || typeof item !== 'object') return '';
  const fromTile = titleFromText(item.tileRenderer?.metadata?.tileMetadataRenderer?.title);
  if (fromTile) return fromTile;
  // The web list item wraps the lockup in listItemViewModel.content.lockupViewModel.
  const lockup =
    item.lockupViewModel ||
    (item.listItemViewModel &&
      item.listItemViewModel.content &&
      item.listItemViewModel.content.lockupViewModel);
  const rows = lockup?.metadata?.contentMetadataViewModel?.metadataRows;
  if (Array.isArray(rows)) {
    for (let i = 0; i < rows.length; i++) {
      const parts = rows[i]?.metadataParts;
      if (!Array.isArray(parts)) continue;
      for (let j = 0; j < parts.length; j++) {
        const text = parts[j]?.text?.content;
        if (typeof text === 'string' && text) return text;
      }
    }
  }
  // The web Shorts item: its title is the overlay's primary text.
  const shortText = item.shortsLockupViewModel?.overlayMetadata?.primaryText?.content;
  if (typeof shortText === 'string' && shortText) return shortText;
  return titleFromText(item.videoRenderer?.title) || titleFromText(item.compactVideoRenderer?.title);
}

/**
 * The forbidden word `title` contains, or null when it contains none. Returns
 * the matching word so the caller can say which word cut the video.
 */
export function titleMatchesFilter(title, words) {
  if (!title || !Array.isArray(words) || words.length === 0) return null;
  const lower = title.toLowerCase();
  for (let i = 0; i < words.length; i++) {
    if (lower.indexOf(words[i]) !== -1) return words[i];
  }
  return null;
}

// Runtime API (DevTools): set or read the word list without a rebuild. Setting
// writes through configWrite, which recomputes the filter flags, so the new
// words apply to the next response that is parsed (scroll, navigate, reload).
if (typeof window !== 'undefined') {
  window.__ytafVideoFilter = {
    /** @returns {string[]} the active forbidden words (built-in + runtime). */
    getWords: () => effectiveBlockedWords(configRead(WORDS_KEY)),
    /**
     * Sets the forbidden words (a comma/semicolon/newline separated string) and
     * returns them as parsed.
     */
    setWords: (raw) => {
      const value = String(raw ?? '');
      configWrite(WORDS_KEY, value);
      return parseTitleWords(value);
    },
    /** @returns {string[]} the active whitelist words (built-in + runtime). */
    getWhitelist: () => effectiveWhitelistWords(configRead(WHITELIST_KEY)),
    /**
     * Sets the whitelist words (a comma/semicolon/newline separated string) and
     * returns them as parsed. Good videos matching these are promoted to the
     * front of their list.
     */
    setWhitelist: (raw) => {
      const value = String(raw ?? '');
      configWrite(WHITELIST_KEY, value);
      return parseTitleWords(value);
    },
    /** @returns {boolean} whether the filter is enabled. */
    isEnabled: () => !!configRead(ENABLE_KEY),
    /** Enables or disables the filter. */
    setEnabled: (on) => configWrite(ENABLE_KEY, !!on)
  };
}
