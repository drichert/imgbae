import { Heart, Images as BrandIcon } from 'lucide-react';
import Appearance, { AppearanceProvider } from './Appearance';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ArrowDownWideNarrow, ArrowRight, ArrowUpNarrowWide, ChevronLeft, ChevronRight, Copy, Download, File as FileIcon,
  Check, Folder, FolderPlus, HelpCircle, Image as ImageIcon, Images, Layers, Search, Settings, Tag, Trash2, Workflow, X,
} from './Icons';
import ImageDescription from './ImageDescription';
import ImageNotes from './ImageNotes';
import ImageUpscale, { type PrintPreset } from './ImageUpscale';
import MetadataViewer from './MetadataViewer';
import StatusBar from './StatusBar';
import LibrarySearch from './LibrarySearch';

type LibraryItem = {
  name: string;
  path: string;
  kind: 'directory' | 'image' | 'file';
  size: number;
  modifiedAt: string;
  hasComfyUiMetadata: boolean;
  tags?: string[];
  starred?: boolean;
  width?: number | null;
  height?: number | null;
};
type LibraryRoot = { name: string; path: string };
type SortKey = 'name' | 'modified' | 'size';
type SortOrder = 'asc' | 'desc';
type BrowseResult = {
  path: string;
  page: number;
  pageSize: number;
  totalPages: number;
  total: number;
  hasMore: boolean;
  incomplete?: boolean;
  fileNames?: string[];
  items: LibraryItem[];
};
type ImageDetails = {
  path: string;
  name: string;
  size: number;
  modifiedAt: string;
  width: number | null;
  height: number | null;
  format: string | null;
  orientation: number | null;
  pages: number | null;
  hasComfyUiMetadata: boolean;
  tags?: string[];
  note?: string;
  sets?: { id: string; name: string }[];
};
type TagCount = { name: string; count: number };
type ImageSet = { id: string; name: string; count: number };

// Keep in step with foldersPerSlot in the API, which pages by gallery slot.
const foldersPerStack = 4;
const folderRefreshMs = 5000;
const pageSizes = [48, 96, 192, 384]; // keep in step with pageSizes in the API
const pageSizeKey = 'imgbae.pageSize';
const viewerSkipKey = 'imgbae.viewerSkip';
const afterDeleteKey = 'imgbae.viewerAfterDelete';
const gridSizeKey = 'imgbae.gridSize';
const descriptionEnabledKey = 'imgbae.descriptionEnabled';
const notificationKey = 'imgbae.newFileNotifications';
const statusBarKey = 'imgbae.statusBar';
const statusMetersKey = 'imgbae.statusMeters';
const statusIntervalKey = 'imgbae.statusInterval';
const statusIntervals = [0.5, 1, 2, 5, 10]; // seconds
const defaultStatusInterval = 1;
const sortLabels: Record<SortKey, string> = { name: 'Name', modified: 'Date modified', size: 'File size' };

type InspectorTab = 'info' | 'meta' | 'gpu';
const INSPECTOR_TABS: { id: InspectorTab; label: string }[] = [
  { id: 'info', label: 'Info' }, { id: 'meta', label: 'Meta' }, { id: 'gpu', label: 'GPU' },
];

