// @vitest-environment jsdom
import type { CreateUploadResponse, LibraryPhoto } from '@shotroom/shared';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createResumeStore } from './resumeStore';
import { UploadPanel } from './UploadPanel';

vi.mock('../crm/projectsApi', () => ({
  listAllProjects: async () => [{ id: 'p1', name: 'Wedding', isImported: false }],
}));

beforeAll(() => {
  // jsdom has <dialog> without its modal methods.
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function photo(id: string): LibraryPhoto {
  return {
    id,
    originalFilename: `${id}.jpg`,
    kind: 'JPEG',
    status: 'UPLOADED',
    bytes: 10,
    createdAt: '2026-12-17T10:00:00.000Z',
    previewState: 'READY',
    width: 300,
    height: 200,
    takenAt: null,
    sha256: null,
    thumbnailUrl: `http://storage.test/${id}/t.webp`,
    previewUrl: `http://storage.test/${id}/p.webp`,
    problem: null,
    duplicateOf: null,
    tags: [],
    project: { id: 'p1', name: 'Wedding' },
    eventId: null,
    deletedAt: null,
  };
}

describe('UploadPanel', () => {
  it('loads the library at most twice for a batch of 50 files', async () => {
    const stored: string[] = [];
    const libraryRequests: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.startsWith('/api/images')) {
          libraryRequests.push(url);
          const items = stored.map(photo);
          const counts = { all: items.length, processing: 0, attention: 0, deleted: 0 };
          return Response.json({ items, nextCursor: null, counts });
        }
        if (url === '/api/tags') return Response.json({ tags: [] });
        return Response.json({ error: `unexpected ${url}` }, { status: 500 });
      }),
    );
    let made = 0;
    const uploads = {
      createUpload: async (): Promise<CreateUploadResponse> =>
        ({ imageId: `img-${++made}`, uploadId: 'u', partSize: 1024, partCount: 1 }) as never,
      // The file is in the library once it has been sent.
      sendFile: async (_file: File, plan: CreateUploadResponse) => {
        await new Promise((resolve) => setTimeout(resolve, 1));
        stored.push(plan.imageId);
      },
      cancelUpload: async () => {},
      deletePhotos: async () => 0,
      resume: createResumeStore(null),
    };

    const { container } = render(
      <MemoryRouter>
        <UploadPanel onSessionEnded={() => {}} uploads={uploads} />
      </MemoryRouter>,
    );
    await screen.findByText('No photos yet. Choose photos or drop them here');
    expect(libraryRequests).toHaveLength(1);

    const input = container.querySelector<HTMLInputElement>('input[type=file]')!;
    const files = Array.from({ length: 50 }, (_, n) => new File(['x'], `IMG_${n}.jpg`));
    await userEvent.upload(input, files);
    await userEvent.click(await screen.findByRole('button', { name: 'Upload 50 photos' }));

    await waitFor(() => expect(stored).toHaveLength(50));
    await waitFor(() => expect(container.querySelectorAll('img')).toHaveLength(50));
    // The first load, and one when the batch ended. Not one per file.
    expect(libraryRequests.length).toBeLessThanOrEqual(2);
    expect(libraryRequests).toHaveLength(2);
  });

  it('offers RAW and JPEG files only in the file picker', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) =>
        String(input) === '/api/tags'
          ? Response.json({ tags: [] })
          : Response.json({
              items: [],
              nextCursor: null,
              counts: { all: 0, processing: 0, attention: 0, deleted: 0 },
            }),
      ),
    );
    const { container } = render(
      <MemoryRouter>
        <UploadPanel onSessionEnded={() => {}} />
      </MemoryRouter>,
    );
    await screen.findByText('No photos yet. Choose photos or drop them here');
    const accept = container.querySelector('input[type=file]')!.getAttribute('accept')!;
    expect(accept.split(',').sort()).toEqual(
      ['.arw', '.cr2', '.cr3', '.dng', '.jpeg', '.jpg', '.nef', '.orf', '.raf', '.rw2'].sort(),
    );
    expect(screen.getByText(/RAW and JPEG files, up to/)).toBeTruthy();
  });
});
