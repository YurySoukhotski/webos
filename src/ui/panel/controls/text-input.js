// A text input row for a comma/semicolon/newline separated word-list setting
// (the video title filter blacklist / whitelist, features/adblock/title-filter.js).
// Mirrors the checkbox control: labelled with the setting's description, writes
// the setting on every keystroke and follows changes made elsewhere (the runtime
// __ytafVideoFilter API or another panel).
import {
  configAddChangeListener,
  configRead,
  configWrite,
  configGetDesc
} from '../../../core/config.js';
import { createElement } from '../../dom.js';

export function createWordInput(key) {
  const elInput = createElement('input', {
    type: 'text',
    class: 'ytaf-word-input',
    value: configRead(key),
    events: {
      input: (evt) => configWrite(key, evt.target.value)
    }
  });
  // Wide enough to type a word list into, on the panel row.
  elInput.style.flex = '1';
  elInput.style.minWidth = '140px';
  elInput.spellcheck = false;
  const elLabel = createElement(
    'label',
    { class: 'ytaf-word-row' },
    createElement('div', { class: 'ytaf-label-content' }, elInput, '\u00A0' + configGetDesc(key))
  );
  configAddChangeListener(key, (evt) => (elInput.value = evt.detail.newValue));
  return elLabel;
}
