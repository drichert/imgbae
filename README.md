# imgbae

**imgbae** is an image-first, self-hosted browser for local folders and mounted network shares, with a focus on AI-generated images (ComfyUI metadata, tags, notes, local captioning and upscaling).

Browsing is read-only by default. Features that write (tags, notes, upscaling, deletion) are described below; file deletion and upscaling are opt-in.

## Features

- **Appearance** in Settings offers Original (default), Darkroom, Graphite, Paper, Terminal and Orchid. System follows your OS preference using Paper for light and Original for dark. Set the viewer background separately to Theme, Black, Gray, White or Checkerboard. Choose icons independently from Original, Solid, Classic, Pixel, Minimal and Industrial using the preview rows. All appearance settings are saved per browser.

- **Browse** one or more named library roots with paginated folders, sorting by name, date or size, and a responsive thumbnail grid.
- **Viewer** with a large preview, keyboard navigation (`←` `→`, `Esc`, `Del`) and a tabbed inspector panel: **Info**, **Meta** and **GPU**.
- **Image properties**: dimensions, format, file size and modified date.
- **ComfyUI metadata**: a badge in the grid and viewer for PNGs with a recognizable embedded prompt or workflow. See [docs/COMFYUI_METADATA.md](docs/COMFYUI_METADATA.md).
- **Metadata viewer**: embedded PNG text chunks as readable text, raw, or a collapsible JSON tree, with a copy button.
- **Search** across all roots by filename, tags and note text.
- **Tags**: per-image tags, bulk tagging of checked images, and click-to-search.
- **Notes**: free text per image.
- **Sets**: save checked images into named sets (**Add to Set** in the selection bar).
- **Generate text** (GPU tab): captions or answers about an image from a local Ollama vision model, with a custom prompt, saved presets and advanced sampling settings. **Save text and settings** appends the result, with its prompt, model and sampling settings, to `texts.json` beside the tags file.
- **Model upscaling** (GPU tab): 4× upscaling with Real-ESRGAN ncnn Vulkan models.
- **ComfyUI status bar**: current job progress and queue depth, plus CPU, GPU, VRAM and RAM meters, labelled with the hostname they describe. The RAM meter highlights the share held by GPU processes (from `nvidia-smi`). Turn it off, hide the meters, or change the update interval (0.5 to 10 s, default 1 s) in the settings menu; these choices are per browser. It looks for ComfyUI at `127.0.0.1:8188` (override with `IMGBAE_COMFYUI` or `comfyui` in the config file). CPU/GPU/RAM meters read the machine imgbae runs on, so they only appear when ComfyUI is on the same machine; for a remote ComfyUI, VRAM and RAM come from its `/system_stats`. Step-level progress depends on ComfyUI broadcasting it to this connection, otherwise the bar shows an activity animation while a job runs.
- **Opt-in deletion** of single images, restricted to allowlisted roots.

## Requirements

