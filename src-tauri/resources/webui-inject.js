/*
 * 飞牛影视 Web UI 注入脚本（Tauri 版）
 * 对应原 Electron 版 src/preload/index.ts + plugins/playMaskButton.ts + plugins/titlebar.ts。
 * 由 webui.rs 以 initialization_script 注入，对每个文档（含导航后的远程文档）生效。
 *
 * 流程：
 *   1. 向 Rust 取 { token, domain }；
 *   2. 若当前文档没有登录态 Cookie，则写入 Cookie 并重新进入 /v；
 *   3. 已有登录态时接管播放按钮（调用 play_movie）与窗口控制。
 */
(async function () {
  'use strict';

  // 仅处理远程 Web UI 文档；本地占位页与 iframe 不处理。
  if (!/^https?:$/.test(location.protocol)) return;
  if (window.top !== window) return;

  function invoke(cmd, args) {
    var internals = window.__TAURI_INTERNALS__;
    if (!internals || typeof internals.invoke !== 'function') {
      return Promise.reject(new Error('Tauri IPC 不可用'));
    }
    return internals.invoke(cmd, args || {});
  }

  var ctx = null;
  try {
    ctx = await invoke('get_webui_context');
  } catch (e) {
    console.error('[FNTV] 读取上下文失败:', e);
    return;
  }
  if (!ctx || !ctx.token || !ctx.domain) return;

  var token = ctx.token;
  var domain = String(ctx.domain).replace(/\/+$/, '');

  // 只在服务器域内处理；本地占位页的跳转由 Rust 侧 navigate 负责
  var serverHost;
  try {
    serverHost = new URL(domain).host;
  } catch (e) {
    return;
  }
  if (location.host !== serverHost) return;

  /* ---------------- 登录态恢复 ---------------- */

  function hasTokenCookie() {
    return /(?:^|;\s*)Trim-MC-token=/.test(document.cookie);
  }

  var hadCookie = hasTokenCookie();
  document.cookie = 'Trim-MC-token=' + token + '; path=/; SameSite=Lax';
  document.cookie = 'mode=relay; path=/; SameSite=Lax';
  if (!hadCookie) {
    // 首次进入没有登录态，回到首页重新加载，请求便会带上 Cookie
    location.replace(domain + '/v');
    return;
  }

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
    var className = typeof button.className === 'string' ? button.className.toLowerCase() : '';
    if (className.indexOf('play-mask') >= 0 || className.indexOf('playmask') >= 0) return true;
    return !!button.closest('[class*="poster" i], [class*="card" i], a[href]');
  }

  function isDetailPage() {
    return /movie|episode|other|video|detail|play/i.test(location.pathname);
  }

  function managedButton(target) {
    var button = findSemanticPlayButton(target);
    if (!button) return null;
    if (isCardPlayButton(button)) return button;
    // 详情页的"播放"按钮：从当前地址取 GUID
    return isDetailPage() ? button : null;
  }

  function suppress(event) {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
  }

  var pressed = null;
  var handled = null;

  /* ---------------- MPV 唯一播放器：内置播放器一律接管 ---------------- */

  // 同一部影片 30 秒内只拉起一次 MPV，避免点击接管与页面接管重复启动
  var playGuard = window.__fntvPlayGuard || (window.__fntvPlayGuard = { guid: '', ts: 0 });

  function launchMpv(guid, sourceIndex) {
    var now = Date.now();
    if (guid && guid === playGuard.guid && now - playGuard.ts < 30000) return;
    playGuard.guid = guid;
    playGuard.ts = now;
    invoke('play_movie', { id: guid, sourceIndex: sourceIndex || 0 }).catch(function (err) {
      console.error('[FNTV] 拉起 MPV 失败:', err);
    });
  }

  // 只接管"真正的播放器"：大尺寸 + 时长超过 3 分钟（预告片/花絮不受影响）
  function isPlayerVideo(video) {
    if (!video || video.tagName !== 'VIDEO') return false;
    var w = video.clientWidth || video.videoWidth || 0;
    var h = video.clientHeight || video.videoHeight || 0;
    if (w < 480 || h < 260) return false;
    var d = video.duration;
    if (isFinite(d)) return d > 180;
    return !video.muted;
  }

  function takeOverPlayer(video) {
    if (!isPlayerVideo(video)) return;
    if (video.dataset.fntvTakenOver === '1') return;
    video.dataset.fntvTakenOver = '1';
    try { video.pause(); } catch (e) {}
    try { video.removeAttribute('src'); video.load(); } catch (e) {}
    var guid = findItemGuid(null);
    if (guid) launchMpv(guid, getSelectedSourceIndex());
    // 不停留在内置播放页：退回详情页，播放交给 MPV
    setTimeout(function () {
      if (history.length > 1) history.back();
      else location.replace(domain + '/v');
    }, 80);
  }

  document.addEventListener('play', function (e) { takeOverPlayer(e.target); }, true);
  document.addEventListener('playing', function (e) { takeOverPlayer(e.target); }, true);
  setInterval(function () {
    var videos = document.querySelectorAll('video');
    for (var i = 0; i < videos.length; i += 1) {
      if (!videos[i].paused && videos[i].currentTime > 0) takeOverPlayer(videos[i]);
    }
  }, 1000);

  function playManaged(button) {
    var detail = !isCardPlayButton(button);
    var guid = detail ? findItemGuid(null) : findItemGuid(button);
    if (!guid) {
      console.error('[FNTV] 未能识别播放项 GUID');
      return;
    }
    var sourceIndex = detail ? getSelectedSourceIndex() : 0;
    launchMpv(guid, sourceIndex);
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

})();
