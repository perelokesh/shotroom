// Builds small test photos for the verify scripts, so nobody needs a real camera file.
// A RAW stand-in is a TIFF container (as most RAW formats are) with a RAW file's extension.
import { writeFile } from 'node:fs/promises';
import { ExifTool } from 'exiftool-vendored';
import sharp from 'sharp';

/** What the test JPEG and the test RAW file are told about themselves. */
export const TEST_TAKEN_AT = '2024-03-09T14:05:06';
const EXIF_TIME = '2024:03:09 14:05:06';

async function picture(path: string) {
  await sharp({ create: { width: 3000, height: 2000, channels: 3, background: '#c84' } })
    .jpeg()
    .toFile(path);
}

export function createTestPhotoMaker() {
  const exiftool = new ExifTool({ maxProcs: 1 });
  return {
    /** A 3000 by 2000 JPEG held sideways (orientation 6) with a capture time and a GPS position. */
    async jpeg(path: string) {
      await picture(path);
      await exiftool.write(path, {}, [
        `-DateTimeOriginal=${EXIF_TIME}`,
        '-Orientation#=6',
        '-GPSLatitude=12.97',
        '-GPSLatitudeRef=N',
        '-GPSLongitude=77.59',
        '-GPSLongitudeRef=E',
        '-overwrite_original',
      ]);
    },

    /** A RAW stand-in with a 3000 by 2000 JPEG inside it, held sideways, with a capture time. */
    async rawWithPreview(path: string) {
      const inside = `${path}.preview.jpg`;
      await picture(inside);
      await writeFile(
        path,
        await sharp({ create: { width: 300, height: 200, channels: 3, background: '#888' } })
          .tiff()
          .toBuffer(),
      );
      await exiftool.write(path, {}, [
        `-PreviewImage<=${inside}`,
        `-DateTimeOriginal=${EXIF_TIME}`,
        '-Orientation#=6',
        '-overwrite_original',
      ]);
    },

    /** A RAW stand-in with nothing inside it that can be shown. */
    async rawWithoutPreview(path: string) {
      await writeFile(
        path,
        await sharp({ create: { width: 300, height: 200, channels: 3, background: '#888' } })
          .tiff({ compression: 'none' })
          .toBuffer(),
      );
      await exiftool.write(path, {}, [`-DateTimeOriginal=${EXIF_TIME}`, '-overwrite_original']);
    },

    close: () => exiftool.end(),
  };
}
