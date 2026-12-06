// Copyright (c) 2026 林小卫 (DavidLam). MIT; see LICENSE in this directory.
// Adapted from views/converter/phone-frame.js at 33d8ff21ee1aecccd728411721f1f1535234a1e9.

/** Mount the phone chrome around the article shared by both preview modes. */
export function mountWechatPhoneFrame(frame: HTMLElement) {
  const decorative = { 'aria-hidden': 'true' };
  const statusBar = frame.createDiv({ cls: 'kx-phone-status-bar', attr: decorative });
  statusBar.createSpan({ cls: 'kx-phone-time', text: '9:41' });
  statusBar.createDiv({ cls: 'kx-phone-island' });
  const icons = statusBar.createDiv({ cls: 'kx-phone-status-icons' });
  const signal = icons.createSpan({ cls: 'kx-phone-signal' });
  for (let level = 1; level <= 4; level++) signal.createSpan();

  const wifi = icons.createSvg('svg', {
    cls: 'kx-phone-wifi', attr: { viewBox: '0 0 16 12', width: '12', height: '9', fill: 'currentColor' },
  });
  wifi.createSvg('path', {
    attr: {
      d: 'M8 9.5a1.25 1.25 0 1 1 0 2.5 1.25 1.25 0 0 1 0-2.5zm4.24-4.24a6 6 0 0 0-8.48 0 .75.75 0 0 1-1.06-1.06 7.5 7.5 0 0 1 10.6 0 .75.75 0 0 1-1.06 1.06zm-2.12 2.12a3 3 0 0 0-4.24 0 .75.75 0 1 1-1.06-1.06 4.5 4.5 0 0 1 6.36 0 .75.75 0 1 1-1.06 1.06z',
    },
  });
  icons.createSpan({ cls: 'kx-phone-battery' }).createSpan({ cls: 'kx-phone-battery-level' });

  const header = frame.createDiv({ cls: 'kx-phone-navigation', attr: decorative });
  header.createSpan({ text: '公众号预览' });
  const capsule = header.createDiv({ cls: 'kx-phone-capsule' });
  capsule.createSpan({ cls: 'kx-phone-capsule-dots', text: '•••' });
  capsule.createSpan({ cls: 'kx-phone-capsule-divider' });
  capsule.createSpan({ cls: 'kx-phone-capsule-circle' });

  const article = frame.createEl('article', {
    cls: 'kx-article-host kx-wechat-article', attr: { 'aria-label': '公众号文章预览', tabindex: '0' },
  });
  const home = frame.createDiv({ cls: 'kx-phone-home', attr: decorative });
  return { article, chrome: [statusBar, header, home] };
}
