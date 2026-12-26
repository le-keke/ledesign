declare global {
  interface Window {
    __ledeHomeCoverPrefetch?: boolean;
  }
}

function prefetch(href: string) {
  const link = document.createElement('link');
  link.rel = 'prefetch';
  link.href = href;
  document.head.appendChild(link);
}

function installNavFeedback() {
  document.addEventListener(
    'click',
    (event) => {
      const link = (event.target as Element).closest<HTMLAnchorElement>('a.cover[href]:not([aria-disabled])');
      if (!link) return;
      document.documentElement.classList.add('is-route-loading');
    },
    true,
  );

  const clear = () => document.documentElement.classList.remove('is-route-loading');
  document.addEventListener('astro:after-swap', clear);
  document.addEventListener('astro:page-load', clear);
}

function prefetchCovers() {
  if (!document.querySelector('[data-home]')) return;

  const links = [...document.querySelectorAll<HTMLAnchorElement>('a.cover[href]')];
  if (!links.length) return;

  const seen = new Set<string>();

  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const el = entry.target as HTMLAnchorElement;
        observer.unobserve(el);
        const href = el.href;
        if (!href || seen.has(href)) continue;
        seen.add(href);
        prefetch(href);
      }
    },
    { rootMargin: '320px 0px', threshold: 0.01 },
  );

  links.forEach((link) => observer.observe(link));

  document.addEventListener('astro:after-swap', () => {
    observer.disconnect();
    prefetchCovers();
  });
}

export function installHomeCoverPrefetch() {
  if (typeof window === 'undefined' || window.__ledeHomeCoverPrefetch) return;
  window.__ledeHomeCoverPrefetch = true;

  installNavFeedback();

  document.addEventListener('astro:page-load', prefetchCovers);
}