- Node.js 22+
- A local or mounted directory containing images
- Optional: [Ollama](https://ollama.com) (text generation), [Real-ESRGAN ncnn Vulkan](https://github.com/xinntao/Real-ESRGAN-ncnn-vulkan) (upscaling), `nvidia-smi` (VRAM check before text generation)

## Quick start

```sh
npm install
IMGBAE_ROOT=/absolute/path/to/images npm run dev
```

Open http://localhost:5173.

## Configuration

Keep your library folders in a config file. Each key under `roots` is the name shown in the library; each value is an absolute folder path.

```json
{
  "host": "127.0.0.1",
  "port": 3001,
  "roots": {
    "ComfyUI outputs": "/absolute/path/to/output",
    "Archive": "/mnt/photos/archive"
  },
  "deleteRoots": ["ComfyUI outputs"],
  "tagsFile": "/absolute/path/to/tags.json",
  "realesrgan": "/absolute/path/to/realesrgan-ncnn-vulkan"
}
```

```sh
IMGBAE_CONFIG=/absolute/path/to/imgbae.json npm run dev
```

Restart imgbae after editing the file. `host`, `port`, `deleteRoots`, `tagsFile` and `realesrgan` are all optional.

| Variable | Purpose |
| --- | --- |
| `IMGBAE_CONFIG` | Path to the JSON config file |
| `IMGBAE_ROOTS` | JSON object of name → folder; overrides `roots` in the file |
| `IMGBAE_ROOT` | A single unnamed root (keeps old bookmarks working); used when neither of the above is set |
| `IMGBAE_HOST`, `IMGBAE_PORT` | API listen address (default `127.0.0.1:3001`) |
| `IMGBAE_PASSWORD_HASH` | Shared password hash from `npm run password`. Overrides `passwordHash` in the config file |
| `IMGBAE_WEB_HOST` | Frontend listen address (default `127.0.0.1:5173`) |
| `IMGBAE_DELETE_ROOTS` | JSON array of root names where deletion is allowed; replaces `deleteRoots` |
| `IMGBAE_TAGS_FILE` | Location of the tags file; notes are saved beside it |
| `IMGBAE_VISION_MODEL` | Default Ollama vision model (default `qwen3-vl:4b`) |
| `IMGBAE_COMFYUI` | ComfyUI address for the status bar (default `http://127.0.0.1:8188`) |
| `IMGBAE_SSL_DIR` | Folder holding `cert.pem` and `key.pem` for HTTPS (default `~/.local/share/imgbae/ssl`) |
| `IMGBAE_REALESRGAN` | Path to the `realesrgan-ncnn-vulkan` executable; enables upscaling |

Library paths include the root name, so bookmarks follow the name even if the folder moves.

## Password protection

Access stays open until you configure a shared password. Everyone who signs in has the same permissions, including deletion in enabled roots.

1. Run `npm run password` in the checkout after installing dependencies. Enter your password twice at the hidden prompts.
2. Copy the complete `scrypt-v1:…` output into the top-level `passwordHash` string in your `IMGBAE_CONFIG` JSON file, or set `IMGBAE_PASSWORD_HASH` in the API service environment. Keep the hash private and outside the web root. Empty or malformed hashes prevent startup.
3. Rebuild and deploy both apps, then restart the API. Use [HTTPS](docs/NETWORK_ACCESS.md#https) over the LAN. Verify in a private window that the sign-in screen appears and `/api/roots` returns 401.

Use **Settings → Sign out** to end a session. Sessions expire after 12 hours or when the API restarts. To rotate the password, replace the hash and restart. The API limits failed attempts to ten per minute across all clients. Static frontend assets and the session endpoint remain public. Health probes can use `GET /api/session` because `/api/health` requires sign-in when protection is enabled.

## Network access

By default everything listens on loopback. To use the browser from another machine on a trusted home LAN, bind **only the frontend** to the server's private LAN IPv4 address:

```sh
IMGBAE_ROOT=/absolute/path/to/images IMGBAE_WEB_HOST=192.168.1.50 npm run dev
```

The frontend proxies `/api` to the loopback API, so only port 5173 needs to be reachable, and only from the trusted subnet. Wildcard (`0.0.0.0`) and public-IP bindings are refused, but that can't defeat port forwarding, a public reverse proxy, a tunnel or a permissive firewall. Without [password protection](#password-protection), anyone who can reach the UI can view images and edit tags and notes, and, where enabled, delete and upscale. Never expose it to the internet or an untrusted network; use an SSH tunnel for remote access. See [docs/NETWORK_ACCESS.md](docs/NETWORK_ACCESS.md).

To serve the frontend over HTTPS, run `scripts/setup-ssl.sh [host-or-ip ...]` (needs `openssl`). It creates a private CA and a server certificate covering `localhost`, the hostname, `IMGBAE_WEB_HOST` and any hosts you list, then prints where `ca.pem` is; import that into the browsers or devices that should trust imgbae. `npm run dev` uses HTTPS automatically once `cert.pem` and `key.pem` exist (delete them to go back to HTTP). HTTPS encrypts traffic but is not authentication.

For images on another machine, mount the share (NFS, SMB/CIFS, sshfs, etc.) on the machine running the API and configure the mount as a root. No agent is needed on the NAS. Development currently targets local disks, so share performance is untested; see [docs/NETWORK_SHARES.md](docs/NETWORK_SHARES.md).

## Tags and notes

Open an image and use **Tags** in the Info tab. Type and press Enter (or separate several with commas) to add; click a tag to search for it. Tags appear on grid tiles. Check several tiles to tag them together or remove a tag from all of them. Tags are case-insensitive, up to 40 characters, with up to 50 per image. The search **Tags** field finds images that have all the listed tags.

**Notes** hold up to 5000 characters of free text per image. They save when you click away or press **Save note**; clearing the box removes the note. Search has a **Note text** field (case-insensitive) that combines with filename and tags.

Both are stored outside your image folders and library: tags in a single JSON file (default `~/.local/share/imgbae/tags.json`, or under `XDG_DATA_HOME`) and notes in `notes.json` beside it. They are keyed by library path, so renaming or moving a file outside imgbae detaches its tags and note. Deleting an image in imgbae removes them. Back these files up if they matter to you.

## Favorites

Click the heart on a grid tile, or the heart in the viewer, to favorite an image. Press `F` to toggle it: in the viewer it applies to the open image; in the grid, to the tile under the mouse, or the focused tile (the arrow keys move between tiles) when none is hovered. With tiles checked, `F` or the **Favorite** button favorites them all (or unfavorites them all if they already are). The **Favorites** entry in the sidebar lists every favorite across the library. Favorites are saved in `stars.json` beside the tags file, keyed by library path like tags and notes, and deleting an image in imgbae removes it from favorites.

## Selecting images

In the grid, `P` checks every image on the page and `R` adds the row of the tile under the mouse (or the focused tile) to the selection. `P` replaces the selection. `Esc` clears it.

## Sets

Check one or more tiles and use **Add to Set** in the selection bar (the viewer has the same button for the open image): pick an existing set or **New set**. A new set asks for a name, suggesting `Set 1`, `Set 2`, and so on (up to 80 characters; leaving it blank uses the suggestion). Adding an image already in the set does nothing, and deleting an image in imgbae removes it from its sets. Sets are stored in `sets.json` beside the tags file, keyed by library path like tags and notes. Each set also gets a button in the left nav under the library folders that shows the set's images in the grid. Opening an image from there, the arrow keys move only through the set, and the viewer header shows the set name and the image's position in it. Outside a set, the Info tab lists the sets the open image belongs to as links to their grids (an ordinary search result, so it pages through the whole library).

## Generate text with a local vision model

Run Ollama on the same machine as the API and install the default model:

```sh
ollama pull qwen3-vl:4b
```

Open an image, go to the **GPU** tab and click **Generate text**. The **?** button names the model in use, and other installed vision models can be chosen. Optional controls:

- A **prompt** (blank gives a general description). The prompt and settings persist as you move between images.
- Named **presets**, saved in your browser.
- **Show advanced**: temperature, top-K, top-P, repeat penalty and max tokens, each with help text.

The API sends an oriented JPEG preview (up to 1280 px per side) to Ollama at `127.0.0.1:11434`. Animated and multipage images use the first frame or page. If output hits the max-token limit, imgbae says so; thinking models spend tokens reasoning first, so keep the limit generous (default 2048). Before running, imgbae uses `nvidia-smi` (when present) to check that the model fits in free VRAM, unloading a partly-CPU-loaded model so it reloads onto the GPU, and otherwise suggests freeing memory, for example by pausing ComfyUI. The result is shown in the viewer; the image file is untouched.

## Model-based upscaling

Install Real-ESRGAN ncnn Vulkan and set `IMGBAE_REALESRGAN` (or `realesrgan` in the config file). Every `.param`/`.bin` pair in the `models` folder next to the executable becomes a choice, so extra models such as 4x-UltraSharp can be dropped in. Upscaling is off until this is set.

In the **GPU** tab, choose a model under **Upscale 4× with model** and click **Create upscaled copy**. Optionally tick **Downscale for print** and pick a print size to follow the upscale with an ImageMagick Lanczos resize (requires `magick` on the server). With **Center crop** (the default) the image is first trimmed evenly to the print aspect ratio and then resized to exactly the pixel size, like ComfyUI's Upscale Image node; without it the image is fitted inside the size, keeping its aspect ratio. Print sizes live in [apps/api/downscale_print.json](apps/api/downscale_print.json) as `name` and `dim_px`, plus an optional `print_specs` object with `dim_in` (inches) and `dpi` (omit it for non-print targets like Instagram, and only the pixel size is shown); edit it and restart the API to add more. The result is a new PNG beside the original named `<name>-<model>-4x.png` (with `-<W>x<H>` appended when downscaled), tagged `upscale`. Existing files are never overwritten and the original is untouched. One upscale runs at a time, and closing the request cancels it. Because this writes into the library folder, enable it only where that is acceptable.

## Opt-in permanent deletion

Deletion is **off by default**. List the root names where it is allowed in `deleteRoots` in the config file (or `IMGBAE_DELETE_ROOTS`; an empty array disables it). For a single `IMGBAE_ROOT` library, use `[""]`:

```sh
export IMGBAE_DELETE_ROOTS='[""]'
IMGBAE_ROOT=/absolute/path/to/images npm run dev
```

Restart the API and reload the viewer. Open an image, click the trash icon (or press `Del`), review the path, and choose **Delete permanently**. The API checks the permitted root, file type, size and modification time first. There is no trash or undo.

## Safety

- Every request must resolve inside a configured root, including after resolving symlinks.
- Unsupported file types cannot be served through the image endpoint.
- Image files are never modified; tags, notes and presets live elsewhere.
- Writes into the library are limited to upscaled copies (when enabled) and deletion (allowlisted roots only).
- One optional shared password. No per-user accounts or roles.

## Development

```sh
npm ci
npm run typecheck
npm run test
npm run build
```

The repo is an npm workspace: `apps/api` (Fastify, Sharp) and `apps/web` (React, Vite). There is no bundled production deployment yet; imgbae is aimed at local development and trusted-LAN use.

## Docs

- [docs/ROADMAP.md](docs/ROADMAP.md): staged plan (SQLite catalog and metadata search, image management, conversion, GPU backend selection)
- [docs/COMFYUI_METADATA.md](docs/COMFYUI_METADATA.md): how the ComfyUI indicator works and its limits
- [docs/NETWORK_ACCESS.md](docs/NETWORK_ACCESS.md), [docs/NETWORK_SHARES.md](docs/NETWORK_SHARES.md)
- [docs/AI_DEVELOPMENT.md](docs/AI_DEVELOPMENT.md): decision and review evidence

## License

imgbae is licensed under the [GNU Affero General Public License, version 3 only](LICENSE) (`AGPL-3.0-only`).
