import { skeletonStyleFromCssColor } from '@lib/detail-band-luminance';

declare global {
  interface Window {
    __ledeDetailMediaPlaceholder?: boolean;
  }
}

function markLoaded(wrapper: HTMLElement) {
  wrapper.classList.add('is-loaded');
}

function syncBandSkeletonVars(section: HTMLElement) {
  if (section.style.getPropertyValue('--detail-skeleton-pulse')) return;
  const bg = getComputedStyle(section).backgroundColor;
  const vars = skeletonStyleFromCssColor(bg);
  if (vars) section.setAttribute('style', `${section.getAttribute('style') ?? ''}${vars}`);
}

function bindMedia(wrapper: HTMLElement) {
  if (wrapper.dataset.placeholderBound === '1') return;
  wrapper.dataset.placeholderBound = '1';

  const asset = wrapper.querySelector<HTMLImageElement | HTMLVideoElement>('.detail_media__asset');
  if (!asset) return;

  if (asset instanceof HTMLImageElement) {
    if (asset.complete && asset.naturalWidth > 0) {
      markLoaded(wrapper);
      return;
    }
    asset.addEventListener(
      'load',
      () => markLoaded(wrapper),
      { once: true },
    );
    asset.addEventListener(
      'error',
      () => markLoaded(wrapper),
      { once: true },
    );
    return;
  }

  if (asset.readyState >= 2) {
    markLoaded(wrapper);
    return;
  }
  asset.addEventListener('loadeddata', () => markLoaded(wrapper), { once: true });
  asset.addEventListener('error', () => markLoaded(wrapper), { once: true });
}

function hydrate(root: ParentNode = document, reset = false) {
  root.querySelectorAll<HTMLElement>('[data-detail-band]').forEach(syncBandSkeletonVars);
  if (reset) {
    root.querySelectorAll<HTMLElement>('[data-detail-media]').forEach((el) => {
      delete el.dataset.placeholderBound;
      el.classList.remove('is-loaded');
    });
  }
  root.querySelectorAll<HTMLElement>('[data-detail-media]').forEach(bindMedia);
}

export function installDetailMediaPlaceholder() {
  if (typeof window === 'undefined' || window.__ledeDetailMediaPlaceholder) return;
  window.__ledeDetailMediaPlaceholder = true;

  document.addEventListener('astro:page-load', () => hydrate());
  document.addEventListener('astro:after-swap', () => hydrate(document, true));
}