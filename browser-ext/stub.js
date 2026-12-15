// Dev stub: lets the youtube-webos userScript run inside a desktop browser.
// webOS injects webOSUserScripts at document_start into the YouTube TV page;
// this extension does the same. The app only expects `window.launchParams`
// (guarded in core/launch.js) and the `webOSRelaunch` event (harmless if absent),
// so nothing else is needed. The one thing a browser cannot do is press the
// TV remote's GREEN button, which opens the settings panel - so we map a real
// keyboard key to a synthetic GREEN press (keyCode 404, per src/core/remote.js).
(function () {
  'use strict';

  var GREEN_CODE = 404;
  var SYNTHETIC = '__ytafSynthetic';

  function dispatchRemoteKey(code) {
    var opts = {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      key: 'Green',
      code: 'Green',
      keyCode: code,
      which: code,
      charCode: 0
    };
    var kd = new KeyboardEvent('keydown', opts);
    var ku = new KeyboardEvent('keyup', opts);
    // The app reads keyCode/which through getters; force them the way it does.
    Object.defineProperty(kd, 'keyCode', { get: function () { return code; } });
    Object.defineProperty(ku, 'keyCode', { get: function () { return code; } });
    kd[SYNTHETIC] = true;
    ku[SYNTHETIC] = true;
    var target = document.body || document;
    target.dispatchEvent(kd);
    target.dispatchEvent(ku);
  }

  // Exposed for DevTools: open/close the settings panel.
  window.__ytafOpenSettings = function () { dispatchRemoteKey(GREEN_CODE); };

  // Press G or F2 (outside a text field) = the TV's GREEN button.
  document.addEventListener(
    'keydown',
    function (e) {
      if (!e.isTrusted) return; // ignore our own synthetic events
      var inField = e.target && e.target.closest && e.target.closest('input,textarea,[contenteditable="true"]');
      if (inField) return;
      if (e.key === 'g' || e.key === 'G' || e.key === 'F2') {
        e.preventDefault();
        e.stopPropagation();
        dispatchRemoteKey(GREEN_CODE);
      }
    },
    true
  );

  console.info('[youtube-webos] dev harness active on this page. Press G or F2 to open settings (GREEN). window.__ytafOpenSettings() also works.');
})();
