# Shotroom

## 1. What it is

Shotroom helps photographers and photo studios deliver their work to clients and see what those clients like.

A studio uploads a shoot, including large RAW camera files, and sends each client one private link. The client opens the gallery without making an account, likes their favourite photos and downloads them in the quality they need. The first time they like or download, they leave their name, so the studio sees who chose what.

Today, studios share photos through general file-sharing tools. These tools shrink the photos or can't open RAW files, and they show nothing about the client's choices. Shotroom keeps every original exactly as shot, and turns each gallery into a record of the client's choices.

Every client gets a simple customer record (CRM) linked to their galleries, likes and downloads.

## 2. How photos are stored and delivered

**The original is never changed.** Each uploaded file is stored exactly as it was sent. Shotroom records a digital fingerprint of it, so a damaged upload is caught straight away. When a client downloads the original, they get the very same file.

**Light copies are made for viewing.** After each upload, Shotroom automatically makes three smaller copies:

| Copy          | Size (long side) | Used for                  |
| ------------- | ---------------- | ------------------------- |
| Thumbnail     | 480 px           | The studio's photo grid   |
| Gallery image | 1080 px          | The client's gallery page |
| Preview       | 2048 px          | One photo shown large     |

**Download copies are made on request.** Clients can download three versions:

- The original file.
- A full-size JPEG at 90% quality. This is useful when the original is a RAW file that most people can't open.
- A smaller web copy, 3200 px on the long side, for screens and social media.

The two JPEG copies are made the first time someone asks for them, and then kept. Most photos are never downloaded in every format, so this saves storage.

**Fast delivery.** Photos go straight from the studio's browser into storage, and straight from storage to the client, through private links that expire after an hour. Shotroom's own servers never carry the heavy files.

**Why it is both fast and full quality.** The gallery only loads the light copies, which are a small fraction of the size of the originals. The full-quality file is fetched only when someone actually downloads it.

## 3. Admin architecture

See `admin-architecture.png` (or `admin-architecture.svg`).
