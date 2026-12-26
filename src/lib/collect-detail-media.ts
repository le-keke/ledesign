import type { DetailSection, DetailVideoControls } from '@data/project-details';

export type { DetailVideoControls };

export function collectDetailMedia(
  sections: DetailSection[],
): { src: string; kind: 'image' | 'video' }[] {
  const out: { src: string; kind: 'image' | 'video' }[] = [];

  const push = (src: string | undefined, kind: 'image' | 'video') => {
    if (src) out.push({ src, kind });
  };

  for (const section of sections) {
    for (const block of section.blocks) {
      switch (block.type) {
        case 'detail_cover':
          push(block.src, block.kind === 'video' ? 'video' : 'image');
          break;
        case 'detail_line_image':
          push(block.src, block.kind);
          break;
        case 'detail_line_image_double':
          push(block.left.src, block.left.kind);
          push(block.right.src, block.right.kind);
          break;
        case 'detail_line': {
          const medias = block.aside.medias?.length
            ? block.aside.medias
            : block.aside.media
              ? [block.aside.media]
              : [];
          for (const m of medias) push(m.src, m.kind);
          break;
        }
      }
    }
  }
  return out;
}

export function hasVideoControls(controls?: DetailVideoControls): boolean {
  return Boolean(controls?.sound || controls?.fullscreen);
}