function storedSort(): { sort: SortKey; order: SortOrder } {
  try {
    const saved = JSON.parse(localStorage.getItem('imgbae.sort') || '{}') as { sort?: string; order?: string };
    return {
      sort: saved.sort && saved.sort in sortLabels ? saved.sort as SortKey : 'name',
      order: saved.order === 'desc' ? 'desc' : 'asc',
    };
  } catch { return { sort: 'name', order: 'asc' }; }
}
function storedPageSize(): number {
  try {
    const saved = Number(localStorage.getItem(pageSizeKey));
    return pageSizes.includes(saved) ? saved : 96;
  } catch { return 96; }
}
type ViewerSkip = 'same' | 'next';
function storedViewerSkip(): ViewerSkip {
  try { return localStorage.getItem(viewerSkipKey) === 'next' ? 'next' : 'same'; }
  catch { return 'same'; }
}
type GridSize = 'small' | 'medium' | 'large';
function storedGridSize(): GridSize {
  try {
    const saved = localStorage.getItem(gridSizeKey);
    return saved === 'medium' || saved === 'large' ? saved : 'small';
  } catch { return 'small'; }
}
type AfterDelete = 'next' | 'empty';
function storedAfterDelete(): AfterDelete {
  try { return localStorage.getItem(afterDeleteKey) === 'empty' ? 'empty' : 'next'; }
  catch { return 'next'; }
}
function storedDescriptionEnabled(): boolean {
  try { return localStorage.getItem(descriptionEnabledKey) !== 'false'; }
  catch { return true; }
}
function storedFlag(key: string): boolean {
  try { return localStorage.getItem(key) !== 'false'; }
  catch { return true; }
}
function storedStatusInterval(): number {
  try {
    const saved = Number(localStorage.getItem(statusIntervalKey));
    return statusIntervals.includes(saved) ? saved : defaultStatusInterval;
  } catch { return defaultStatusInterval; }
}
function storedNotifications(): boolean {
  try { return localStorage.getItem(notificationKey) === 'true'; }
  catch { return false; }
}
function desktopPermission(): NotificationPermission | 'unavailable' {
  return window.isSecureContext && typeof window.Notification === 'function'
    ? window.Notification.permission : 'unavailable';
}
function currentHashPath(): string {
  try { return decodeURIComponent(window.location.hash.replace(/^#\/?/, '')); }
  catch { return ''; }
}
function resourceUrl(route: string, item: LibraryItem): string {
  return '/api/' + route + '?path=' + encodeURIComponent(item.path) +
    '&v=' + encodeURIComponent(item.modifiedAt);
}
function downloadUrl(item: LibraryItem): string {
  return resourceUrl('image', item) + '&download=1';
}
async function fetchPng(item: LibraryItem): Promise<Blob> {
  const response = await fetch(resourceUrl('png', item));
  if (!response.ok) {
    const result = await response.json().catch(() => ({})) as { error?: string };
    throw new Error(result.error || 'Unable to load ' + item.name + ' (' + response.status + ')');
  }
  return response.blob();
}
function friendlySize(value: number): string {
  if (!value) return '0B';
  const units = ['B', 'K', 'M', 'G', 'T'];
  const power = Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1);
  return (value / (1024 ** power)).toFixed(power === 0 ? 0 : 1) + units[power];
}
function friendlyDate(value: string): string {
  return new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}
function friendlyDimensions(image: { width?: number | null; height?: number | null } | null): string | null {
  if (!image?.width || !image.height) return null;
  return image.width + '×' + image.height;
}
function friendlyMegapixels(image: { width?: number | null; height?: number | null } | null): string | null {
  if (!image?.width || !image.height) return null;
  const megapixels = (image.width * image.height) / 1_000_000;
  return megapixels < 0.05 ? '<0.1MP' : megapixels.toFixed(1) + 'MP';
}
function viewUrl(item: LibraryItem): string {
  return resourceUrl(/\.(png|jpe?g|webp|gif|avif)$/i.test(item.name) ? 'image' : 'preview', item);
}
function breadcrumbs(path: string) {
  const parts = path.split('/').filter(Boolean);
  return [{ name: 'Library', path: '' }, ...parts.map((name, i) => ({
    name, path: parts.slice(0, i + 1).join('/'),
  }))];
}

// Index of the tile a grid arrow key moves to from `current`; up/down jump to the nearest tile by position in the adjacent row.
function adjacentTile(tiles: HTMLElement[], current: number, key: string): number {
  if (key === 'ArrowLeft') return current - 1;
  if (key === 'ArrowRight') return current + 1;
  const rects = tiles.map((tile) => tile.getBoundingClientRect());
  const { top: rowTop, left } = rects[current];
  const down = key === 'ArrowDown';
  const candidates = rects.map((_, i) => i).filter((i) => down ? rects[i].top > rowTop + 1 : rects[i].top < rowTop - 1);
  if (!candidates.length) return -1;
  const rowY = down ? Math.min(...candidates.map((i) => rects[i].top)) : Math.max(...candidates.map((i) => rects[i].top));
  const row = candidates.filter((i) => Math.abs(rects[i].top - rowY) <= 1);
  return row.reduce((a, b) => Math.abs(rects[a].left - left) <= Math.abs(rects[b].left - left) ? a : b);
}

export default function App() {
  return <AppearanceProvider><Browser /></AppearanceProvider>;
}

function Browser() {
  const [folder, setFolder] = useState(currentHashPath);
  const [roots, setRoots] = useState<LibraryRoot[]>([]);
  const [page, setPage] = useState(0);
  const [browse, setBrowse] = useState<BrowseResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');
  const [{ sort, order }, setSorting] = useState(storedSort);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('info');
  const [deleteRoots, setDeleteRoots] = useState<string[]>([]);
  const [upscale, setUpscale] = useState<{ scale: number; models: string[]; printPresets: PrintPreset[] }>({ scale: 4, models: [], printPresets: [] });
  const [visionModel, setVisionModel] = useState('');
  const [visionModels, setVisionModels] = useState<string[]>([]);
  const [deleteTarget, setDeleteTarget] = useState<LibraryItem | null>(null);
  const [deleteError, setDeleteError] = useState('');
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [bulkDeleteItems, setBulkDeleteItems] = useState<LibraryItem[] | null>(null);
  const lastCheckedRef = useRef<string | null>(null);
  const [bulkTagging, setBulkTagging] = useState(false);
  const [bulkTagInput, setBulkTagInput] = useState('');
  const [bulkTagRemove, setBulkTagRemove] = useState<Set<string>>(new Set());
  const [bulkTagError, setBulkTagError] = useState('');
  const [bulkTagSaving, setBulkTagSaving] = useState(false);
  const [sets, setSets] = useState<ImageSet[]>([]);
  const [targetSet, setTargetSet] = useState('new');
  const [addingToSet, setAddingToSet] = useState(false);
  const [setMessage, setSetMessage] = useState('');
  const [nextSetName, setNextSetName] = useState('Set 1');
  const [setPaths, setSetPaths] = useState<string[]>([]);
  const [namingSet, setNamingSet] = useState(false);
  const [newSetName, setNewSetName] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [reloadVersion, setReloadVersion] = useState(0);
  const [knownTags, setKnownTags] = useState<TagCount[]>([]);
  const [tagInput, setTagInput] = useState('');
  const [tagError, setTagError] = useState('');
  const [savingTags, setSavingTags] = useState(false);
  const listingKeyRef = useRef('');
  const settingsRef = useRef<HTMLDetailsElement>(null);
  const [details, setDetails] = useState<ImageDetails | null>(null);
  const [notificationsEnabled, setNotificationsEnabled] = useState(storedNotifications);
  const [pageSize, setPageSize] = useState(storedPageSize);
  const [notificationsHelpOpen, setNotificationsHelpOpen] = useState(false);
  const [skipHelpOpen, setSkipHelpOpen] = useState(false);
  const [viewerSkip, setViewerSkip] = useState(storedViewerSkip);
  const [afterDelete, setAfterDelete] = useState(storedAfterDelete);
  const [gridSize, setGridSize] = useState(storedGridSize);
  const [afterDeleteHelpOpen, setAfterDeleteHelpOpen] = useState(false);
  // The viewer stays open, with no image, after its last image was deleted (or by the "empty" setting).
  const [viewerEmpty, setViewerEmpty] = useState<{ prev?: string; next?: string; deleted: string } | null>(null);
  const [descriptionEnabled, setDescriptionEnabled] = useState(storedDescriptionEnabled);
  const [statusBarEnabled, setStatusBarEnabled] = useState(() => storedFlag(statusBarKey));
  const [statusMeters, setStatusMeters] = useState(() => storedFlag(statusMetersKey));
  const [statusInterval, setStatusInterval] = useState(storedStatusInterval);
  // Set when the viewer steps onto another page; the loaded page then selects its first or last image.
  const pendingViewerRef = useRef<'first' | 'last' | null>(null);
  const [permission, setPermission] = useState(desktopPermission);
  const [toast, setToast] = useState<{ message: string; path?: string } | null>(null);
  const [newFileNames, setNewFileNames] = useState<Set<string> | null>(null);
  const fileSnapshot = useRef<{ folder: string; names: Set<string> } | null>(null);

  useEffect(() => {
    if (!newFileNames) return;
    const timer = window.setTimeout(() => setNewFileNames(null), 4000);
    return () => window.clearTimeout(timer);
  }, [newFileNames]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 8000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/roots', { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('Could not load library roots');
        return await response.json() as { roots: LibraryRoot[] };
      })
      .then(({ roots }) => { if (!controller.signal.aborted) setRoots(roots); })
      .catch(() => { /* Folder browsing has its own error display. */ });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/capabilities', { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('Capabilities unavailable');
        return await response.json() as { deleteRoots: string[]; vision?: { model: string; models?: string[] }; upscale?: { scale: number; models: string[]; printPresets?: PrintPreset[] } };
      })
      .then(({ deleteRoots, upscale, vision }) => {
        if (vision && typeof vision.model === 'string') setVisionModel(vision.model);
        if (vision && Array.isArray(vision.models)) setVisionModels(vision.models);
        if (controller.signal.aborted) return;
        if (Array.isArray(deleteRoots)) setDeleteRoots(deleteRoots);
        if (upscale && Array.isArray(upscale.models)) setUpscale({ ...upscale, printPresets: Array.isArray(upscale.printPresets) ? upscale.printPresets : [] });
      })
      .catch(() => { /* Default to read-only if capabilities are unavailable. */ });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/tags', { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('Tags unavailable');
        return await response.json() as { tags: TagCount[] };
      })
      .then(({ tags }) => { if (!controller.signal.aborted) setKnownTags(tags); })
      .catch(() => { /* Tag suggestions are optional. */ });
    return () => controller.abort();
  }, [reloadVersion, selected]);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/sets', { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('Sets unavailable');
        return await response.json() as { sets: ImageSet[]; nextName: string };
      })
      .then((result) => { if (!controller.signal.aborted) { setSets(result.sets); setNextSetName(result.nextName); } })
      .catch(() => { /* The list falls back to creating a new set. */ });
    return () => controller.abort();
  }, [reloadVersion]);

  useEffect(() => {
    const onHashChange = () => { setFolder(currentHashPath()); setSearch(''); setPage(0); setFilter(''); setSelected(null); };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    // A reload of the same listing (after a deletion) keeps the grid mounted so the scroll position survives.
    const listingKey = JSON.stringify([folder, page, search, sort, order, pageSize]);
    const sameListing = listingKey === listingKeyRef.current;
    listingKeyRef.current = listingKey;
    // Stepping the viewer onto another page keeps the old page (and the open image) until the new one arrives.
    if (!sameListing && !pendingViewerRef.current) {
      setLoading(true);
      setBrowse(null);
    }
    setError('');
    const query = search ? new URLSearchParams(search) : new URLSearchParams({ path: folder, sort, order });
    query.set('page', String(page));
    query.set('pageSize', String(pageSize));
    if (!search) query.set('includeFileNames', '1');
    const url = (search ? '/api/search?' : '/api/browse?') + query;
    if (search || fileSnapshot.current?.folder !== folder) {
      fileSnapshot.current = null;
      setNewFileNames(null);
    }
    let refreshTimer: number | undefined;
    let hasListing = false;

    async function loadListing() {
      try {
        const response = await fetch(url, { signal: controller.signal, cache: 'no-store' });
        if (!response.ok) {
          const action = search ? 'Could not search the library' : 'Could not open this folder';
          throw new Error(action + ' (' + response.status + ')');
        }
        const result = await response.json() as BrowseResult;
        if (controller.signal.aborted) return;
        if (result.fileNames) {
          const snapshot = fileSnapshot.current;
          const added = snapshot ? result.fileNames.filter((name) => !snapshot.names.has(name)) : [];
          fileSnapshot.current = { folder, names: new Set(result.fileNames) };
          if (added.length) setNewFileNames(new Set(added));
          if (notificationsEnabled && added.length) {
            const message = added.length === 1 ? 'New file: ' + added[0] : added.length + ' new files';
            if (!document.hidden && document.hasFocus()) {
              setToast({ message, path: added.length === 1 ? [folder, added[0]].filter(Boolean).join('/') : undefined });
            } else if (desktopPermission() === 'granted') {
              try {
                new window.Notification('imgbae', { body: message, tag: 'imgbae-new-files' });
              } catch { setPermission('unavailable'); }
            }
          }
        }
        const lastPage = Math.max(0, result.totalPages - 1);
        if (page > lastPage) {
          setSelected(null);
          setPage(lastPage);
          return;
        }
        hasListing = true;
        setBrowse(result);
        setError('');
        const pending = pendingViewerRef.current;
        pendingViewerRef.current = null;
        const pageImages = result.items.filter((item) => item.kind === 'image');
        if (pending) {
          const pick = pending === 'first' ? pageImages[0] : pageImages[pageImages.length - 1];
          setSelected(pick ? pick.path : null);
        } else if (!search) {
          setSelected((path) => path && result.items.some((item) => item.path === path && item.kind === 'image') ? path : null);
        }
      } catch (cause: unknown) {
        if (!controller.signal.aborted) pendingViewerRef.current = null;
        if (!controller.signal.aborted && !hasListing) {
          setError(cause instanceof Error ? cause.message : 'Unable to connect to imgbae API');
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
          if (!search) scheduleRefresh();
        }
      }
    }

    function scheduleRefresh() {
      refreshTimer = window.setTimeout(() => {
        refreshTimer = undefined;
        if (document.hidden && !(notificationsEnabled && desktopPermission() === 'granted')) scheduleRefresh();
        else void loadListing();
      }, folderRefreshMs);
    }

    function refreshOnReturn() {
      if (document.hidden || refreshTimer === undefined) return;
      window.clearTimeout(refreshTimer);
      refreshTimer = undefined;
      void loadListing();
    }

    if (!search) document.addEventListener('visibilitychange', refreshOnReturn);
    void loadListing();
    return () => {
      document.removeEventListener('visibilitychange', refreshOnReturn);
      window.clearTimeout(refreshTimer);
      controller.abort();
    };
  }, [folder, page, search, sort, order, pageSize, notificationsEnabled, reloadVersion]);

  useEffect(() => {
    if (!selected) { setDetails(null); return; }
    const controller = new AbortController();
    setDetails(null);
    fetch('/api/details?path=' + encodeURIComponent(selected), { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('Details unavailable');
        return await response.json() as ImageDetails;
      })
      .then(setDetails)
      .catch(() => { /* Image stays viewable even if metadata cannot be loaded. */ });
    return () => controller.abort();
  }, [selected]);

  const visible = useMemo(() => {
    return (browse?.items || []).filter((item) => item.name.toLowerCase().includes(filter.toLowerCase()));
  }, [browse, filter]);
  const folderStacks = useMemo(() => {
    const folders = visible.filter((item) => item.kind === 'directory');
    return Array.from({ length: Math.ceil(folders.length / foldersPerStack) },
      (_, i) => folders.slice(i * foldersPerStack, (i + 1) * foldersPerStack));
  }, [visible]);
  const images = useMemo(() => (browse?.items || []).filter((item) => item.kind === 'image'), [browse]);
  const totalPages = browse?.totalPages ?? 1;
  const selectedIndex = images.findIndex((item) => item.path === selected);
  const selectedItem = selectedIndex >= 0 ? images[selectedIndex] : null;
  // Set mode: the listing is a set, so the image's place in it is its place in the (paged) results.
  const openSetId = new URLSearchParams(search).get('set');
  const openSetName = sets.find((entry) => entry.id === openSetId)?.name;
  const openSetInfo = selectedItem && browse && openSetName
    ? { name: openSetName, position: browse.page * browse.pageSize + selectedIndex + 1, total: browse.total }
    : null;
  const measuredImage = details?.path === selected ? details : selectedItem;
  const selectedDimensions = friendlyDimensions(measuredImage);
  const selectedMegapixels = friendlyMegapixels(measuredImage);

  function changeSearch(criteria: string) {
    setSelected(null);
    setPage(0);
    setFilter('');
    setSearch(criteria);
  }

  function changePageSize(size: number) {
    setPageSize(size);
    setPage(0);
    try { localStorage.setItem(pageSizeKey, String(size)); }
    catch { /* The setting still applies for this visit. */ }
  }

  function changeGridSize(size: GridSize) {
    setGridSize(size);
    try { localStorage.setItem(gridSizeKey, size); }
    catch { /* The setting still applies for this visit. */ }
  }

  function changeViewerSkip(skip: ViewerSkip) {
    setViewerSkip(skip);
    try { localStorage.setItem(viewerSkipKey, skip); }
    catch { /* The setting still applies for this visit. */ }
  }

  function changeAfterDelete(choice: AfterDelete) {
    setAfterDelete(choice);
    try { localStorage.setItem(afterDeleteKey, choice); }
    catch { /* The setting still applies for this visit. */ }
  }

  function changeStatusSetting<T>(key: string, value: T, set: (value: T) => void) {
    set(value);
    try { localStorage.setItem(key, String(value)); } catch { /* storage unavailable; the choice just won't persist */ }
  }
  function toggleDescriptionEnabled(enabled: boolean) {
    setDescriptionEnabled(enabled);
    try { localStorage.setItem(descriptionEnabledKey, String(enabled)); }
    catch { /* The setting still applies for this visit. */ }
  }

  function toggleNotifications(enabled: boolean) {
    if (!enabled) setToast(null);
    setNotificationsEnabled(enabled);
    try { localStorage.setItem(notificationKey, String(enabled)); }
    catch { /* The setting still applies for this visit. */ }
    if (enabled) {
      const current = desktopPermission();
      setPermission(current);
      if (current === 'default') {
        void window.Notification.requestPermission().then(setPermission, () => setPermission('unavailable'));
      }
    }
  }

  function navigate(path: string) {
    setSearch('');
    setSelected(null);
    setPage(0);
    setFilter('');
    if (path === folder) return;
    window.location.hash = '/' + encodeURIComponent(path);
  }
  function changePage(next: number) {
    setSelected(null);
    setFilter('');
    setPage(next);
    window.scrollTo(0, 0);
  }
  function changeSort(next: { sort: SortKey; order: SortOrder }) {
    setSelected(null);
    setPage(0);
    setSorting(next);
    try { localStorage.setItem('imgbae.sort', JSON.stringify(next)); } catch { /* Sorting still applies for this visit. */ }
  }
  function openDelete(item: LibraryItem) {
    setDeleteTarget(item);
    setDeleteError('');
  }

  function closeDelete() {
    if (deleting) return;
    setDeleteTarget(null);
    setBulkDeleteItems(null);
    setDeleteError('');
  }

  async function confirmDelete(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const target = deleteTarget;
    if (!target || deleting) return;
    setDeleting(true);
    setDeleteError('');
    try {
      const response = await fetch('/api/image', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: target.path, confirmName: target.name, size: target.size, modifiedAt: target.modifiedAt,
        }),
        cache: 'no-store',
      });
      const result = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(result.error || 'Unable to delete image (' + response.status + ')');
      setDeleteTarget(null);
      if (selected) {
        const index = images.findIndex((item) => item.path === target.path);
        const neighbour = afterDelete === 'next' ? images[index + 1] ?? images[index - 1] : undefined;
        setViewerEmpty(neighbour ? null : { prev: images[index - 1]?.path, next: images[index + 1]?.path, deleted: target.path });
        setSelected(neighbour ? neighbour.path : null);
      }
      setToast({ message: target.name + ' deleted permanently' });
      setReloadVersion((version) => version + 1);
    } catch (cause) {
      setDeleteError(cause instanceof Error ? cause.message : 'Deletion failed');
    } finally {
      setDeleting(false);
    }
  }

  function clearChecked() {
    setSetMessage('');
    setChecked(new Set());
    lastCheckedRef.current = null;
  }

  // Plain toggle, or shift to extend from the last toggled tile across the tiles in between.
  function toggleChecked(path: string, range: boolean) {
    const next = new Set(checked);
    const anchor = lastCheckedRef.current;
    if (range && anchor && anchor !== path) {
      const paths = images.map((item) => item.path);
      const [from, to] = [paths.indexOf(anchor), paths.indexOf(path)];
      if (from >= 0 && to >= 0) {
        for (const between of paths.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(between);
      }
    } else if (next.has(path)) next.delete(path);
    else next.add(path);
    lastCheckedRef.current = path;
    setChecked(next);
  }

  const checkedItems = images.filter((item) => checked.has(item.path));
  const deletableChecked = checkedItems.filter(canDelete);

  function openBulkDelete() {
    if (!deletableChecked.length) return;
    setBulkDeleteItems(deletableChecked);
    setDeleteError('');
  }

  async function confirmBulkDelete(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const targets = bulkDeleteItems;
    if (!targets || deleting) return;
    setDeleting(true);
    setDeleteError('');
    const failed: { item: LibraryItem; reason: string }[] = [];
    for (const item of targets) {
      try {
        const response = await fetch('/api/image', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: item.path, confirmName: item.name, size: item.size, modifiedAt: item.modifiedAt }),
          cache: 'no-store',
        });
        const result = await response.json().catch(() => ({})) as { error?: string };
        if (!response.ok) throw new Error(result.error || 'Unable to delete image (' + response.status + ')');
      } catch (cause) {
        failed.push({ item, reason: cause instanceof Error ? cause.message : 'Deletion failed' });
      }
    }
    const deletedCount = targets.length - failed.length;
    if (deletedCount) setReloadVersion((version) => version + 1);
    if (failed.length) {
      // Keep only the failures selected and listed so the user can retry or inspect them.
      setChecked(new Set(failed.map(({ item }) => item.path)));
      setBulkDeleteItems(failed.map(({ item }) => item));
      setDeleteError(deletedCount + ' deleted, ' + failed.length + ' failed: ' +
        failed.map(({ item, reason }) => item.name + ' (' + reason + ')').join('; '));
    } else {
      clearChecked();
      setBulkDeleteItems(null);
      setToast({ message: deletedCount + (deletedCount === 1 ? ' image' : ' images') + ' deleted permanently' });
    }
    setDeleting(false);
  }

  // Creating a set asks for its name first; adding to an existing set goes straight ahead.
  // The images come from the grid selection, or from the open image in the viewer.
  function startAddToSet(paths: string[]) {
    setSetPaths(paths);
    if (targetSet !== 'new') { void addToSet(paths); return; }
    setNewSetName(nextSetName);
    setNamingSet(true);
  }

  async function addToSet(paths: string[], name?: string) {
    if (addingToSet || !paths.length) return;
    setAddingToSet(true);
    setSetMessage('');
    try {
      const response = await fetch(targetSet === 'new' ? '/api/sets' : '/api/sets/' + encodeURIComponent(targetSet) + '/images', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paths, ...(name ? { name } : {}) }),
      });
      const result = await response.json().catch(() => ({})) as Partial<ImageSet & { added: number; error: string }>;
      if (!response.ok || !result.id || !result.name) throw new Error(result.error ?? 'Unable to update the set.');
      setNamingSet(false);
      const added = result.added ?? 0;
      const skipped = paths.length - added;
      const message = (added ? 'Added ' + added + ' to ' + result.name : 'Already in ' + result.name) +
        (added && skipped ? ' (' + skipped + ' already in set)' : '');
      // The grid selection bar is covered while the viewer is open, so report there with a toast instead.
      if (selected) setToast({ message }); else setSetMessage(message);
      const joined = { id: result.id, name: result.name };
      setDetails((current) => current && paths.includes(current.path) && !current.sets?.some((entry) => entry.id === joined.id)
        ? { ...current, sets: [...(current.sets ?? []), joined] } : current);
      setTargetSet(result.id);
      setSets((current) => current.some((entry) => entry.id === result.id)
        ? current.map((entry) => entry.id === result.id ? { ...entry, count: result.count ?? entry.count } : entry)
        : [...current, { id: result.id!, name: result.name!, count: result.count ?? 0 }]);
      setReloadVersion((version) => version + 1);
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : 'Unable to update the set.';
      if (selected) setToast({ message }); else setSetMessage(message);
      setNamingSet(false);
      // The chosen set may have gone away, so refresh the list.
      setReloadVersion((version) => version + 1);
    } finally {
      setAddingToSet(false);
    }
  }

  function closeBulkTags() {
    if (bulkTagSaving) return;
    setBulkTagging(false);
    setBulkTagInput('');
    setBulkTagRemove(new Set());
    setBulkTagError('');
  }

  // Tags currently on the selection, with how many selected images carry each.
  const checkedTagCounts = (() => {
    const counts = new Map<string, number>();
    for (const item of checkedItems) for (const tag of item.tags ?? []) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    return [...counts].sort(([a], [b]) => a.localeCompare(b));
  })();

  async function applyBulkTags(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (bulkTagSaving) return;
    const added = bulkTagInput.split(',').map((tag) => tag.trim().toLowerCase()).filter(Boolean);
    if (!added.length && !bulkTagRemove.size) return;
    setBulkTagSaving(true);
    setBulkTagError('');
    const failed: { item: LibraryItem; reason: string }[] = [];
    const saved = new Map<string, string[]>();
    for (const item of checkedItems) {
      const tags = [...new Set([...(item.tags ?? []).filter((tag) => !bulkTagRemove.has(tag)), ...added])];
      if (tags.length === (item.tags ?? []).length && tags.every((tag) => item.tags?.includes(tag))) continue;
      try {
        const response = await fetch('/api/tags', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: item.path, tags }),
          cache: 'no-store',
        });
        const result = await response.json().catch(() => ({})) as { error?: string; tags?: string[] };
        if (!response.ok || !result.tags) throw new Error(result.error || 'Unable to save tags (' + response.status + ')');
        saved.set(item.path, result.tags);
      } catch (cause) {
        failed.push({ item, reason: cause instanceof Error ? cause.message : 'Unable to save tags' });
      }
    }
    if (saved.size) {
      setBrowse((current) => current && {
        ...current, items: current.items.map((entry) => saved.has(entry.path) ? { ...entry, tags: saved.get(entry.path) } : entry),
      });
    }
    setBulkTagSaving(false);
    if (failed.length) {
      setBulkTagInput('');
      setBulkTagRemove(new Set());
      setBulkTagError(saved.size + ' updated, ' + failed.length + ' failed: ' +
        failed.map(({ item, reason }) => item.name + ' (' + reason + ')').join('; '));
    } else {
      setBulkTagging(false);
      setBulkTagInput('');
      setBulkTagRemove(new Set());
      setToast({ message: 'Tags updated on ' + saved.size + (saved.size === 1 ? ' image' : ' images') });
    }
  }

  async function saveTags(item: LibraryItem, tags: string[]) {
    if (savingTags) return;
    setSavingTags(true);
    setTagError('');
    try {
      const response = await fetch('/api/tags', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: item.path, tags }),
        cache: 'no-store',
      });
      const result = await response.json().catch(() => ({})) as { error?: string; tags?: string[] };
      if (!response.ok || !result.tags) throw new Error(result.error || 'Unable to save tags (' + response.status + ')');
      const saved = result.tags;
      setBrowse((current) => current && {
        ...current, items: current.items.map((entry) => entry.path === item.path ? { ...entry, tags: saved } : entry),
      });
      setTagInput('');
    } catch (cause) {
      setTagError(cause instanceof Error ? cause.message : 'Unable to save tags');
    } finally {
      setSavingTags(false);
    }
  }

  function addTags(item: LibraryItem) {
    const added = tagInput.split(',').map((tag) => tag.trim()).filter(Boolean);
    if (added.length) void saveTags(item, [...(item.tags ?? []), ...added]);
  }

  async function setStarred(items: LibraryItem[], starred: boolean) {
    const saved = new Set<string>();
    const failures: string[] = [];
    await Promise.all(items.map(async (item) => {
      try {
        const response = await fetch('/api/stars', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: item.path, starred }),
          cache: 'no-store',
        });
        const result = await response.json().catch(() => ({})) as { error?: string; starred?: boolean };
        if (!response.ok || result.starred === undefined) throw new Error(result.error || 'Unable to save favorite (' + response.status + ')');
        saved.add(item.path);
      } catch (cause) {
        failures.push(cause instanceof Error ? cause.message : 'Unable to save favorite');
      }
    }));
    if (saved.size) {
      setBrowse((current) => current && {
        ...current, items: current.items.map((entry) => saved.has(entry.path) ? { ...entry, starred } : entry),
      });
    }
    if (failures.length) setToast({ message: failures[0] + (failures.length > 1 ? ' (' + failures.length + ' failed)' : '') });
  }

  const toggleStar = (item: LibraryItem) => setStarred([item], !item.starred);

  async function copyImage(item: LibraryItem) {
    if (!window.isSecureContext) {
      setToast({ message: 'Copying images needs HTTPS or localhost. See "HTTPS" in docs/NETWORK_ACCESS.md.' });
      return;
    }
    if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
      setToast({ message: 'This browser does not support copying images.' });
      return;
    }
    setToast({ message: 'Copying ' + item.name + '…' });
    // Hand over the pending download: waiting for it first can outlast the click's clipboard permission.
    const png = fetchPng(item);
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
      setToast({ message: item.name + ' copied to clipboard' });
    } catch (cause) {
      // Browsers report a failed download as a generic clipboard error, so prefer the download's own message.
      const error = await png.then(() => cause, (failure: unknown) => failure);
      setToast({ message: error instanceof Error ? error.message : 'Unable to copy image' });
    }
  }

  // With a mixed selection every image is favorited; with all favorited already, every image is unfavorited.
  const toggleCheckedStars = () => setStarred(checkedItems, checkedItems.some((item) => !item.starred));

  function searchTag(tag: string) {
    changeSearch(new URLSearchParams({ tag }).toString());
  }

  function canDelete(item: LibraryItem): boolean {
    return deleteRoots.includes('') || deleteRoots.includes(item.path.split('/')[0]);
  }

  function moveViewer(direction: number) {
    if (!images.length || selectedIndex < 0) return;
    const target = selectedIndex + direction;
    if (viewerSkip === 'next' && totalPages > 1 && (target < 0 || target >= images.length)) {
      pendingViewerRef.current = direction > 0 ? 'first' : 'last';
      setPage((page + direction + totalPages) % totalPages);
      return;
    }
    setSelected(images[(target + images.length) % images.length].path);
  }

  useEffect(() => {
    if (!deleteTarget && !bulkDeleteItems) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !deleting) closeDelete();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [deleteTarget, bulkDeleteItems, deleting]);

  useEffect(() => {
    if (!namingSet) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !addingToSet) setNamingSet(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [namingSet, addingToSet]);

  useEffect(() => {
    if (!bulkTagging) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeBulkTags();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [bulkTagging, bulkTagSaving]);

  useEffect(() => { if (selected) setViewerEmpty(null); }, [selected]);

  useEffect(() => {
    if (!viewerEmpty || selected) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setViewerEmpty(null); return; }
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      if (deleteTarget || bulkDeleteItems || namingSet || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]')) return;
      event.preventDefault();
      const remaining = images.filter((item) => item.path !== viewerEmpty.deleted);
      const target = event.key === 'ArrowLeft'
        ? viewerEmpty.prev ?? remaining[remaining.length - 1]?.path
        : viewerEmpty.next ?? remaining[0]?.path;
      if (target) setSelected(target);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [viewerEmpty, selected, images, deleteTarget, bulkDeleteItems, namingSet]);

  // Clicking outside the settings menu or pressing Escape closes it. Escape is handled in the capture phase so it
  // doesn't also close the viewer or clear a selection.
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const el = settingsRef.current;
      if (el?.open && event.target instanceof Node && !el.contains(event.target)) el.open = false;
    };
    const onKeyDown = (event: KeyboardEvent) => {
      const el = settingsRef.current;
      if (event.key === 'Escape' && el?.open) { el.open = false; event.stopPropagation(); }
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, []);

  useEffect(() => {
    if (!selected) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (deleteTarget || bulkDeleteItems || namingSet) return;
      if (event.key === 'Escape') setSelected(null);
      if (event.target instanceof Element && event.target.closest('.metadata-viewer, .tag-editor, .note-editor')) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === 'Delete') {
        if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]')) return;
        const item = images.find((entry) => entry.path === selected);
        if (item && canDelete(item)) { event.preventDefault(); openDelete(item); }
        return;
      }
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]')) return;
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        moveViewer(event.key === 'ArrowLeft' ? -1 : 1);
      } else if (event.key === 'f' || event.key === 'F') {
        const item = images.find((entry) => entry.path === selected);
        if (item) { event.preventDefault(); void toggleStar(item); }
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [selected, selectedIndex, images, deleteTarget, bulkDeleteItems, namingSet, deleteRoots, viewerSkip, page, totalPages]);

  // Arrow keys move focus between image tiles, up/down by visual row. Enter opens the focused tile, P/R select the page or the row, and F hearts the hovered or focused one.
  useEffect(() => {
    if (selected || deleteTarget || bulkDeleteItems || bulkTagging || namingSet) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable], dialog, [role="dialog"]')) return;
      const tiles = Array.from(document.querySelectorAll<HTMLButtonElement>('.gallery .tile[data-path]'));
      if (!tiles.length) return;
      const current = tiles.findIndex((tile) => tile === document.activeElement);
      const lower = event.key.toLowerCase();
      if (lower === 'p') {
        event.preventDefault();
        setChecked(new Set(tiles.map((tile) => tile.dataset.path!)));
        return;
      }
      if (lower === 'r') {
        // Rows are found by tile position, so they follow the gallery's current width.
        const anchor = document.querySelector<HTMLButtonElement>('.gallery .tile-cell:hover .tile[data-path]') ?? tiles[current];
        if (!anchor) return;
        event.preventDefault();
        // Compare the grid cells: the hovered tile itself lifts a few pixels, which would split it from its row.
        const top = (tile: HTMLElement) => (tile.closest('.tile-cell') ?? tile).getBoundingClientRect().top;
        const rowTop = top(anchor);
        const row = tiles.filter((tile) => Math.abs(top(tile) - rowTop) < 2).map((tile) => tile.dataset.path!);
        setChecked(new Set([...checked, ...row]));
        lastCheckedRef.current = anchor.dataset.path ?? null;
        return;
      }
      if ((event.key === 'f' || event.key === 'F') && !checked.size) {
        // With tiles checked, F applies to the selection instead.
        // The tile under the mouse wins over the focused one.
        const hovered = document.querySelector<HTMLButtonElement>('.gallery .tile-cell:hover .tile[data-path]');
        const path = (hovered ?? tiles[current])?.dataset.path;
        const item = images.find((entry) => entry.path === path);
        if (item) { event.preventDefault(); void toggleStar(item); }
        return;
      }
      const key = event.key;
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(key)) return;
      event.preventDefault();
      if (current < 0) { tiles[0].focus(); return; }
      const target = adjacentTile(tiles, current, key);
      if (target < 0 || target >= tiles.length) return;
      tiles[target].focus();
      tiles[target].scrollIntoView({ block: 'nearest' });
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [selected, deleteTarget, bulkDeleteItems, bulkTagging, namingSet, checked, images]);

  // Escape clears a grid selection, F hearts it and Delete opens the bulk delete confirmation. Changing page or folder also clears it.
  useEffect(() => {
    if (!checked.size || selected || deleteTarget || bulkDeleteItems || bulkTagging || namingSet) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') clearChecked();
      else if ((event.key === 'f' || event.key === 'F') && !event.ctrlKey && !event.metaKey && !event.altKey &&
        !(event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]'))) {
        event.preventDefault();
        toggleCheckedStars();
      } else if (event.key === 'Delete' && !event.ctrlKey && !event.metaKey && !event.altKey &&
        !(event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]'))) {
        event.preventDefault();
        openBulkDelete();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [checked, selected, deleteTarget, bulkDeleteItems, bulkTagging, namingSet, images, deleteRoots]);

  useEffect(() => { clearChecked(); }, [folder, page, search, sort, order, pageSize]);

  // Keep grid focus on the image the viewer is showing, so closing it resumes navigation from there.
  useEffect(() => {
    if (!selected) return;
    const tile = Array.from(document.querySelectorAll<HTMLButtonElement>('.gallery .tile[data-path]'))
      .find((el) => el.dataset.path === selected);
    tile?.focus({ preventScroll: true });
  }, [selected]);

  const imageCount = browse?.items.filter((item) => item.kind === 'image').length || 0;
  const activeRoot = folder.split('/', 1)[0];
  const folderTrail = breadcrumbs(folder);

  return (
    <div className={'shell' + (statusBarEnabled ? ' with-status' : '')}>
      <aside className="sidebar">
        <div className="identity"><span className="mark"><BrandIcon size={23} strokeWidth={1.8} /></span>
          <span className="brand">imgbae<span className="brand-dot">.</span></span>
        </div>
        <div className="side-label">WORKSPACE</div>
        <nav className="library-nav" aria-label="Library folders">
          <button className={'side-entry' + (!folder && !search ? ' active' : '')}
            aria-current={!folder && !search ? 'page' : undefined} onClick={() => navigate('')}>
            <Images size={17} strokeWidth={1.7} aria-hidden="true" /> <span>Image library</span>
          </button>
          {roots.map((root) => {
            const active = !search && activeRoot === root.path;
            return (
              <button key={root.path} className={'side-entry root-entry' + (active ? ' active' : '')}
                aria-current={active ? 'location' : undefined} title={root.name} onClick={() => navigate(root.path)}>
                <Folder size={17} strokeWidth={1.7} aria-hidden="true" /> <span>{root.name}</span>
              </button>
            );
          })}
          <button className={'side-entry root-entry' + (search === 'starred=1' ? ' active' : '')}
            aria-current={search === 'starred=1' ? 'page' : undefined} onClick={() => changeSearch('starred=1')}>
            <Heart size={17} strokeWidth={1.7} aria-hidden="true" /> <span>Favorites</span>
          </button>
          {sets.length > 0 && <div className="side-label side-sets-label">SETS</div>}
          {sets.map((entry) => {
            const active = search === new URLSearchParams({ set: entry.id }).toString();
            return (
              <button key={entry.id} className={'side-entry root-entry' + (active ? ' active' : '')}
                aria-current={active ? 'page' : undefined} title={entry.name} onClick={() => changeSearch(new URLSearchParams({ set: entry.id }).toString())}>
                <Layers size={17} strokeWidth={1.7} aria-hidden="true" /> <span>{entry.name}</span>
                <small className="side-count">{entry.count}</small>
              </button>
            );
          })}
        </nav>
      </aside>

      <main className="workspace">
        <header className="topbar">
          <nav className="pathbar" aria-label="Folder path">
            <ol>
              {folderTrail.map((crumb, index) => (
                <li className="path-part" key={crumb.path}>
                  {index > 0 && <ChevronRight size={15} className="path-chevron" aria-hidden="true" />}
                  {index === folderTrail.length - 1 && !search
                    ? <span className="path-current" aria-current="page">{crumb.name}</span>
                    : <button onClick={() => navigate(crumb.path)}>{crumb.name}</button>}
                </li>
              ))}
            </ol>
          </nav>
          <div className="topbar-actions">
            <details className="settings" ref={settingsRef}>
              <summary aria-label="Settings" title="Settings"><Settings size={19} aria-hidden="true" /></summary>
              <div className="settings-panel">
                <Appearance />
                <label>
                  Images per page
                  <select value={pageSize} onChange={(event) => changePageSize(Number(event.target.value))}>
                    {pageSizes.map((size) => <option key={size} value={size}>{size}</option>)}
                  </select>
                </label>
                <label>
                  Grid size
                  <select value={gridSize} onChange={(event) => changeGridSize(event.target.value as GridSize)}>
                    <option value="small">Small</option>
                    <option value="medium">Medium</option>
                    <option value="large">Large</option>
                  </select>
                </label>
                <div className="setting-row">
                <label>
                  Viewer skip
                  <select value={viewerSkip} onChange={(event) => changeViewerSkip(event.target.value as ViewerSkip)}>
                    <option value="same">Same page (wrap)</option>
                    <option value="next">Next page</option>
                  </select>
                </label>
                <button type="button" className="help-button" aria-label="About Viewer skip" aria-expanded={skipHelpOpen}
                  onClick={() => setSkipHelpOpen((open) => !open)}><HelpCircle size={16} aria-hidden="true" /></button>
                </div>
                {skipHelpOpen && <p>Where the image viewer goes after the last image (or before the first) on a page.</p>}
                <div className="setting-row">
                <label>
                  After deleting in viewer
                  <select value={afterDelete} onChange={(event) => changeAfterDelete(event.target.value as AfterDelete)}>
                    <option value="next">Show next image</option>
                    <option value="empty">Stay open, empty</option>
                  </select>
                </label>
                <button type="button" className="help-button" aria-label="About After deleting in viewer" aria-expanded={afterDeleteHelpOpen}
                  onClick={() => setAfterDeleteHelpOpen((open) => !open)}><HelpCircle size={16} aria-hidden="true" /></button>
                </div>
                {afterDeleteHelpOpen && <p>What the image viewer shows after you delete the image it is displaying. It stays open either way; with “empty” it shows no image until you close it.</p>}
                <hr />
                <label>
                  <input type="checkbox" checked={descriptionEnabled}
                    onChange={(event) => toggleDescriptionEnabled(event.target.checked)} />
                  Text generator
                </label>
                <hr />
                <label>
                  <input type="checkbox" checked={statusBarEnabled}
                    onChange={(event) => changeStatusSetting(statusBarKey, event.target.checked, setStatusBarEnabled)} />
                  ComfyUI status bar
                </label>
                {statusBarEnabled && (
                  <>
                    <label className="setting-sub">
                      <input type="checkbox" checked={statusMeters}
                        onChange={(event) => changeStatusSetting(statusMetersKey, event.target.checked, setStatusMeters)} />
                      Load meters
                    </label>
                    <label className="setting-sub">
                      Update every
                      <select value={statusInterval}
                        onChange={(event) => changeStatusSetting(statusIntervalKey, Number(event.target.value), setStatusInterval)}>
                        {statusIntervals.map((seconds) => <option key={seconds} value={seconds}>{seconds} s</option>)}
                      </select>
                    </label>
                  </>
                )}
                <hr />
                <div className="setting-row">
                <label>
                  <input type="checkbox" checked={notificationsEnabled}
                    onChange={(event) => toggleNotifications(event.target.checked)} />
                  New file notifications
                </label>
                <button type="button" className="help-button" aria-label="About New file notifications"
                  aria-expanded={notificationsHelpOpen}
                  onClick={() => setNotificationsHelpOpen((open) => !open)}><HelpCircle size={16} aria-hidden="true" /></button>
                </div>
                {notificationsHelpOpen && <p>Show an in-app toast for new files in the open folder, or a browser notification while imgbae is inactive.</p>}
                {notificationsEnabled && permission === 'denied' &&
                  <p>To receive desktop alerts, allow notifications in your browser’s site settings.</p>}
                {notificationsHelpOpen && notificationsEnabled && permission === 'unavailable' &&
                  <p>Desktop alerts require a supported browser on HTTPS or localhost.</p>}
              </div>
            </details>
          </div>
        </header>

        <div className="content">
          <div className="heading">
            <div>
              <div className="eyebrow">YOUR COLLECTION</div>
              <h1>{search ? 'Search results' : folder ? folder.split('/').pop() : 'Image library'}</h1>
              <p className="subtitle">{search ? 'Matching images across the library.' : 'Browse your images, explore folders, and view details.'}</p>
            </div>
          </div>

          <LibrarySearch active={Boolean(search)} onSearch={changeSearch} onClear={() => changeSearch('')} />
          {browse?.incomplete && <p className="search-incomplete" role="status">Some files could not be fully searched.</p>}

          <div className="toolbar">
            <div className="filter-wrap"><Search size={17} /><input
              aria-label="Filter files on this page" placeholder="Filter this page..."
              value={filter} onChange={(event) => setFilter(event.target.value)}
            />{filter && <button aria-label="Clear filter" onClick={() => setFilter('')}><X size={15} /></button>}</div>
            {!search && (
              <div className="sort-wrap">
                <select aria-label="Sort by" value={sort}
                  onChange={(event) => changeSort({ sort: event.target.value as SortKey, order })}>
                  {(Object.keys(sortLabels) as SortKey[]).map((key) => <option key={key} value={key}>{sortLabels[key]}</option>)}
                </select>
                <button aria-label={order === 'asc' ? 'Sorted ascending; switch to descending' : 'Sorted descending; switch to ascending'}
                  title={order === 'asc' ? 'Ascending' : 'Descending'}
                  onClick={() => changeSort({ sort, order: order === 'asc' ? 'desc' : 'asc' })}>
                  {order === 'asc' ? <ArrowUpNarrowWide size={16} /> : <ArrowDownWideNarrow size={16} />}
                </button>
              </div>
            )}
            <span className="counter">{browse ? browse.total.toLocaleString() + (search ? ' matches' : ' entries') + ' · ' + imageCount + ' images on page' : search ? 'Searching library' : 'Loading library'}</span>
          </div>

          {checked.size > 0 && (
            <div className="selection-bar" role="region" aria-label="Selected images">
              <span>{checked.size} selected{deletableChecked.length < checked.size && ' (' + deletableChecked.length + ' deletable)'}</span>
              <button type="button" onClick={() => setChecked(new Set(images.map((item) => item.path)))}>Select page</button>
              <button type="button" onClick={clearChecked}>Clear</button>
              <button type="button" onClick={() => setBulkTagging(true)}><Tag size={14} /> Tag…</button>
              <button type="button" title="Add the selection to favorites, or remove it (F)" onClick={toggleCheckedStars}>
                <Heart size={14} /> {checkedItems.every((item) => item.starred) ? 'Unfavorite' : 'Favorite'}
              </button>
              <span className="set-picker">
                <button type="button" onClick={() => startAddToSet(checkedItems.map((item) => item.path))} disabled={addingToSet}><FolderPlus size={14} /> Add to Set</button>
                <select aria-label="Set to add to" value={sets.some((entry) => entry.id === targetSet) ? targetSet : 'new'}
                  onChange={(event) => { setTargetSet(event.target.value); setSetMessage(''); }}>
                  <option value="new">New set</option>
                  {sets.map((entry) => <option key={entry.id} value={entry.id}>{entry.name} ({entry.count})</option>)}
                </select>
              </span>
              {setMessage && <small role="status">{setMessage}</small>}
              {deletableChecked.length > 0 && (
                <button type="button" className="selection-delete" onClick={openBulkDelete}><Trash2 size={14} /> Delete…</button>
              )}
            </div>
          )}

          {error && <div className="message error"><strong>Unable to open library</strong><p>{error}</p><small>Check that the API is running and the library folders configured with IMGBAE_CONFIG, IMGBAE_ROOTS, or IMGBAE_ROOT are readable.</small></div>}
          {loading && !error && <div className="message">{search ? 'Searching the library…' : 'Loading folder...'}</div>}
          {!loading && !error && visible.length === 0 && <div className="message">
            <ImageIcon size={28} strokeWidth={1.4}/><strong>{filter || search ? 'No matching items' : 'This folder is empty'}</strong>
            <p>{filter ? 'Try a different filename filter.' : search ? 'Try fewer search criteria.' : 'Navigate to another folder to find images.'}</p>
          </div>}

          <div className={`gallery grid-${gridSize}`}>
            {folderStacks.map((stack) => (
              <div key={stack[0].path} className="folder-stack">
                {stack.map((item) => (
                  <button key={item.path} className="tile folder-tile" onClick={() => navigate(item.path)} title={item.name}>
                    <Folder size={22} strokeWidth={1.4} />
                    <span className="tile-name">{item.name}</span>
                  </button>
                ))}
              </div>
            ))}
            {visible.filter((item) => item.kind !== 'directory').map((item) => {
              const dimensions = friendlyDimensions(item);
              const megapixels = friendlyMegapixels(item);
              const isNewImage = item.kind === 'image' && newFileNames?.has(item.name);
              return (
                <div key={item.path} className="tile-cell">
                  <button className={(isNewImage ? 'tile tile-new' : 'tile') + (checked.has(item.path) ? ' tile-checked' : '')}
                    data-path={item.kind === 'image' ? item.path : undefined}
                    onClick={(event) => {
                      if (item.kind !== 'image') return;
                      if (event.ctrlKey || event.metaKey || event.shiftKey) toggleChecked(item.path, event.shiftKey);
                      else setSelected(item.path);
                    }}
                    disabled={item.kind === 'file'} title={item.name}>
                    <div className="tile-preview">
                      {item.kind === 'image'
                        ? <img src={resourceUrl('thumbnail', item)} loading="lazy" alt="" />
                        : <FileIcon size={38} strokeWidth={1.1} />}
                    </div>
                    <div className="tile-info">
                      <div className="tile-name">{item.name}</div>
                      {search && <div className="tile-location" title={item.path}>
                        {item.path.includes('/') ? item.path.slice(0, item.path.lastIndexOf('/')) : 'Library'}
                      </div>}
                      {item.tags && item.tags.length > 0 && <div className="tile-tags" title={item.tags.join(', ')}>
                        <Tag size={11} aria-hidden="true" /> {item.tags.join(', ')}
                      </div>}
                      <div className="tile-sub">
                        {item.hasComfyUiMetadata && (
                          <img className="tile-comfy-logo" src={import.meta.env.BASE_URL + 'comfyui.svg'}
                            width={20} height={20} alt="ComfyUI metadata detected" title="ComfyUI metadata detected" />
                        )}
                        <span>{friendlySize(item.size)}</span>
                        {megapixels && <span>{megapixels}</span>}
                        {dimensions && <span>{dimensions}</span>}
                      </div>
                    </div>
                  </button>
                  {item.kind === 'image' && (
                    <button type="button" className={'tile-check' + (checked.has(item.path) ? ' on' : '')}
                      role="checkbox" aria-checked={checked.has(item.path)} aria-label={'Select ' + item.name}
                      title="Select (shift-click to select a range)"
                      onClick={(event) => toggleChecked(item.path, event.shiftKey)}>
                      {checked.has(item.path) && <Check size={14} />}
                    </button>
                  )}
                  {item.kind === 'image' && <button type="button" className={'tile-star' + (item.starred ? ' on' : '')}
                    aria-pressed={Boolean(item.starred)} aria-label={(item.starred ? 'Remove from favorites: ' : 'Add to favorites: ') + item.name}
                    title={item.starred ? 'Remove from favorites' : 'Add to favorites'} onClick={() => void toggleStar(item)}>
                    <Heart size={15} fill={item.starred ? 'currentColor' : 'none'} />
                  </button>}
                  {item.kind === 'image' && <div className="tile-actions">
                    <button type="button" className="tile-action" aria-label={'Copy ' + item.name + ' to clipboard'}
                      title="Copy image to clipboard" onClick={() => void copyImage(item)}><Copy size={15} /></button>
                    <a className="tile-action" href={downloadUrl(item)} download={item.name}
                      aria-label={'Download ' + item.name} title="Download original"><Download size={16} /></a>
                    {canDelete(item) && (
                      <button className="tile-action tile-delete" aria-label={'Permanently delete ' + item.name}
                        title="Permanently delete image" onClick={() => openDelete(item)}><Trash2 size={15} /></button>
                    )}
                  </div>}
                </div>
              );
            })}
          </div>

          {browse && totalPages > 1 && <div className="pagination">
            <button onClick={() => changePage(Math.max(0, page - 1))} disabled={page === 0}><ChevronLeft size={16} /> Previous</button>
            <span>Page {page + 1} of {totalPages}</span>
            <button onClick={() => changePage(page + 1)} disabled={!browse.hasMore}>Next <ChevronRight size={16} /></button>
          </div>}
        </div>
      </main>
      <div className="file-toast" role="status">
        {toast && <div>{toast.path
          ? <a href="#" onClick={(event) => { event.preventDefault(); setSelected(toast.path!); setToast(null); }}>{toast.message}</a>
          : toast.message}</div>}
      </div>


      {viewerEmpty && !selectedItem && <div className="lightbox" role="dialog" aria-modal="true" aria-label="Image viewer" onClick={() => setViewerEmpty(null)}>
        <div className="viewer-header" onClick={(event) => event.stopPropagation()}>
          <div className="viewer-title"><ImageIcon size={18} /><span>No image</span></div>
          <div className="viewer-actions">
            <button className="icon-button" aria-label="Close image viewer" onClick={() => setViewerEmpty(null)}><X size={22} /></button>
          </div>
        </div>
        <div className="viewer-body" onClick={(event) => event.stopPropagation()}>
          <div className="viewer-canvas"><p>Image deleted</p></div>
        </div>
        <div className="viewer-footer" onClick={(event) => event.stopPropagation()}>
          <span><kbd>←</kbd> <kbd>→</kbd> navigate · <kbd>Esc</kbd> close</span>
        </div>
      </div>}

      {selectedItem && <div className="lightbox" role="dialog" aria-modal="true" aria-label={'Viewing ' + selectedItem.name} onClick={() => setSelected(null)}>
        <div className="viewer-header" onClick={(event) => event.stopPropagation()}>
          <div className="viewer-title">
            <ImageIcon size={18} /><span title={selectedItem.name}>{selectedItem.name}</span>
            {openSetInfo && <span className="provenance-chip viewer-chip" title={openSetInfo.name}>
              <Layers size={12} strokeWidth={1.7} /> {openSetInfo.name} · {openSetInfo.position.toLocaleString()} of {openSetInfo.total.toLocaleString()}
            </span>}
            {selectedItem.hasComfyUiMetadata && <span className="provenance-chip viewer-chip"
              title="Recognized embedded ComfyUI metadata found."
            ><Workflow size={12} strokeWidth={1.7} /> ComfyUI metadata</span>}
          </div>
          <div className="viewer-actions">
            <span className="set-picker viewer-set-picker">
              <button type="button" onClick={() => startAddToSet([selectedItem.path])} disabled={addingToSet}><FolderPlus size={14} /> Add to Set</button>
              <select aria-label="Set to add to" value={sets.some((entry) => entry.id === targetSet) ? targetSet : 'new'}
                onChange={(event) => setTargetSet(event.target.value)}>
                <option value="new">New set</option>
                {sets.map((entry) => <option key={entry.id} value={entry.id}>{entry.name} ({entry.count})</option>)}
              </select>
            </span>
            <button className={'icon-button star-button' + (selectedItem.starred ? ' on' : '')} aria-pressed={Boolean(selectedItem.starred)}
              aria-label={(selectedItem.starred ? 'Remove from favorites: ' : 'Add to favorites: ') + selectedItem.name}
              title={selectedItem.starred ? 'Remove from favorites (F)' : 'Add to favorites (F)'} onClick={() => void toggleStar(selectedItem)}>
              <Heart size={20} fill={selectedItem.starred ? 'currentColor' : 'none'} />
            </button>
            <button type="button" className="icon-button" aria-label={'Copy ' + selectedItem.name + ' to clipboard'}
              title="Copy image to clipboard" onClick={() => void copyImage(selectedItem)}><Copy size={20} /></button>
            <a className="icon-button" href={downloadUrl(selectedItem)} download={selectedItem.name}
              aria-label={'Download ' + selectedItem.name} title="Download original"><Download size={20} /></a>
            {canDelete(selectedItem) && (
              <button className="icon-button delete-image-button"
                aria-label={'Permanently delete ' + selectedItem.name}
                title="Permanently delete image" onClick={() => openDelete(selectedItem)}>
                <Trash2 size={18} />
              </button>
            )}
            <button className="icon-button" aria-label="Close image viewer" onClick={() => setSelected(null)}><X size={22} /></button>
          </div>
        </div>
        <div className="viewer-body" onClick={(event) => event.stopPropagation()}>
          <div className="viewer-canvas">
            <button className="viewer-arrow prev" aria-label="Previous image" onClick={() => moveViewer(-1)}><ChevronLeft size={26} /></button>
            <img src={viewUrl(selectedItem)} alt={selectedItem.name} key={selectedItem.path}/>
            <button className="viewer-arrow next" aria-label="Next image" onClick={() => moveViewer(1)}><ChevronRight size={26} /></button>
          </div>
          <aside className="inspector">
            <div className="inspector-tabs" role="tablist">
              {INSPECTOR_TABS.map(({ id, label }) => <button key={id} type="button" role="tab" id={'inspector-tab-' + id}
                aria-selected={inspectorTab === id} aria-controls={'inspector-panel-' + id}
                className={inspectorTab === id ? 'active' : ''} onClick={() => setInspectorTab(id)}>{label}</button>)}
            </div>
            <div role="tabpanel" id="inspector-panel-info" aria-labelledby="inspector-tab-info" hidden={inspectorTab !== 'info'}>
              <div className="inspector-row"><span>Name</span><strong className="wrap-value">{selectedItem.name}</strong></div>
              <div className="inspector-row tag-editor">
                <span>Tags</span>
                {selectedItem.tags && selectedItem.tags.length > 0 && <div className="tag-list">
                  {selectedItem.tags.map((tag) => (
                    <span key={tag} className="tag-chip">
                      <button type="button" className="tag-chip-name" title={'Search for ' + tag}
                        onClick={() => searchTag(tag)}>{tag}</button>
                      <button type="button" className="tag-chip-remove" aria-label={'Remove tag ' + tag}
                        disabled={savingTags}
                        onClick={() => void saveTags(selectedItem, selectedItem.tags!.filter((own) => own !== tag))}>
                        <X size={11} />
                      </button>
                    </span>
                  ))}
                </div>}
                <form className="tag-form" onSubmit={(event) => { event.preventDefault(); addTags(selectedItem); }}>
                  <input aria-label="Add tags" placeholder="Add tag, press Enter" maxLength={200} list="known-tags"
                    value={tagInput} onChange={(event) => setTagInput(event.target.value)} disabled={savingTags} />
                </form>
                <datalist id="known-tags">
                  {knownTags.filter(({ name }) => !selectedItem.tags?.includes(name))
                    .map(({ name }) => <option key={name} value={name} />)}
                </datalist>
                {tagError && <p className="delete-error" role="alert">{tagError}</p>}
              </div>
              <ImageNotes key={selectedItem.path + (details?.path === selectedItem.path ? '' : ':loading')} path={selectedItem.path}
                note={details?.path === selectedItem.path ? details.note ?? '' : ''} loading={details?.path !== selectedItem.path} />
              <div className="inspector-row"><span>Dimensions</span><strong>{selectedDimensions ?? '—'}</strong></div>
              <div className="inspector-row"><span>Megapixels</span><strong>{selectedMegapixels ?? '—'}</strong></div>
              <div className="inspector-row"><span>Format</span><strong>{details?.format?.toUpperCase() || '—'}</strong></div>
              <div className="inspector-row"><span>Size</span><strong>{friendlySize(selectedItem.size)}</strong></div>
              <div className="inspector-row"><span>Modified</span><strong>{friendlyDate(selectedItem.modifiedAt)}</strong></div>
              {/* Always rendered (hidden when empty) so its chip-tall height never changes as you navigate. */}
              {!openSetId && (() => {
                const own = details?.path === selectedItem.path ? details.sets ?? [] : [];
                return (
                  <div className="inspector-row inspector-row-last tag-editor" style={own.length ? undefined : { visibility: 'hidden' }} aria-hidden={own.length ? undefined : true}>
                    <span>Sets</span>
                    <div className="tag-list">
                      {(own.length ? own : [{ id: '', name: '\u00a0' }]).map((entry) => (
                        <span key={entry.id} className="tag-chip">
                          <button type="button" className="tag-chip-name" title={'Open ' + entry.name} tabIndex={own.length ? undefined : -1}
                            onClick={() => changeSearch(new URLSearchParams({ set: entry.id }).toString())}>{entry.name}</button>
                        </span>
                      ))}
                    </div>
                  </div>
                );
              })()}
            </div>
            <div role="tabpanel" id="inspector-panel-meta" aria-labelledby="inspector-tab-meta" hidden={inspectorTab !== 'meta'}>
              {selectedItem.name.toLowerCase().endsWith('.png') && <div className="inspector-row">
                <span>ComfyUI metadata</span>
                <strong>{(details?.hasComfyUiMetadata ?? selectedItem.hasComfyUiMetadata) ? 'Detected' : 'Not detected'}</strong>
              </div>}
              {selectedItem.name.toLowerCase().endsWith('.png') && (
                <MetadataViewer key={resourceUrl('metadata', selectedItem)} url={resourceUrl('metadata', selectedItem)} />
              )}
              {(details?.hasComfyUiMetadata ?? selectedItem.hasComfyUiMetadata) && <p className="inspector-provenance-note">
                Embedded metadata can survive image edits or conversion. This indicator does not verify image history.
              </p>}
            </div>
            <div role="tabpanel" id="inspector-panel-gpu" aria-labelledby="inspector-tab-gpu" hidden={inspectorTab !== 'gpu'}>
              {upscale.models.length > 0 && <ImageUpscale key={resourceUrl('upscale', selectedItem)} url={resourceUrl('upscale', selectedItem)}
                models={upscale.models} scale={upscale.scale} printPresets={upscale.printPresets} onDone={() => setReloadVersion((version) => version + 1)} />}
              {descriptionEnabled && <ImageDescription key={resourceUrl('description', selectedItem)} url={resourceUrl('description', selectedItem)} model={visionModel} models={visionModels} />}
            </div>
          </aside>
        </div>
        <div className="viewer-footer" onClick={(event) => event.stopPropagation()}>
          <span>{selectedIndex + 1} / {images.length} images on this page</span>
          <span><kbd>←</kbd> <kbd>→</kbd> navigate <span className="divider-dot">·</span> <kbd>F</kbd> favorite <span className="divider-dot">·</span> <kbd>Esc</kbd> close{canDelete(selectedItem) && <><span className="divider-dot"> · </span><kbd>Del</kbd> delete</>}</span>
        </div>
      </div>}

      {namingSet && (
        <div className="delete-backdrop" onClick={() => { if (!addingToSet) setNamingSet(false); }}>
          <div className="delete-dialog" role="dialog" aria-modal="true" aria-labelledby="new-set-title"
            onClick={(event) => event.stopPropagation()}>
            <form className="tag-form" onSubmit={(event) => { event.preventDefault(); void addToSet(setPaths, newSetName); }}>
              <h2 id="new-set-title">New set from {setPaths.length} {setPaths.length === 1 ? 'image' : 'images'}</h2>
              <input autoFocus aria-label="Set name" placeholder={nextSetName} maxLength={80} value={newSetName}
                onFocus={(event) => event.currentTarget.select()}
                onChange={(event) => setNewSetName(event.target.value)} disabled={addingToSet} />
              <div className="delete-actions">
                <button type="button" onClick={() => setNamingSet(false)} disabled={addingToSet}>Cancel</button>
                <button type="submit" disabled={addingToSet}>{addingToSet ? 'Creating…' : 'Create set'}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {bulkTagging && (
        <div className="delete-backdrop" onClick={closeBulkTags}>
          <div className="delete-dialog" role="dialog" aria-modal="true" aria-labelledby="bulk-tag-title"
            onClick={(event) => event.stopPropagation()}>
            <form className="tag-form" onSubmit={(event) => { void applyBulkTags(event); }}>
              <h2 id="bulk-tag-title">Tag {checkedItems.length} {checkedItems.length === 1 ? 'image' : 'images'}</h2>
              <input autoFocus aria-label="Add tags to selected images" placeholder="Add tags, separated by commas"
                maxLength={200} list="known-tags-bulk" value={bulkTagInput}
                onChange={(event) => setBulkTagInput(event.target.value)} disabled={bulkTagSaving} />
              <datalist id="known-tags-bulk">
                {knownTags.map(({ name }) => <option key={name} value={name} />)}
              </datalist>
              {checkedTagCounts.length > 0 && <>
                <p className="bulk-tag-heading">Current tags (click to remove from all selected)</p>
                <div className="tag-list">
                  {checkedTagCounts.map(([tag, count]) => (
                    <span key={tag} className={'tag-chip' + (bulkTagRemove.has(tag) ? ' tag-chip-removed' : '')}>
                      <button type="button" disabled={bulkTagSaving} aria-pressed={bulkTagRemove.has(tag)}
                        title={bulkTagRemove.has(tag) ? 'Keep ' + tag : 'Remove ' + tag}
                        onClick={() => setBulkTagRemove((current) => {
                          const next = new Set(current);
                          if (!next.delete(tag)) next.add(tag);
                          return next;
                        })}>{tag} ({count})</button>
                    </span>
                  ))}
                </div>
              </>}
              {bulkTagError && <p className="delete-error" role="alert">{bulkTagError}</p>}
              <div className="delete-actions">
                <button type="button" onClick={closeBulkTags} disabled={bulkTagSaving}>Close</button>
                <button type="submit" disabled={bulkTagSaving || (!bulkTagInput.trim() && !bulkTagRemove.size)}>
                  {bulkTagSaving ? 'Saving…' : 'Apply'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {bulkDeleteItems && (
        <div className="delete-backdrop" onClick={closeDelete}>
          <div className="delete-dialog" role="dialog" aria-modal="true" aria-labelledby="bulk-delete-title"
            onClick={(event) => event.stopPropagation()}>
            <form onSubmit={(event) => { void confirmBulkDelete(event); }}>
              <h2 id="bulk-delete-title">Permanently delete {bulkDeleteItems.length} {bulkDeleteItems.length === 1 ? 'image' : 'images'}?</h2>
              <p>This removes the original files immediately. There is no trash, undo, or recovery in imgbae.</p>
              <ul className="delete-list">
                {bulkDeleteItems.map((item) => <li key={item.path} title={item.path}>{item.name}</li>)}
              </ul>
              {deleteError && <p className="delete-error" role="alert">{deleteError}</p>}
              <div className="delete-actions">
                <button autoFocus type="button" onClick={closeDelete} disabled={deleting}>Cancel</button>
                <button className="delete-confirm" type="submit" disabled={deleting}>
                  {deleting ? 'Deleting…' : 'Delete ' + bulkDeleteItems.length + (bulkDeleteItems.length === 1 ? ' image' : ' images') + ' permanently'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {deleteTarget && (
        <div className="delete-backdrop" onClick={closeDelete}>
          <div className="delete-dialog" role="dialog" aria-modal="true" aria-labelledby="delete-title"
            onClick={(event) => event.stopPropagation()}>
            <form onSubmit={(event) => { void confirmDelete(event); }}>
              <h2 id="delete-title">Permanently delete image?</h2>
              <p>This removes the original file immediately. There is no trash, undo, or recovery in imgbae.</p>
              <div className="delete-filename" title={deleteTarget.path}>{deleteTarget.path}</div>
              {deleteError && <p className="delete-error" role="alert">{deleteError}</p>}
              <div className="delete-actions">
                <button autoFocus type="button" onClick={closeDelete} disabled={deleting}>Cancel</button>
                <button className="delete-confirm" type="submit"
                  disabled={deleting}>
                  {deleting ? 'Deleting…' : 'Delete permanently'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {statusBarEnabled && <StatusBar intervalSeconds={statusInterval} meters={statusMeters} />}
    </div>
  );
}
