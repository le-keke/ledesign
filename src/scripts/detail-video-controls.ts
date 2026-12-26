declare global {
  interface Window {
    __ledeDetailVideoControls?: boolean;
  }
}

function updateSoundButton(video: HTMLVideoElement, button: HTMLButtonElement) {
  const muted = video.muted;
  button.setAttribute('aria-pressed', muted ? 'false' : 'true');
  button.setAttribute('aria-label', muted ? 'Unmute video' : 'Mute video');
  button.querySelector<SVGElement>('.detail_video__icon--muted')?.classList.toggle('is-hidden', !muted);
  button.querySelector<SVGElement>('.detail_video__icon--unmuted')?.classList.toggle('is-hidden', muted);
}

const IDLE_MS = 3000;

type FullscreenElement = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

function fullscreenTarget(): Element | null {
  const doc = document as Document & { webkitFullscreenElement?: Element | null };
  return document.fullscreenElement || doc.webkitFullscreenElement || null;
}

function requestFullscreen(el: HTMLElement) {
  const target = el as FullscreenElement;
  const fn = target.requestFullscreen || target.webkitRequestFullscreen;
  if (fn) void Promise.resolve(fn.call(target)).catch(() => {});
}

function exitFullscreen() {
  const doc = document as Document & { webkitExitFullscreen?: () => Promise<void> | void };
  const fn = document.exitFullscreen || doc.webkitExitFullscreen;
  if (fn) void Promise.resolve(fn.call(document)).catch(() => {});
}

function updateFullscreenButton(wrapper: HTMLElement, button: HTMLButtonElement) {
  const active = fullscreenTarget() === wrapper;
  button.setAttribute('aria-label', active ? 'Exit fullscreen' : 'Fullscreen');
  button.setAttribute('aria-pressed', active ? 'true' : 'false');
  button.querySelector<SVGElement>('.detail_video__icon--enter')?.classList.toggle('is-hidden', active);
  button.querySelector<SVGElement>('.detail_video__icon--exit')?.classList.toggle('is-hidden', !active);
}

function armToolbarIdle(wrapper: HTMLElement) {
  const current = Number(wrapper.dataset.toolbarTimer || 0);
  if (current) window.clearTimeout(current);
  const timer = window.setTimeout(() => {
    wrapper.classList.add('is-toolbar-idle');
  }, IDLE_MS);
  wrapper.dataset.toolbarTimer = String(timer);
}

function revealToolbar(wrapper: HTMLElement) {
  wrapper.classList.remove('is-toolbar-idle');
  armToolbarIdle(wrapper);
}

function bindToolbarIdle(wrapper: HTMLElement) {
  if (wrapper.dataset.toolbarIdle === '1') return;
  wrapper.dataset.toolbarIdle = '1';
  wrapper.addEventListener('pointerenter', () => revealToolbar(wrapper));
  wrapper.addEventListener('pointermove', () => revealToolbar(wrapper));
  wrapper.addEventListener('pointerleave', () => armToolbarIdle(wrapper));
  revealToolbar(wrapper);
}

function syncToolbars(root: ParentNode = document) {
  root.querySelectorAll<HTMLElement>('[data-detail-video-controlled]').forEach((wrapper) => {
    bindToolbarIdle(wrapper);
    const sound = wrapper.querySelector<HTMLButtonElement>('[data-video-action="sound"]');
    const video = wrapper.querySelector<HTMLVideoElement>('video');
    if (sound && video) updateSoundButton(video, sound);
    const fullscreen = wrapper.querySelector<HTMLButtonElement>('[data-video-action="fullscreen"]');
    if (fullscreen) updateFullscreenButton(wrapper, fullscreen);
  });
}

export function installDetailVideoControls() {
  if (typeof window === 'undefined' || window.__ledeDetailVideoControls) return;
  window.__ledeDetailVideoControls = true;

  document.addEventListener('click', (event) => {
    const btn = (event.target as Element).closest<HTMLButtonElement>('[data-video-action]');
    if (!btn) return;
    const wrapper = btn.closest<HTMLElement>('[data-detail-video-controlled]');
    const video = wrapper?.querySelector<HTMLVideoElement>('video');
    if (!wrapper || !video) return;

    const action = btn.dataset.videoAction;
    if (action === 'sound') {
      video.muted = !video.muted;
      video.defaultMuted = video.muted;
      updateSoundButton(video, btn);
      if (!video.muted) void video.play().catch(() => {});
      return;
    }
    if (action === 'fullscreen') {
      if (fullscreenTarget() === wrapper) exitFullscreen();
      else requestFullscreen(wrapper);
    }
  });

  const onFullscreenChange = () => syncToolbars();
  document.addEventListener('fullscreenchange', onFullscreenChange);
  document.addEventListener('webkitfullscreenchange', onFullscreenChange);

  const hydrate = () => syncToolbars();
  document.addEventListener('astro:page-load', hydrate);
  document.addEventListener('astro:after-swap', hydrate);
}