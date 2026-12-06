import type { GalleryPhoto } from '@shotroom/shared';
import { describe, expect, it } from 'vitest';
import { photoSources } from './ClientGallery';

const photo: GalleryPhoto = {
  id: '00000000-0000-4000-8000-000000000001',
  filename: 'IMG_0412.jpg',
  width: 3000,
  height: 2000,
  thumbnailUrl: 'https://files.test/t.jpg',
  previewUrl: 'https://files.test/p.jpg',
  gridUrl: 'https://files.test/g.jpg',
  thumbnailWidth: 480,
  previewWidth: 2048,
  gridWidth: 1080,
  liked: false,
};

describe('photoSources', () => {
  it('offers the thumbnail, the grid image and the preview at their real widths', () => {
    expect(photoSources(photo)).toBe(
      'https://files.test/t.jpg 480w, https://files.test/g.jpg 1080w, https://files.test/p.jpg 2048w',
    );
  });

  it('falls back to the preview for a photo without a grid image yet', () => {
    expect(photoSources({ ...photo, gridUrl: null, gridWidth: null })).toBe(
      'https://files.test/t.jpg 480w, https://files.test/p.jpg 2048w',
    );
  });

  it('leaves out a file whose width is unknown', () => {
    const bare = { ...photo, gridUrl: null, gridWidth: null };
    expect(photoSources({ ...bare, thumbnailWidth: null })).toBe('https://files.test/p.jpg 2048w');
    expect(photoSources({ ...bare, thumbnailWidth: null, previewWidth: null })).toBeUndefined();
  });
});
