/*
 * 飞牛影视 Web UI 注入脚本（Tauri 版）
 * 对应原 Electron 版 src/preload/index.ts + plugins/playMaskButton.ts + plugins/titlebar.ts。
 * 由 open_web_ui 命令替换占位符后，作为 WebviewWindow 的 initialization_script 注入。
 *
 * 目标：直接加载官方 Web UI（保留海报、侧边栏、全部页面），只接管播放与窗口控制。
 */
(function () {
  'use strict';

  var TOKEN = '__FNTV_TOKEN__';
  var DOMAIN = '__FNTV_DOMAIN__';

  // 原版通过 persist:fntv 的 Cookie 维持 Web UI 登录态；WebView2 侧用 document.cookie 等价恢复。
  if (TOKEN && TOKEN.indexOf('__FNTV_') !== 0 && /^https?:/.test(location.protocol)) {
    try {
      document.cookie = 'Trim-MC-token=' + TOKEN + '; path=/; SameSite=Lax';
      document.cookie = 'mode=relay; path=/; SameSite=Lax';
    } catch (e) {}
  }

  function invoke(cmd, args) {
    var internals = window.__TAURI_INTERNALS__;
    if (!internals || typeof internals.invoke !== 'function') {
      return Promise.reject(new Error('Tauri IPC 不可用'));
    }
    return internals.invoke(cmd, args || {});
  }

  // iframe 只负责渲染，不重复注入标题栏/播放接管。
  if (window.top !== window) return;

  /* ---------------- GUID 解析（移植 playTarget.ts） ---------------- */

  var GUID_PATTERN = /^(?:[a-z][a-z0-9]*_)?[a-f0-9]{32}$/i;
  var UUID_PATTERN = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
  var ROUTE_MARKERS = new Set(['movie', 'episode', 'other', 'video', 'detail', 'item', 'play']);
  var QUERY_KEYS = ['item_guid', 'itemGuid', 'guid', 'id'];

  function safeDecode(value) {
    try { return decodeURIComponent(value); } catch (e) { return value; }
  }

  function normalizeCandidate(value) {
    if (!value) return null;
    var candidate = safeDecode(String(value)).trim();
    if (!candidate || candidate.length > 128 || /[/?#&=]/.test(candidate)) return null;
    return candidate;
  }

  function extractFromPath(path) {
    var segments = path.split('/').map(normalizeCandidate).filter(Boolean);
    for (var i = segments.length - 2; i >= 0; i -= 1) {
      if (!ROUTE_MARKERS.has(segments[i].toLowerCase())) continue;
      var candidate = segments[i + 1];
      if (candidate && !ROUTE_MARKERS.has(candidate.toLowerCase())) return candidate;
    }
    for (var j = segments.length - 1; j >= 0; j -= 1) {
      if (GUID_PATTERN.test(segments[j]) || UUID_PATTERN.test(segments[j])) return segments[j];
    }
    return null;
  }

  function extractItemGuidFromUrl(value) {
    try {
      var url = new URL(value, 'http://fntv.local');
      for (var k = 0; k < QUERY_KEYS.length; k += 1) {
        var candidate = normalizeCandidate(url.searchParams.get(QUERY_KEYS[k]));
        if (candidate) return candidate;
      }
      var pathCandidate = extractFromPath(url.pathname);
      if (pathCandidate) return pathCandidate;
      var hash = url.hash.replace(/^#/, '');
      if (hash) {
        var hashUrl = new URL(hash.charAt(0) === '/' ? hash : '/' + hash, 'http://fntv.local');
        for (var h = 0; h < QUERY_KEYS.length; h += 1) {
          var hashCandidate = normalizeCandidate(hashUrl.searchParams.get(QUERY_KEYS[h]));
          if (hashCandidate) return hashCandidate;
        }
        return extractFromPath(hashUrl.pathname);
      }
    } catch (e) {
      return extractFromPath(value);
    }
    return null;
  }

  function isItemGuid(value) {
    var candidate = normalizeCandidate(value);
    return !!candidate && (GUID_PATTERN.test(candidate) || UUID_PATTERN.test(candidate));
  }

  function findItemGuid(element) {
    var current = element;
    var depth = 0;
    while (current && depth < 8) {
      var attrs = ['data-item-guid', 'data-item_guid', 'data-guid', 'data-id'];
      for (var i = 0; i < attrs.length; i += 1) {
        var value = current.getAttribute(attrs[i]);
        if (isItemGuid(value)) return value;
      }
      if (current.tagName === 'A') {
        var linkGuid = extractItemGuidFromUrl(current.href);
        if (linkGuid) return linkGuid;
      }
      var link = current.querySelector ? current.querySelector('a[href]') : null;
      if (link) {
        var innerGuid = extractItemGuidFromUrl(link.href);
        if (innerGuid) return innerGuid;
      }
      current = current.parentElement;
      depth += 1;
    }
    return extractItemGuidFromUrl(location.href);
  }

  function getSelectedSourceIndex() {
    var selectors = [
      '[data-source-index][aria-selected="true"]',
      '[data-source-index].semi-button-primary'
    ];
    for (var s = 0; s < selectors.length; s += 1) {
      var buttons = Array.prototype.slice.call(document.querySelectorAll(selectors[s]));
      if (!buttons.length) continue;
      var selected = buttons.findIndex(function (b) {
        return b.getAttribute('aria-selected') === 'true' || b.classList.contains('semi-button-primary');
      });
      var element = selected >= 0 ? buttons[selected] : buttons[0];
      var explicit = Number(element.dataset.sourceIndex);
      return Number.isInteger(explicit) && explicit >= 0 ? explicit : Math.max(selected, 0);
    }
    return 0;
  }

  /* ---------------- 播放按钮接管（移植 playMaskButton.ts） ---------------- */

  var PLAY_SELECTOR = 'button, [role="button"], [class*="play-mask__btn--play" i], [class*="playmask" i]';

  function findSemanticPlayButton(target) {
    if (!(target instanceof Element)) return null;
    var button = target.closest(PLAY_SELECTOR);
    if (!button || button.dataset.fntvHandled === 'true') return null;
    var className = typeof button.className === 'string' ? button.className.toLowerCase() : '';
    if (className.indexOf('play-mask') >= 0 || className.indexOf('playmask') >= 0) return button;
    var label = [button.getAttribute('aria-label'), button.getAttribute('title'), button.textContent]
      .filter(Boolean).join(' ').replace(/\s+/g, '').toLowerCase();
    if (/^(立即|继续|重新)?播放$/.test(label) || label === 'play') return button;
    if (button.querySelector('[data-icon*="play" i], [class*="play-icon" i]')) return button;
    return null;
  }

  function isCardPlayButton(button) {
    if (button.dataset.fntvDetailIntercepted === 'true') return false;
    var className = typeof button.className === 'string' ? button.className.toLowerCase() : '';
    if (className.indexOf('play-mask') >= 0 || className.indexOf('playmask') >= 0) return true;
    return !!button.closest('[class*="poster" i], [class*="card" i], a[href]');
  }

  function managedButton(target) {
    var button = findSemanticPlayButton(target);
    if (!button) return null;
    if (button.dataset.fntvDetailIntercepted === 'true') return button;
    return isCardPlayButton(button) ? button : null;
  }

  function suppress(event) {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
  }

  var pressed = null;
  var handled = null;

  function playManaged(button) {
    var detail = button.dataset.fntvDetailIntercepted === 'true';
    var guid = detail ? findItemGuid(null) : findItemGuid(button);
    if (!guid) return;
    var sourceIndex = detail ? getSelectedSourceIndex() : 0;
    invoke('play_movie', { id: guid, sourceIndex: sourceIndex }).catch(function (err) {
      console.error('[FNTV] 播放失败:', err);
    });
  }

  document.addEventListener('pointerdown', function (e) {
    var button = managedButton(e.target);
    if (!button) return;
    pressed = button;
    suppress(e);
  }, true);

  document.addEventListener('pointerup', function (e) {
    var button = managedButton(e.target);
    var shouldPlay = !!button && button === pressed;
    pressed = null;
    if (!button) return;
    suppress(e);
    if (!shouldPlay) return;
    handled = button;
    setTimeout(function () { if (handled === button) handled = null; }, 0);
    playManaged(button);
  }, true);

  document.addEventListener('pointercancel', function () { pressed = null; }, true);

  document.addEventListener('click', function (e) {
    var button = managedButton(e.target);
    if (!button) return;
    suppress(e);
    if (handled === button) { handled = null; return; }
    playManaged(button);
  }, true);

  /* ---------------- 自定义标题栏（移植 titlebar.ts） ---------------- */

  function injectTitlebar() {
    if (document.getElementById('fntv-titlebar')) return;

    var bar = document.createElement('div');
    bar.id = 'fntv-titlebar';
    bar.style.cssText = [
      'height:32px', 'width:100vw', 'background:transparent',
      '-webkit-app-region:drag', 'position:fixed', 'top:0', 'left:0',
      'z-index:99999', 'display:flex', 'justify-content:flex-end',
      'align-items:center'
    ].join(';');

    var controls = document.createElement('div');
    controls.style.cssText = '-webkit-app-region:no-drag;display:flex;gap:2px;padding-right:4px';

    function addButton(id, label, color, cmd) {
      var btn = document.createElement('button');
      btn.id = id;
      btn.title = label;
      btn.style.cssText = [
        'background:transparent', 'border:none', 'width:34px', 'height:32px',
        'display:flex', 'align-items:center', 'justify-content:center',
        'cursor:pointer', 'border-radius:4px', 'color:' + color, 'font-size:15px'
      ].join(';');
      btn.textContent = label;
      btn.addEventListener('mouseenter', function () { btn.style.background = 'rgba(127,127,127,0.25)'; });
      btn.addEventListener('mouseleave', function () { btn.style.background = 'transparent'; });
      btn.addEventListener('click', function () {
        invoke(cmd).catch(function (err) { console.error('[FNTV] 窗口控制失败:', err); });
      });
      controls.appendChild(btn);
    }

    addButton('fntv-min-btn', '\u2013', '#bbb', 'minimize_window');
    addButton('fntv-max-btn', '\u25a1', '#bbb', 'maximize_window');
    addButton('fntv-close-btn', '\u00d7', '#e81123', 'close_window');

    bar.appendChild(controls);
    (document.body || document.documentElement).appendChild(bar);
    document.body.style.paddingTop = '8px';
    document.documentElement.style.overflowY = 'hidden';
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', injectTitlebar);
  } else {
    injectTitlebar();
  }
})();
