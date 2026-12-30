import { createContext, useContext } from 'react';
import * as Lucide from 'lucide-react';

export const iconThemes = ['Original', 'Solid', 'Classic', 'Pixel', 'Minimal', 'Industrial'] as const;
export const IconTheme = createContext<string>('Original');

// The pixel set uses a 16-unit grid and square, single-unit strokes.
const pixels = {
  Folder: 'M1.5 3.5h5v2h8v8h-13zM2 7.5h12',
  FolderPlus: 'M1.5 3.5h5v2h8v8h-13zM8.5 7v5M6 9.5h5',
  File: 'M3.5 1.5h6l3 3v10h-9zM9.5 2v3h3M6 8.5h4M6 11.5h4',
  Image: 'M1.5 2.5h13v11h-13zM2 11h2V9h2V7h2v2h2v2h2v2M11 5.5h2',
  Images: 'M3.5 1.5h11v11h-11zM1.5 4v10.5H12M4 10h2V8h2V6h1v2h2v2h2M11 4.5h2',
  Search: 'M4.5 1.5h4v1h2v2h1v4h-1v2h-2v1h-4v-1h-2v-2h-1v-4h1v-2h2zM10 10h1v1h1v1h1v1h1v1h1',
  ArrowDownWideNarrow: 'M4.5 2v11M1 10h2v2h3v-2h2M8 3.5h7M8 6.5h5M8 9.5h3',
  ArrowUpNarrowWide: 'M4.5 14V3M1 6h2V4h3v2h2M8 6.5h3M8 9.5h5M8 12.5h7',
  ArrowRight: 'M1 8.5h13M9 3h1v2h2v2h2v3h-2v2h-2v2H9',
  Check: 'M1 8h2v2h2v2h2v-2h2V8h2V6h2V4h2',
  ChevronLeft: 'M11 2H9v2H7v2H5v4h2v2h2v2h2',
  ChevronRight: 'M5 2h2v2h2v2h2v4H9v2H7v2H5',
  Copy: 'M5.5 5.5h9v9h-9zM3 10.5H1.5v-9h9V3',
  Download: 'M8.5 1v10M5 8h2v2h3V8h2M2.5 11v3h11v-3',
  HelpCircle: 'M4 1.5h8v2h2v9h-2v2H4v-2H2v-9h2zM6 6V4.5h4v3H8.5V10M8.5 11v2',
  Layers: 'M1 5h3V4h2V3h4v1h2v1h3v1h-3v1h-2v1H6V7H4V6H1zM1 9h3v1h8V9h3M1 12h3v1h8v-1h3',
  Settings: 'M6 1.5h4V4h3v2h2v4h-2v2h-3v2.5H6V12H3v-2H1V6h2V4h3zM6.5 6.5h3v3h-3z',
  Tag: 'M1.5 1.5h7l6 6-7 7-6-6zM4 4.5h2',
  Trash2: 'M1 3.5h14M6 3V1.5h4V3M3.5 4v10h9V4M6.5 6v6M9.5 6v6',
  Workflow: 'M1.5 1.5h5v5h-5zM9.5 9.5h5v5h-5zM4 7v5h5',
  X: 'M2 2l12 12M14 2 2 14',
  Loader2: 'M14 8V5h-2V3h-2V2H6v1H4v2H2v6h2v2h2v1h4',
  Save: 'M1.5 1.5h10l3 3v10h-13zM5 2v4h5V2M5 14V9h6v5',
  Sparkles: 'M6 3h1v4h2v1h3v1H9v1H7v4H6v-4H4V9H1V8h3V7h2zM12.5 1v5M10 3.5h5',
  Maximize2: 'M9 2.5h5V8M2 8v5.5h5M14 2 9 7M2 14l5-5',
};

type Name = keyof typeof pixels;

// Filled silhouettes with transparent details on the 24-unit Lucide grid.
const solid: Partial<Record<Name, string>> = {
  Folder: 'M1 4h9l3 3h10v14H1z',
  FolderPlus: 'M1 4h9l3 3h10v14H1zM11 9v4H7v2h4v4h2v-4h4v-2h-4V9z',
  File: 'M4 1h10l6 6v16H4zM13 3v5h5z',
  Image: 'M2 2h20v20H2zM4 18l6-8 4 5 2-2 4 5zM17 5a2 2 0 1 0 0 4 2 2 0 1 0 0-4',
  Images: 'M5 1h18v18H5zM7 16l5-7 4 4 2-2 3 5zM17 4a2 2 0 1 0 0 4 2 2 0 1 0 0-4M1 5h2v16h16v2H1z',
  Tag: 'M1 1h12l10 10-12 12L1 13zM7 5a2 2 0 1 0 0 4 2 2 0 1 0 0-4',
  Trash2: 'M2 4h6V2h8v2h6v3H2zM4 9h16l-1 13H5zM8 11v8h2v-8zM14 11v8h2v-8z',
  Search: 'M17 14l6 6-3 3-6-6a9 9 0 1 1 3-3M10 5a5 5 0 1 0 0 10 5 5 0 1 0 0-10',
};

