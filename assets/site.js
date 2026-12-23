/** Landing page: current year and video player. YouTube is contacted only after a click. */
(() => {
  'use strict';

  const allowedVideos = new Map([
    ['i3xdJkqxBK8', 'The Script'],
    ['SWRWhE2yYJs', 'LetsHugo Manhunt Clutch'],
    ['6FRGj-8GBlE', 'Rust: Harbor Control']
  ]);

  const year = document.querySelector('#year');
  if (year) year.textContent = String(new Date().getFullYear());

  const modal = document.querySelector('#videoModal');
  const player = document.querySelector('#videoPlayer');
  const title = document.querySelector('#videoModalTitle');
  const externalLink = document.querySelector('#videoExternalLink');
  if (!modal || !player || !title || !externalLink) return;

  const open = (button) => {
    const id = button.dataset.videoId || '';
    if (!allowedVideos.has(id)) return;
    title.textContent = allowedVideos.get(id);
    externalLink.href = `https://www.youtube.com/watch?v=${encodeURIComponent(id)}`;
    const frame = document.createElement('iframe');
    frame.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?autoplay=1&rel=0`;
    frame.title = `${title.textContent} auf YouTube`;
    frame.allow = 'autoplay; encrypted-media; fullscreen; picture-in-picture';
    frame.allowFullscreen = true;
    frame.referrerPolicy = 'strict-origin-when-cross-origin';
    player.replaceChildren(frame);
    modal.showModal();
  };

  // Focus returns to the trigger through the native dialog; the player is removed so that playback stops.
  modal.addEventListener('close', () => player.replaceChildren());
  modal.addEventListener('click', (event) => { if (event.target === modal) modal.close(); });
  modal.querySelectorAll('[data-video-close]').forEach((button) => button.addEventListener('click', () => modal.close()));
  document.querySelectorAll('[data-video-id]').forEach((button) => button.addEventListener('click', () => open(button)));
})();
