# imgbae

**imgbae** is an image-first, self-hosted browser for local folders and mounted network shares.

## Milestone 1: browse and view

The first PR is deliberately **read-only**:

- Browse folders across one or more explicitly configured filesystem roots
- View a responsive image thumbnail grid and open a larger image preview
- See file sizes, modified times and image dimensions
- Move through image previews with the keyboard
- Page through large directories
- Show a ComfyUI metadata indicator for PNGs containing recognizable embedded prompt or workflow fields (read-only, bounded metadata reads)
- Inspect embedded PNG text metadata (readable or raw) and search the collection by filename and tag

Milestone 1 shipped with no delete, rename, write, upload or conversion APIs. An explicitly opt-in, single-image deletion API has since been added; see below.

### Requirements

Node.js 22+ and a local or mounted directory containing images.

### Development

```sh
npm install
IMGBAE_ROOT=/absolute/path/to/images npm run dev
```

To keep your library folders in a config file, save an `imgbae.json` file with a `roots` object. Each key is the name shown in the library, and each value is an absolute folder path.

```json
{
  "host": "127.0.0.1",
  "port": 3001,
  "roots": {
    "ComfyUI outputs": "/absolute/path/to/output",
    "Archive": "/mnt/photos/archive"
  }
}
```

```sh
IMGBAE_CONFIG=/absolute/path/to/imgbae.json npm run dev
```

Restart Imgbae after editing the file. You can also set `IMGBAE_ROOTS` directly to the JSON object inside `roots`. For the folder list, `IMGBAE_ROOTS` takes precedence over `roots` in the file, followed by `IMGBAE_ROOT`.

Each named folder appears on the library home. Library search covers all configured folders. Names are used in folder and image paths, so bookmarks follow the name even if the underlying folder moves. Keep using `IMGBAE_ROOT` to preserve existing single-folder bookmarks.

Open http://localhost:5173. The config file’s optional `host` and `port` set the API listen address and default to `127.0.0.1` and `3001`. `IMGBAE_HOST` and `IMGBAE_PORT` override those fields. The Vite frontend listens on `127.0.0.1:5173` by default and proxies `/api` to the effective API address.

To use the browser from another machine on your trusted home LAN, bind **only the frontend** to the server's specific private LAN IPv4 address:

```sh
IMGBAE_ROOT=/absolute/path/to/images IMGBAE_WEB_HOST=192.168.1.50 npm run dev
```

Replace `192.168.1.50` with the actual address on the machine running imgbae. From another LAN device, open `http://192.168.1.50:5173`. The API should remain bound to `127.0.0.1`; only port 5173 needs to be reachable across the trusted LAN. Configure any host firewall to allow it **only from the trusted local subnet**.

The server refuses wildcard (`0.0.0.0`) and public-IP bindings for both API and development frontend. These checks reduce accidental exposure, but **cannot defeat router port-forwarding, a publicly reachable reverse proxy, a tunnel, or an insecure host firewall**. Do not enable those routes. Library browsing has no authentication, so anyone who can reach the trusted-LAN UI can view images. Deletion is separately disabled by default and requires a server-side root allowlist. Do not expose this development app on an untrusted network; require full authentication and authorization before additional writes. See [network-access guidance](docs/NETWORK_ACCESS.md).

If your images live on another LAN machine, **mount the remote share** on the machine running the API (NFS, SMB/CIFS, sshfs, etc.), then configure the mount in your config file, `IMGBAE_ROOTS`, or `IMGBAE_ROOT`. The app does not require an agent on your NAS. Current development targets local disks, so share performance hasn't been tested yet; see [docs/NETWORK_SHARES.md](docs/NETWORK_SHARES.md).

When upgrading an existing deployment, update its exported configuration variables to the `IMGBAE_` names; the previous names are no longer recognized.

### Local image descriptions

Run Ollama on the same machine as the imgbae API and install the default vision model with `ollama pull qwen3-vl:4b`. To use a different installed vision model, set `IMGBAE_VISION_MODEL` in the API environment and restart imgbae.

Open an image and click **Generate text** in the inspector (the **?** button names the vision model in use). Optionally enter a prompt (blank gives a general description). The prompt and settings stay as you move between images, and you can save them as named presets and open **Show advanced** to tune temperature, top-K, top-P, repeat penalty and max tokens; each has its own help text. The API sends an oriented JPEG preview (up to 1280 px on each side) to Ollama at `127.0.0.1:11434`. Animated and multipage images use the first frame or page. If the text hits the max-token limit, imgbae says so; thinking models spend tokens reasoning first, so keep the limit generous (default 2048). The caption stays in the open viewer and the original file is untouched.

