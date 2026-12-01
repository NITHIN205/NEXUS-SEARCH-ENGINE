// LOCAL VERIFICATION SHIM — lucide-react is not installable offline. Simple stroke glyphs.
import { createElement } from 'react';

const make = (d: string) => (props: any) =>
  createElement('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', width: 24, height: 24, ...props },
    createElement('path', { d }));

export const Search = make('M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14M20 20l-4-4');
export const SearchX = make('M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14M20 20l-4-4M9 9l4 4M13 9l-4 4');
export const ArrowLeft = make('M19 12H5M11 6l-6 6 6 6');
export const ArrowRight = make('M5 12h14M13 6l6 6-6 6');
export const CircleCheck = make('M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M8 12l3 3 5-6');
export const CircleX = make('M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M9 9l6 6M15 9l-6 6');
export const TriangleAlert = make('M12 3l10 18H2zM12 10v5M12 18v.5');
export const CloudUpload = make('M7 18a5 5 0 1 1 1-9.9A6 6 0 0 1 19 10a4 4 0 0 1-1 8M12 12v8M9 15l3-3 3 3');
export const Database = make('M4 6c0-2 16-2 16 0v12c0 2-16 2-16 0zM4 6c0 2 16 2 16 0M4 12c0 2 16 2 16 0');
export const Download = make('M12 4v12M7 11l5 5 5-5M5 20h14');
export const Eye = make('M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6');
export const FileText = make('M6 3h8l4 4v14H6zM14 3v4h4M9 13h6M9 17h6');
export const FolderOpen = make('M3 7h6l2 2h10v10H3z');
export const Hammer = make('M14 6l4 4M4 20l9-9M12 4l8 8-3 3-8-8z');
export const LayoutDashboard = make('M4 4h7v9H4zM13 4h7v5h-7zM13 11h7v9h-7zM4 15h7v5H4z');
export const LoaderCircle = make('M21 12a9 9 0 1 1-6.2-8.6');
export const RefreshCw = make('M20 11a8 8 0 0 0-14-5l-2 2M4 13a8 8 0 0 0 14 5l2-2M4 4v4h4M20 20v-4h-4');
export const RotateCcw = make('M4 12a8 8 0 1 0 2.3-5.7L4 8M4 4v4h4');
export const ServerCrash = make('M4 4h16v6H4zM4 14h6M8 7h.01M14 14l6 6M20 14l-6 6');
export const Trash2 = make('M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3');
export const X = make('M6 6l12 12M18 6L6 18');
export const ChevronDown = make('M6 9l6 6 6-6');
export const Crown = make('M3 8l4 5 5-7 5 7 4-5-2 11H5z');
export const ExternalLink = make('M14 4h6v6M20 4l-9 9M18 14v6H4V6h6');
export const FileSearch = make('M6 3h8l4 4v6M14 3v4h4M6 3v18h6M15 15a3 3 0 1 0 0 6a3 3 0 1 0 0-6M20 22l-2.5-2.5');
export const FileUp = make('M6 3h8l4 4v14H6zM14 3v4h4M12 17v-6M9 14l3-3 3 3');
export const History = make('M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 3');
export const Network = make('M12 3v6M5 21v-4h14v4M12 9a3 3 0 1 0 0 .01M12 12v5');
export const Play = make('M7 4l13 8-13 8z');
export const Scissors = make('M6 6a3 3 0 1 0 0 .01M6 18a3 3 0 1 0 0 .01M8.5 7.5L20 18M8.5 16.5L20 6');
export const Sparkles = make('M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2zM19 3v4M17 5h4');
export const SpellCheck = make('M4 16l4-11 4 11M5.5 12h5M13 15l3 3 6-7');