function classic(name: Name) {
  switch (name) {
    case 'Folder':
    case 'FolderPlus':
      return <>
        <path fill="#da9133" d="M1 4h9l3 3h9v13H1z" />
        <path fill="#fff7d2" d="M3 7h17v10H3z" />
        <path fill="#ffd068" d="M1 20 3 9h20l-2 11z" />
        <path stroke="#fff2ab" d="M4 10.5h17" />
        {name === 'FolderPlus' && <path stroke="#56370c" strokeWidth="2" d="M12 11v7m-3.5-3.5h7" />}
      </>;
    case 'File':
      return <>
        <path fill="#f5faff" d="M4 1h10l6 6v16H4z" />
        <path fill="#92bef3" d="M14 1v6h6z" />
        <path stroke="#6192ca" d="M7 11h10M7 14h10M7 17h7" />
      </>;
    case 'Images':
    case 'Image':
      return <>
        {name === 'Images' && <path fill="#c5d4eb" d="M1 6h18v16H1z" />}
        <path fill="#fff" d="M3 2h20v18H3z" />
        <path fill="#82ceff" stroke="none" d="M5 4h16v14H5z" />
        <circle fill="#ffec79" stroke="none" cx="17" cy="8" r="2.5" />
        <path fill="#458c59" stroke="none" d="M5 15l5-6 6 6 2-2 3 3v2H5z" />
      </>;
    case 'Search':
      return <>
        <path stroke="#bc7437" strokeWidth="4" d="M14 14l8 8" />
        <circle cx="10" cy="10" r="8" fill="#abc3da" />
        <circle cx="10" cy="10" r="6" fill="#8ad8f9" />
        <path stroke="white" strokeWidth="2" d="M6 10q0-4 4-4" />
      </>;
  }
}

const industrial: Partial<Record<Name, string>> = {
  Folder: 'M2 4h7l3 3h10v11l-2 2H2zM2 10h20M5 17h4',
  Image: 'M2 5l3-3h17v17l-3 3H2zM2 17l7-7 5 5 3-3 5 5M15 6h3v2h-3z',
  Search: 'M6 2h8l4 4v8l-4 4H6l-4-4V6zM16 16l6 6M7 10h6M10 7v6',
  File: 'M4 2h10l6 6v14H4zM14 2v6h6M7 16h10M7 19h5',
};

function themed(name: Name, Original: Lucide.LucideIcon) {
  return function ThemedIcon({ size = 24, strokeWidth, ...props }: Lucide.LucideProps) {
    const theme = useContext(IconTheme);
    const dimensions = { width: size, height: size };
    if (theme === 'Pixel') {
      return <svg {...dimensions} viewBox="0 0 16 16" fill="none" stroke="currentColor" shapeRendering="crispEdges" {...props}>
        <path d={pixels[name]} />
      </svg>;
    }
    if (theme === 'Classic') {
      const art = classic(name);
      if (art) return <svg {...dimensions} viewBox="0 0 24 24" stroke="#39445b" strokeLinejoin="round" {...props}>{art}</svg>;
    }
    if (theme === 'Solid' && solid[name]) {
      return <svg {...dimensions} viewBox="0 0 24 24" fill="currentColor" fillRule="evenodd" {...props}>
        <path d={solid[name]} />
      </svg>;
    }
    if (theme === 'Industrial' && industrial[name]) {
      return <svg {...dimensions} viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" fill="none" {...props}>
        <path d={industrial[name]} />
      </svg>;
    }
    const angular = theme === 'Industrial';
    const weight = theme === 'Minimal' ? 1.25 : theme === 'Solid' ? 3.25 : angular ? 2.25 : strokeWidth;
    return <Original size={size} strokeWidth={weight}
      {...(angular && { strokeLinecap: 'square', strokeLinejoin: 'miter' })}
      {...props} />;
  };
}

export const ArrowDownWideNarrow = themed('ArrowDownWideNarrow', Lucide.ArrowDownWideNarrow);
export const ArrowRight = themed('ArrowRight', Lucide.ArrowRight);
export const ArrowUpNarrowWide = themed('ArrowUpNarrowWide', Lucide.ArrowUpNarrowWide);
export const Check = themed('Check', Lucide.Check);
export const ChevronLeft = themed('ChevronLeft', Lucide.ChevronLeft);
export const ChevronRight = themed('ChevronRight', Lucide.ChevronRight);
export const Copy = themed('Copy', Lucide.Copy);
export const Download = themed('Download', Lucide.Download);
export const File = themed('File', Lucide.File);
export const Folder = themed('Folder', Lucide.Folder);
export const FolderPlus = themed('FolderPlus', Lucide.FolderPlus);
export const HelpCircle = themed('HelpCircle', Lucide.HelpCircle);
export const Image = themed('Image', Lucide.Image);
export const Images = themed('Images', Lucide.Images);
export const Layers = themed('Layers', Lucide.Layers);
export const Loader2 = themed('Loader2', Lucide.Loader2);
export const Maximize2 = themed('Maximize2', Lucide.Maximize2);
export const Save = themed('Save', Lucide.Save);
export const Search = themed('Search', Lucide.Search);
export const Settings = themed('Settings', Lucide.Settings);
export const Sparkles = themed('Sparkles', Lucide.Sparkles);
export const Tag = themed('Tag', Lucide.Tag);
export const Trash2 = themed('Trash2', Lucide.Trash2);
export const Workflow = themed('Workflow', Lucide.Workflow);
export const X = themed('X', Lucide.X);