### Model-based upscaling

Install [Real-ESRGAN ncnn Vulkan](https://github.com/xinntao/Real-ESRGAN-ncnn-vulkan) and set `IMGBAE_REALESRGAN` (or `realesrgan` in the config file) to the absolute path of the `realesrgan-ncnn-vulkan` executable. Upscaling is off until this is set. Every `.param`/`.bin` pair in the `models` folder next to the executable becomes a choice, so extra models such as 4x-UltraSharp can be dropped in.

Open an image, choose a model under **Upscale 4× with model** in the inspector, and click **Create upscaled copy**. The result is a new PNG beside the original named `<name>-<model>-4x.png`; an existing file is never overwritten and the original is untouched. The new image is tagged `upscale`. One upscale runs at a time, and closing the request cancels it. Because this writes into the library folder, enable it only where that is acceptable.

Optional API environment variables: `IMGBAE_PORT=3001`, `IMGBAE_HOST=127.0.0.1`. Prefer keeping the API on loopback and using the web proxy for trusted-LAN access. Do **not** expose the unauthenticated API or development server to the internet or an untrusted LAN. Authentication and production deployment are separate milestones. Prefer an SSH tunnel for remote access outside your home LAN.

### Opt-in permanent image deletion

Deletion is **off by default**. In the file selected by `IMGBAE_CONFIG`, add `deleteRoots` alongside `roots`. List the exact names of folders where deletion is enabled. Anyone who can reach the API can delete images in those roots.

```json
{
  "roots": {
    "ComfyUI outputs": "/absolute/path/to/output",
    "Archive": "/mnt/photos/archive"
  },
  "deleteRoots": ["ComfyUI outputs"]
}
```

Restart the API and reload the viewer after editing the file. `IMGBAE_DELETE_ROOTS`, when set, replaces the config list. An empty array disables deletion. For a single `IMGBAE_ROOT` library, use `[""]` to enable its unnamed root.

Example environment settings for a single root

```sh
export IMGBAE_DELETE_ROOTS='[""]'
IMGBAE_ROOT=/absolute/path/to/images npm run dev
```

Open an image, click the trash icon, review the path, and choose **Delete permanently** or **Cancel**. The API checks the permitted root, file type, size, and modification time before removing the original file. There is no trash or undo.

## Build

```sh
npm ci
npm run typecheck
npm run test
npm run build
```

Build output is not yet a bundled production deployment; this first milestone is aimed at local development and review.

## Roadmap

See [docs/COMFYUI_METADATA.md](docs/COMFYUI_METADATA.md) for how the embedded ComfyUI metadata indicator works and its detection limits. See [docs/AI_DEVELOPMENT.md](docs/AI_DEVELOPMENT.md) for decision and review evidence.

See [docs/ROADMAP.md](docs/ROADMAP.md) for the explicitly staged features, including ComfyUI metadata indicators, metadata management, ImageMagick conversion, resizing, and GPU-accelerated AI upscaling.

## Safety

Every API request must resolve inside the selected configured library root, including after resolving symlinks. Unsupported files cannot be served through the image endpoint. Read-only behavior remains the default. The deletion endpoint requires an explicitly enabled root.

## Notes

Use **Notes** in the details panel to attach free text to an image (up to 5000 characters). The note saves when you click away from the box or press **Save note**; clear the box to remove it. The library search has a **Note text** field that finds images whose note contains the text (ignoring case), optionally combined with a filename and tags.

Notes are saved in `notes.json` beside the tags file, never in the image files. Like tags, they are keyed by library path, so renaming or moving a file outside imgbae detaches its note; deleting an image in imgbae removes its note.

## Tags

Open an image and use **Tags** in the details panel to add tags (type and press Enter; separate several with commas) or remove them. Click a tag to search for it. Tags show on gallery tiles, and the library search has a **Tags** field: list several to find images that have all of them, optionally combined with a filename. Tags are case-insensitive, up to 40 characters, with up to 50 per image.

Tags are saved in a single JSON file, never in the image files or library folders. By default it is `~/.local/share/imgbae/tags.json` (or under `XDG_DATA_HOME`). Set an absolute path with `tagsFile` in the config file or `IMGBAE_TAGS_FILE`. Tags are keyed by library path, so renaming or moving a file outside imgbae detaches its tags; deleting an image in imgbae removes its tags. Back the file up if the tags matter to you.
