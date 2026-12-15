// The initial page data on a full page load. YouTube sets `ytInitialData` and
// `ytInitialPlayerResponse` as object literals in the HTML, which the JSON.parse
// hook never sees (it only catches responses the app fetches and parses). Trap
// the globals so the filters run on the object before the app first reads it —
// this is what covers the browse / watch / search that arrives with the page.
import { filterInitialResponse } from './parse-hook.js';
import { log } from './log.js';

const INITIAL_VARS = ['ytInitialData', 'ytInitialPlayerResponse'];

/** A getter/setter around one initial-data global that filters on the way in. */
function trapVar(name) {
  let value;
  let diagLogged = false;
  Object.defineProperty(window, name, {
    configurable: true,
    enumerable: true,
    get() {
      return value;
    },
    set(next) {
      value = next;
      if (!next || typeof next !== 'object') return;
      filterInitialResponse(next);
      log.debug('initial data: filtered ' + name);
    }
  });
}

/**
 * Installs the traps once, at document_start, before the page assigns its
 * initial data. If a var is already set, the page script ran first and the data
 * was already read, so there is nothing left to trap for it this load.
 */
export function installInitialDataHooks() {
  for (let i = 0; i < INITIAL_VARS.length; i++) {
    const name = INITIAL_VARS[i];
    if (name in window) continue;
    trapVar(name);
  }
}
