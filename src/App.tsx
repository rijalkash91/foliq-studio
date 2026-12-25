import { isTauri } from "@tauri-apps/api/core";
import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useMemo,
} from "react";
import type {
  CSSProperties,
  MouseEvent as ReactMouseEvent,
  PointerEvent,
  ReactNode,
  WheelEvent,
} from "react";
import {
  ArrowDownToLine,
  ArrowRight,
  ArrowUpRight,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CircleHelp,
  Copy,
  Download,
  FileCheck2,
  FileImage,
  FolderOpen,
  FolderOutput,
  History,
  Grid2X2,
  HardDrive,
  Images,
  LayoutTemplate,
  Leaf,
  LockKeyhole,
  Maximize,
  Moon,
  Plus,
  Redo2,
  RotateCcw,
  Save,
  SaveAll,
  Search,
  Settings2,
  ShieldCheck,
  Sparkles,
  Sun,
  Trash2,
  Undo2,
  UnlockKeyhole,
  Upload,
  X,
  Star,
  Eraser,
  Eye,
  BookOpen,
} from "lucide-react";
import type {
  Rect,
  Asset,
  Crop,
  Finding,
  Frame,
  PhotoStatus,
  Project,
  Snapshot,
  Spread,
} from "./model.ts";
import {
  blankProject,
  clamp,
  effectivePpi,
  fitCrop,
  pinFrame,
  placeFrame,
  makeSpread,
  changeSide,
  preflight,
  redo,
  relayout,
  retouchCsv,
  revise,
  uid,
  undo,
  validateProject,
  zoomCrop,
} from "./model.ts";
import {
  allAssets,
  demoProject,
  importImage,
  loadUrls,
  parsePortable,
  portableBlob,
  readOriginal,
  readSnapshot,
  saveSnapshot,
} from "./storage.ts";
import {
  adoptProject,
  openProjectFile,
  projectFile,
  releaseProject,
  saveProject,
} from "./project.ts";
import type { SaveMode, ProjectFile, RecentProject } from "./project.ts";
import { Projects, showsAtLaunch } from "./Projects.tsx";
import {
  checkPhotos,
  choosePhotos,
  copyPhoto,
  isLinked,
  linkPhoto,
  onFilesDropped,
  onFilesOver,
  photoUrl,
  readPhoto,
  refreshPhoto,
  rememberPhotos,
  takeDropped,
} from "./photos.ts";
import type { LinkedPhotos } from "./photos.ts";
import { onCloseRequested, quitApp, reportUnsaved } from "./close.ts";
import { convertProject } from "./convert.ts";
import {
  beginExport,
  cancelExport,
  exportPage,
  finishExport,
  saveFile,
} from "./save.ts";
import { albumZip, renderSpread } from "./export.ts";
import { usePaperFit } from "./usePaperFit.ts";
import { fullBleedLayout, layoutInfo } from "./layouts.ts";
import { maxSpreads, planAutoDesign, planPageChange } from "./autodesign.ts";
import { readCaptured } from "./exif.ts";
import type { Captured } from "./exif.ts";
import { readingOrder, sortSpreads } from "./sort.ts";
import type { SortBy } from "./sort.ts";
import { checkExport, sumUp, whyBlocked } from "./exportcheck.ts";
import { Incomplete, readColor } from "./color.ts";
import type { PhotoColor } from "./color.ts";
import {
  colorFindings,
  printFindings,
  printPpi,
  renderPrint,
} from "./print.ts";
import MenuButton from "./MenuButton.tsx";
import {
  comesForward,
  freePlace,
  moveRect,
  resizeRect,
  restack,
} from "./arrange.ts";
import type { Edges, Lines } from "./arrange.ts";
import { moveItems } from "./order.ts";
import { usePanels } from "./panels";
import { swipes } from "./swipe.ts";
import { peekGap, useSlide } from "./useSlide";
import { cardGapAt, gapAt, placeAt, usePhotoDrag } from "./photodrag";
import type { DropPlace } from "./photodrag";
import { keepPhotos, movePhotos, refusal, removeAssets } from "./move";
import { clearSpreads, duplicateSpreads, lockSpreads } from "./batch";
import ContextMenu from "./ContextMenu";
import type { Command } from "./ContextMenu";
import { Marquee, isEmptyArea, menuIsOpen } from "./marquee";
import { beside, pick, pickFor } from "./selection";
import type { Direction, Region } from "./selection";
import { photoBeside, swapAcross, swapPhotos } from "./swap";
import {
  allowsRects,
  arrange,
  placesKey,
  rankLayouts,
  suitsFrame,
} from "./smartlayout.ts";
import type { Arrangement } from "./smartlayout.ts";
import SortMenu from "./SortMenu.tsx";
import WorkspacePicker from "./WorkspacePicker.tsx";
import type { Workspace } from "./WorkspacePicker.tsx";

// The desktop app saves projects to their own file. The web demo has backups only.
const desktop = isTauri();
type View = "editor" | "storyboard" | "preflight" | "retouch";
type Modal =
  | "page"
  | "remove"
  | "new"
  | "settings"
  | "layouts"
  | "export"
  | "about"
  | "replace"
  | "unsaved"
  | "convert"
  | "projects"
  | null;
const mac = /Mac|iP(hone|ad)/.test(navigator.platform);
const withCommand = (key: string, shift = false) =>
  mac ? `${shift ? "⇧" : ""}⌘${key}` : `Ctrl+${shift ? "Shift+" : ""}${key}`;
/** Shown in Help. List only what the keyboard handler really does. */
const shortcuts: [string, string][] = [
  ...(desktop
    ? ([
        [withCommand("N"), "New project"],
        [withCommand("O"), "Open project"],
        [withCommand("S"), "Save project"],
        [withCommand("S", true), "Save as"],
      ] as [string, string][])
    : ([[withCommand("S"), "Download backup"]] as [string, string][])),
  [withCommand("Z"), "Undo"],
  [withCommand("Z", true), "Redo"],
  [
    withCommand("A"),
    "Select everything in the panel or on the spread that was clicked last",
  ],
  [
    `${withCommand("click")} ${mac ? "⇧click" : "Shift+click"}`,
    "Select several photos or spreads",
  ],
  [
    "Drag a photo",
    "Swap it, or hold it beside the spread to open the next one",
  ],
  ["Double-click", "Move and resize a photo freely, also over another one"],
  [
    "Drag from an empty area",
    `Select what the rectangle touches; ${mac ? "⇧ adds, ⌘ takes out" : "Shift adds, Ctrl takes out"}`,
  ],
  [mac ? "⌥ drag" : "Alt+drag", "Move the picture inside its frame"],
  [
    "Delete",
    "Remove the selected photo from the spread, or what is selected in the Photos or Spreads panel",
  ],
  [
    mac ? "⌥← ⌥→ ⌥↑ ⌥↓" : "Alt+← → ↑ ↓",
    "Swap the selected photo with the one beside it",
  ],
  [
    mac ? "⌥⇧← ⌥⇧→" : "Alt+Shift+← →",
    "Move the photo a little, or the spread after clicking it in the panel",
  ],
  [
    `← →, two-finger swipe, ${mac ? "⇧ wheel" : "Shift+wheel"}`,
    "Previous or next spread",
  ],
  ["Right-click", "What else a photo or spread offers"],
  ["↑ ↓", "Previous or next layout"],
  [
    `${mac ? "⇧" : "Shift+"}← → ↑ ↓`,
    "With photos selected in the panel, or in the Storyboard: select more",
  ],
  ["Double-click, Enter", "In the Storyboard: open the spread"],
  ["Tab", "Focus and back, from the canvas"],
  [withCommand("D"), "Deselect everything, like a click on an empty area"],
  ["Esc", "Deselect everything or leave Preview"],
];
/** What happens once unsaved work is settled. */
type Switch = "new" | "open" | "quit" | RecentProject;
type OpenedAlbum = Awaited<ReturnType<typeof parsePortable>> & {
  photos?: LinkedPhotos;
};
type Imported = { asset: Asset; url: string; blob?: Blob };
const emptySnapshot: Snapshot = {
  project: blankProject(),
  past: [],
  future: [],
};
const buttonIcon = (
  icon: ReactNode,
  label: string,
  fn: () => void,
  disabled = false,
) => (
  <button
    className="icon-button"
    title={label}
    aria-label={label}
    onClick={fn}
    disabled={disabled}
  >
    {icon}
  </button>
);
function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
const problemLabel = (status: PhotoStatus | undefined) =>
  status === "changed"
    ? "Changed on disk"
    : status === "unreadable"
      ? "Cannot be read"
      : "Original missing";
/** An image, or what is wrong with its original. */
function Photo({
  url,
  alt,
  status,
  className,
}: {
  url: string | undefined;
  alt: string;
  status: PhotoStatus | undefined;
  className?: string;
}) {
  return url ? (
    <img
      className={className}
      src={url}
      alt={alt}
      loading="lazy"
      // The tile around it is dragged, not the picture itself.
      draggable={false}
    />
  ) : (
    <div className={`missing-image ${className ?? ""}`}>
      <CircleAlert size={14} />
      <span>{problemLabel(status)}</span>
    </div>
  );
}
function CropImage({
  asset,
  frame,
  url,
  status,
}: {
  asset: Asset;
  frame: Frame;
  url: string | undefined;
  status: PhotoStatus | undefined;
}) {
  const c = frame.crop;
  return url ? (
    <img
      src={url}
      alt={asset.filename}
      draggable={false}
      style={{
        position: "absolute",
        maxWidth: "none",
        width: `${100 / c.width}%`,
        height: `${100 / c.height}%`,
        left: `${(-100 * c.x) / c.width}%`,
        top: `${(-100 * c.y) / c.height}%`,
      }}
    />
  ) : (
    <div className="missing-image">
      <CircleAlert size={18} />
      <span>{problemLabel(status)}</span>
    </div>
  );
}
/** What is being dragged, before it is part of the album. */
type Draft = {
  id: string;
  crop?: Crop;
  rect?: Rect;
  lines?: Lines;
  /** It will lie on top of the others. */
  front?: boolean;
};
const frameEdges: [string, Edges["x"], Edges["y"]][] = [
  ["n", 0, -1],
  ["s", 0, 1],
  ["w", -1, 0],
  ["e", 1, 0],
  ["nw", -1, -1],
  ["ne", 1, -1],
  ["sw", -1, 1],
  ["se", 1, 1],
];
/** How near a line pulls a dragged frame, in pixels on the screen. */
const pull = 6;
function AlbumCanvas({
  project,
  spread,
  urls,
  photos,
  selected,
  group,
  interactive = false,
  guides = false,
  onSelect,
  onCrop,
  onTake,
  transforming = false,
  onTransform,
  onArrange,
  paperSize,
}: {
  project: Project;
  spread: Spread;
  urls: Record<string, string>;
  photos: LinkedPhotos;
  /** The photo that the inspector shows. */
  selected?: string;
  /** All selected photos, with that one. */
  group?: string[];
  interactive?: boolean;
  guides?: boolean;
  /** With Shift or Command held it is added or taken out. */
  onSelect?: (id: string, more?: boolean) => void;
  onCrop?: (id: string, crop: Crop) => void;
  /** A photo is pressed, to drag it to another one or another spread. */
  onTake?: (event: PointerEvent, frame: Frame) => void;
  /** The selected photo is moved and resized freely, after a double click. */
  transforming?: boolean;
  onTransform?: (id: string) => void;
  /** A frame got another place or size by hand. */
  onArrange?: (id: string, rect: Rect) => void;
  paperSize?: { width: number; height: number };
}) {
  const drag = useRef<{
    id: string;
    x: number;
    y: number;
    width: number;
    height: number;
    crop: Crop;
  } | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const stopArrange = useRef<(() => void) | null>(null);
  useEffect(() => () => stopArrange.current?.(), []);
  /** Drags a frame, or only a side or a corner of it. */
  const startArrange = (
    event: PointerEvent<HTMLElement>,
    frame: Frame,
    edges?: Edges,
  ) => {
    event.stopPropagation();
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const paper = event.currentTarget
      .closest(".album-canvas")!
      .getBoundingClientRect();
    const from = { x: event.clientX, y: event.clientY };
    const asset = project.assets.find((a) => a.id === frame.assetId);
    let rect: Rect | undefined;
    const move = (e: globalThis.PointerEvent) => {
      const x = e.clientX - from.x,
        y = e.clientY - from.y;
      // A side needs less to start than a double click that is not quite still.
      if (!rect && Math.hypot(x, y) < (edges ? 3 : 5)) return;
      const by = { x: x / paper.width, y: y / paper.height },
        reach = { x: pull / paper.width, y: pull / paper.height };
      // Its own old sides pull as well.
      const next = edges
        ? resizeRect(
            frame,
            edges,
            by,
            spread.frames,
            spread.side,
            project,
            reach,
            e.shiftKey,
          )
        : moveRect(frame, by, spread.frames, spread.side, project, reach);
      rect = next.rect;
      setDraft({
        id: frame.id,
        ...next,
        front: comesForward(spread.frames, frame, rect),
        // Moved, it shows exactly the same.
        crop:
          edges && asset
            ? placeFrame(frame, rect, asset, project).frame.crop
            : frame.crop,
      });
    };
    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", end);
      window.removeEventListener("keydown", key, true);
      stopArrange.current = null;
      setDraft(null);
    };
    const up = () => {
      const done = rect;
      end();
      if (done) onArrange?.(frame.id, done);
    };
    const key = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === "Escape") end();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", end);
    window.addEventListener("keydown", key, true);
    stopArrange.current = end;
  };
  const press = useRef({ id: "", at: 0, x: 0, y: 0, second: false });
  const pointerDown = (event: PointerEvent<HTMLDivElement>, frame: Frame) => {
    if (!interactive || event.button !== 0) return;
    event.stopPropagation();
    // The click selects; nothing is dragged.
    if (pickFor(event, mac) !== "only") {
      press.current.id = "";
      return;
    }
    const last = press.current;
    const second =
      last.id === frame.id &&
      !last.second &&
      event.timeStamp - last.at < 500 &&
      Math.hypot(event.clientX - last.x, event.clientY - last.y) < 6;
    press.current = {
      id: frame.id,
      at: event.timeStamp,
      x: event.clientX,
      y: event.clientY,
      second,
    };
    if (transforming && selected !== frame.id) {
      // This press only ends free transform, whatever follows.
      onSelect?.(frame.id);
      return;
    }
    // The second press of a double click drags nothing.
    if (second && !transforming) return;
    // With Option the picture moves inside its frame.
    if (!event.altKey) {
      if (transforming) startArrange(event, frame);
      // Control asks for the menu on a Mac.
      else if (!event.ctrlKey) onTake?.(event, frame);
      return;
    }
    onSelect?.(frame.id);
    const rect = event.currentTarget.getBoundingClientRect();
    drag.current = {
      id: frame.id,
      x: event.clientX,
      y: event.clientY,
      width: rect.width,
      height: rect.height,
      crop: frame.crop,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const pointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const { x, y } = press.current;
    // After moving away the next press is a first one again.
    if (Math.hypot(event.clientX - x, event.clientY - y) >= 6)
      press.current.id = "";
    const d = drag.current;
    if (!d) return;
    const c = d.crop;
    setDraft({
      id: d.id,
      crop: {
        ...c,
        x: clamp(
          c.x - ((event.clientX - d.x) / d.width) * c.width,
          0,
          1 - c.width,
        ),
        y: clamp(
          c.y - ((event.clientY - d.y) / d.height) * c.height,
          0,
          1 - c.height,
        ),
      },
    });
  };
  const pointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    if (Math.abs(event.clientX - d.x) + Math.abs(event.clientY - d.y) > 3) {
      const c = d.crop;
      onCrop?.(d.id, {
        ...c,
        x: clamp(
          c.x - ((event.clientX - d.x) / d.width) * c.width,
          0,
          1 - c.width,
        ),
        y: clamp(
          c.y - ((event.clientY - d.y) / d.height) * c.height,
          0,
          1 - c.height,
        ),
      });
    }
    drag.current = null;
    setDraft(null);
  };
  const held =
    interactive && transforming
      ? spread.frames.find((f) => f.id === selected)
      : undefined;
  const heldAt = held && ((draft?.id === held.id && draft.rect) || held);
  return (
    <div
      className={`album-canvas ${interactive ? "interactive" : ""} ${paperSize ? "active-paper" : ""}`}
      data-testid={paperSize ? "active-paper" : undefined}
      style={{
        aspectRatio: `${project.pageWidth * 2}/${project.pageHeight}`,
        background: spread.background,
        ...(paperSize
          ? { width: paperSize.width, height: paperSize.height }
          : {}),
      }}
      aria-label={spread.title}
    >
      {spread.side !== "spread" && (
        <div className={`inactive-page ${spread.side}`}>
          <span>
            {spread.side === "opening" ? "Inside cover" : "Back cover"}
            <small>Not exported</small>
          </span>
        </div>
      )}
      {spread.frames.map((f) => {
        const a = project.assets.find((a) => a.id === f.assetId);
        const mine = draft?.id === f.id ? draft : undefined;
        const current = mine
          ? { ...f, ...mine.rect, crop: mine.crop ?? f.crop }
          : f;
        return (
          <div
            key={f.id}
            data-id={f.id}
            className={`photo-frame ${interactive && group?.includes(f.id) ? `selected ${selected !== f.id ? "also" : transforming ? "transforming" : ""}` : ""} ${mine?.rect ? "arranging" : ""}`}
            style={{
              left: `${current.x * 100}%`,
              top: `${current.y * 100}%`,
              width: `${current.width * 100}%`,
              height: `${current.height * 100}%`,
              zIndex: mine?.front ? 5 : undefined,
            }}
            tabIndex={interactive ? 0 : undefined}
            role={interactive ? "button" : undefined}
            aria-pressed={interactive ? !!group?.includes(f.id) : undefined}
            aria-label={a ? `Select ${a.filename}` : "Missing image"}
            onKeyDown={(e) => {
              if (interactive && (e.key === "Enter" || e.key === " ")) {
                e.preventDefault();
                if (e.key === "Enter" && selected === f.id)
                  onTransform?.(transforming ? "" : f.id);
                else onSelect?.(f.id);
              }
            }}
            onClick={(e) =>
              interactive && onSelect?.(f.id, pickFor(e, mac) !== "only")
            }
            onDoubleClick={(e) =>
              interactive && pickFor(e, mac) === "only" && onTransform?.(f.id)
            }
            onMouseDown={(e) => {
              if (!interactive) return;
              // Otherwise WebKit selects text along the way and ends the drag.
              e.preventDefault();
              // That also keeps the focus, and a field would keep the keys.
              e.currentTarget.focus({ preventScroll: true });
            }}
            onPointerDown={(e) => pointerDown(e, f)}
            onPointerMove={pointerMove}
            onPointerUp={pointerUp}
            onPointerCancel={() => {
              drag.current = null;
              setDraft(null);
            }}
          >
            {a ? (
              <CropImage
                asset={a}
                frame={current}
                url={urls[a.version]}
                status={photos[a.version]}
              />
            ) : (
              <div className="missing-image">Missing asset</div>
            )}
          </div>
        );
      })}
      {held && (
        // Above all photos, so that one that lies behind others can be held.
        <div
          className="transform-box"
          data-id={held.id}
          style={{
            left: `${heldAt!.x * 100}%`,
            top: `${heldAt!.y * 100}%`,
            width: `${heldAt!.width * 100}%`,
            height: `${heldAt!.height * 100}%`,
          }}
          onMouseDown={(e) => {
            e.preventDefault();
            // A field would keep the keys.
            (document.activeElement as HTMLElement | null)?.blur();
          }}
          onPointerDown={(e) => pointerDown(e, held)}
          onPointerMove={pointerMove}
          onPointerUp={pointerUp}
          onPointerCancel={() => {
            drag.current = null;
            setDraft(null);
          }}
        >
          {frameEdges.map(([name, x, y]) => (
            <span
              key={name}
              className={`frame-edge ${name}`}
              aria-hidden
              onPointerDown={(e) => startArrange(e, held, { x, y })}
            />
          ))}
        </div>
      )}
      {!spread.frames.length && interactive && (
        <div className="canvas-empty">
          <Images size={30} />
          <span>Your story starts here</span>
          <small>Drag a photo onto the spread</small>
        </div>
      )}
      {draft?.lines?.x !== undefined && (
        <div
          className="snap-line across"
          style={{ left: `${draft.lines.x * 100}%` }}
        />
      )}
      {draft?.lines?.y !== undefined && (
        <div
          className="snap-line down"
          style={{ top: `${draft.lines.y * 100}%` }}
        />
      )}
      {guides && (
        <>
          <div className="fold-guide" />
          <div className="fold-shadow" />
        </>
      )}
    </div>
  );
}
/** A mouse wheel goes up and down only; a row of pictures goes sideways. */
function scrollSideways(e: WheelEvent<HTMLDivElement>) {
  const list = e.currentTarget;
  if (e.shiftKey || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
  if (getComputedStyle(list).overflowY === "hidden")
    list.scrollLeft += e.deltaY;
}
function ModalShell({
  title,
  subtitle,
  children,
  onClose,
  wide = false,
  cover = false,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
  /** Hides everything behind the dialog. */
  cover?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const handle = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "Tab") {
        const els = ref.current?.querySelectorAll<HTMLElement>(
          'button:not(:disabled),input,select,[tabindex="0"]',
        );
        if (!els?.length) return;
        const first = els[0],
          last = els[els.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", handle);
    return () => {
      window.removeEventListener("keydown", handle);
      prev?.focus();
    };
  }, [onClose]);
  return (
    <div
      className={`modal-backdrop ${cover ? "cover" : ""}`}
      onMouseDown={(e) => {
        if (!cover && e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={ref}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`modal ${wide ? "wide" : ""}`}
      >
        <div className="modal-heading">
          <div>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          {buttonIcon(<X size={20} />, "Close dialog", onClose)}
        </div>
        {children}
      </div>
    </div>
  );
}
export default function App() {
  const [snapshot, setSnapshot] = useState<Snapshot>(emptySnapshot),
    [ready, setReady] = useState(false),
    [fatal, setFatal] = useState("");
  const [storedUrls, setUrls] = useState<Record<string, string>>({}),
    [photos, setPhotos] = useState<LinkedPhotos>({}),
    [activeId, setActiveId] = useState(""),
    /** Photos of the open spread; the last one is what the inspector shows. */
    [selectedFrames, setSelectedFrames] = useState<string[]>([]),
    /** The photo that is moved and resized freely; only while it is selected. */
    [transformed, setTransformed] = useState(""),
    [selectedAssets, setSelectedAssets] = useState<string[]>([]),
    /** Several spreads, always with the open one, or none. */
    [selectedSpreads, setSelectedSpreads] = useState<string[]>([]);
  const selectedFrame = selectedFrames.at(-1) ?? "";
  const setSelectedFrame = (id: string) => setSelectedFrames(id ? [id] : []);
  /**
   * What was pressed last, which the keys go by: the Mac app gives the focus to
   * no button.
   */
  const region = useRef<Region | undefined>(undefined);
  /** Where a range of photos starts and ends, and where one of spreads ends. */
  const assetAnchor = useRef(""),
    assetHead = useRef(""),
    spreadHead = useRef("");
  /** Whether a spread was picked, and not only opened; Delete goes by it. */
  const pickedSpread = useRef(false);
  const [view, setView] = useState<View>("editor"),
    [workspace, setWorkspace] = useState<Workspace>(
      () =>
        (localStorage.getItem("foliq-workspace") as Workspace) || "essentials",
    ),
    /** Where Focus returns to, also after a restart. */
    beforeFocus = useRef<Workspace>(
      localStorage.getItem("foliq-before-focus") === "studio"
        ? "studio"
        : "essentials",
    );
  const [theme, setTheme] = useState(
      () => localStorage.getItem("foliq-theme") || "light",
    ),
    [preview, setPreview] = useState(false),
    [guides, setGuides] = useState(true),
    [modal, setModal] = useState<Modal>(null);
  const [savedFile, setSavedFile] = useState<
      (ProjectFile & { id: string }) | null
    >(null),
    [failedId, setFailedId] = useState(""),
    [fileSaving, setFileSaving] = useState(false),
    savingFile = useRef(false),
    stopConverting = useRef(false),
    autosaving = useRef<Promise<boolean>>(Promise.resolve(true)),
    lastFailure = useRef(""),
    [switchTo, setSwitchTo] = useState<Switch>("open"),
    [recovered, setRecovered] = useState(true),
    [guarding, setGuarding] = useState(false),
    closing = useRef(false),
    closeRequest = useRef(() => {}),
    [opening, setOpening] = useState(false);
  const [incoming, setIncoming] = useState<OpenedAlbum | null>(null);
  const [saveState, setSaveState] = useState("Opening local album…"),
    [toast, setToast] = useState(""),
    /** Counts, so that the same message again stays as long as the first. */
    [notices, setNotices] = useState(0),
    [busy, setBusy] = useState(""),
    [filter, setFilter] = useState(""),
    [search, setSearch] = useState("");
  const [proofPpi, setProofPpi] = useState(100),
    [exportScope, setExportScope] = useState<"current" | "all">("all"),
    [exportKind, setExportKind] = useState<"proof" | "print">("proof"),
    [ppiForPrint, setPpiForPrint] = useState(String(printPpi.usual)),
    /** What the photos say about their colors, by version; those never change. */
    [colors, setColors] = useState<Record<string, PhotoColor>>({}),
    [form, setForm] = useState({
      name: "",
      client: "",
      width: 12,
      height: 12,
      safeZone: 0.25,
      targetPpi: 300,
    });
  const [savedTemplates, setSavedTemplates] = useState<
    {
      name: string;
      rects: { x: number; y: number; width: number; height: number }[];
    }[]
  >(() => {
    try {
      return JSON.parse(localStorage.getItem("foliq-templates") || "[]");
    } catch {
      return [];
    }
  });
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [studioInspectorOpen, setStudioInspectorOpen] = useState(true);
  const [retouchSearch, setRetouchSearch] = useState("");
  const [storyDensity, setStoryDensity] = useState(3);
  /** How photos are put into another layout. */
  const [arrangement, setArrangement] = useState<Arrangement>(() =>
    localStorage.getItem("foliq-arrangement") === "order" ? "order" : "fit",
  );
  /** For a spread that got its layout here: the spread it was before. */
  /** The page type that was chosen for a spread with several photos. */
  const [pageChange, setPageChange] = useState<{
    id: string;
    side: "opening" | "closing";
  } | null>(null);
  const layoutBases = useRef(new WeakMap<Spread, Spread>());
  const [layoutFilter, setLayoutFilter] = useState<
    "all" | "bleed" | "favourites"
  >("all");
  /** Photos that wait for an answer, because some are on spreads. */
  const [removal, setRemoval] = useState<{
    ids: string[];
    placed: number;
    changed: number;
    kept: number;
  } | null>(null);
  const [pageContext, setPageContext] = useState<{
    assetId?: string;
    id: string;
    /** The photo below the pointer. */
    frameId?: string;
    x: number;
    y: number;
  } | null>(null);
  const fileMenu = useRef<HTMLDetailsElement>(null),
    library = useRef<HTMLElement>(null);
  const paperFit = usePaperFit(
    (snapshot.project.pageWidth * 2) / snapshot.project.pageHeight,
  );
  const filesInput = useRef<HTMLInputElement>(null),
    portableInput = useRef<HTMLInputElement>(null),
    replaceInput = useRef<HTMLInputElement>(null),
    replaceId = useRef("");
  /** Capture times by asset version, whose bytes never change. */
  const captured = useRef(new Map<string, Captured | null>());
  const pendingBlobs = useRef(new Map<string, Blob>()),
    latest = useRef(snapshot),
    latestPhotos = useRef(photos),
    checking = useRef(false),
    boot = useRef(false),
    savePromise = useRef<Promise<void>>(Promise.resolve()),
    /** Files from Finder are held over the window. */
    [filesOver, setFilesOver] = useState(false),
    dropFiles = useRef<(files?: File[]) => void>(() => {});
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  function queueSave(next: Snapshot, files: Map<string, Blob>) {
    const job = savePromise.current
      .catch(() => {})
      .then(() => saveSnapshot(next, files));
    savePromise.current = job;
    return job;
  }
  async function persist(next: Snapshot) {
    const files = new Map(pendingBlobs.current);
    try {
      await queueSave(next, files);
    } catch (error) {
      setSaveState("Save failed · download a backup");
      throw error;
    }
    for (const [key, value] of files)
      if (pendingBlobs.current.get(key) === value)
        pendingBlobs.current.delete(key);
    if (latest.current === next) setSaveState("All changes saved");
  }
  const project = snapshot.project,
    active =
      project.spreads.find((s) => s.id === activeId) || project.spreads[0];
  const chosenSpreads =
    active && selectedSpreads.includes(active.id)
      ? project.spreads.filter((s) => selectedSpreads.includes(s.id))
      : [];
  /** What Sort and Remove work on. Locked spreads are left as they are. */
  const unlocked = (
    chosenSpreads.length > 1 ? chosenSpreads : active ? [active] : []
  ).filter((s) => !s.locked);
  const sortable = unlocked.filter((s) => s.frames.length);
  const transforming = !!transformed && transformed === selectedFrame;
  useEffect(() => setTransformed(""), [selectedFrame, activeId, preview]);
  // Deleting and Undo can take away what is selected.
  useLayoutEffect(() => {
    const keep = (known: { id: string }[]) => (ids: string[]) => {
      const there = new Set(known.map((k) => k.id));
      return ids.every((id) => there.has(id))
        ? ids
        : ids.filter((id) => there.has(id));
    };
    setSelectedAssets(keep(project.assets));
    setSelectedSpreads(keep(project.spreads));
    setSelectedFrames(keep(active?.frames ?? []));
  }, [project, active?.id]);
  const frame = active?.frames.find((f) => f.id === selectedFrame),
    asset = project.assets.find((a) => a.id === frame?.assetId);
  /** In Essentials Photo settings would cover the others. */
  const single = !!frame && selectedFrames.length === 1;
  // A linked photo is shown only while it is the exact photo that was linked.
  const urls = useMemo(() => {
    const urls = { ...storedUrls };
    for (const [version, status] of Object.entries(photos))
      if (status === "ready") urls[version] = photoUrl(version);
      else delete urls[version];
    return urls;
  }, [storedUrls, photos]);
  const findings = [
      ...preflight(project, new Set(Object.keys(urls)), photos),
      ...project.spreads.flatMap((s) =>
        s.frames.flatMap((f) => {
          const a = project.assets.find((a) => a.id === f.assetId);
          return a
            ? colorFindings(a, colors[a.version], {
                spreadId: s.id,
                frameId: f.id,
              })
            : [];
        }),
      ),
    ],
    errors = findings.filter((f) => f.level === "error"),
    warnings = findings.filter((f) => f.level === "warning"),
    toReview = errors.length + warnings.length;
  const exportSettings = {
    kind: exportKind,
    spreadIds:
      exportScope === "all"
        ? project.spreads.map((s) => s.id)
        : active
          ? [active.id]
          : [],
    ppi: exportKind === "print" ? Number(ppiForPrint) : proofPpi,
  };
  const checkNow = (
    p: Project,
    settings: typeof exportSettings,
    available: string[],
    found: LinkedPhotos,
  ) =>
    checkExport(
      p,
      settings,
      new Set(available),
      found,
      settings.kind === "print"
        ? printFindings(
            p,
            p.spreads.filter((s) => settings.spreadIds.includes(s.id)),
            colors,
            settings.ppi,
          )
        : [],
    );
  // Exactly what the export window shows, and so what the button agrees to.
  const exportCheck =
    modal === "export"
      ? checkNow(project, exportSettings, Object.keys(urls), photos)
      : null;
  /** Photos in the print export whose colors are not known yet. */
  const uncheckedColors =
    modal === "export" && exportKind === "print"
      ? project.assets.filter(
          (a) =>
            !colors[a.version] &&
            urls[a.version] &&
            project.spreads.some(
              (s) =>
                exportSettings.spreadIds.includes(s.id) &&
                s.frames.some((f) => f.assetId === a.id),
            ),
        )
      : [];
  const nextColor = uncheckedColors[0];
  useEffect(() => {
    if (!nextColor) return;
    let current = true;
    void colorOf(nextColor)
      .catch((): PhotoColor => ({
        model: "unknown",
        profile: "",
        problem: "damaged",
      }))
      .then((color) => {
        if (current) setColors((c) => ({ ...c, [nextColor.version]: color }));
      });
    return () => {
      current = false;
    };
  }, [nextColor?.version]);
  /** Usually the start of the file is enough to know. */
  async function colorOf({ version, source }: Asset): Promise<PhotoColor> {
    const start = 1 << 20;
    if (source)
      return readColor(await (await fetch(urls[version])).arrayBuffer());
    const linked = version in latestPhotos.current;
    const read = async (limit?: number) => {
      const blob = linked
        ? await readPhoto(version, limit)
        : (pendingBlobs.current.get(version) ?? (await readOriginal(version)));
      if (!blob) throw new Error("The original is not there.");
      return (limit ? blob.slice(0, limit) : blob).arrayBuffer();
    };
    try {
      const data = await read(start);
      return readColor(data, data.byteLength < start);
    } catch (error) {
      if (!(error instanceof Incomplete)) throw error;
      return readColor(await read());
    }
  }
  const findingGroups = Array.from(
    findings.reduce((groups, f) => {
      // "ppi-…" and the like come once for every photo or spread.
      const reason = f.spreadId ? f.id.split("-")[0] : f.id;
      const group = groups.get(reason) || [];
      group.push(f);
      groups.set(reason, group);
      return groups;
    }, new Map<string, Finding[]>()),
  );
  const used = new Set(
    project.spreads.flatMap((s) => s.frames.map((f) => f.assetId)),
  );
  const notify = (message: string) => {
    setToast(message);
    setNotices((n) => n + 1);
  };
  const file = savedFile?.id === project.id ? savedFile : null;
  // Older projects contain their photos, and every save writes all of them.
  const autosaves = desktop && !!file?.linked && isLinked(project, photos);
  // On desktop only the project file counts as saved, not the recovery copy.
  const [status, statusDetail] = !desktop
    ? [saveState, `${saveState} · Offline ready`]
    : fileSaving
      ? ["Saving…", "Saving the project file"]
      : file?.revision === project.revision
        ? ["Saved", `Saved to ${file.name}`]
        : failedId === project.id
          ? [
              "Save failed",
              "The project file was not saved. Press ⌘S to retry or ⇧⌘S to choose another file.",
            ]
          : saveState.startsWith("Save failed")
            ? [
                "Recovery failed",
                "The recovery copy could not be written. Press ⌘S to save the project to a file.",
              ]
            : autosaves
              ? ["Saving…", `Changes are saved to ${file.name} automatically`]
              : file
                ? [
                    "Unsaved changes",
                    `Changed since the last save to ${file.name}. Press ⌘S to save.`,
                  ]
                : [
                    "Not saved yet",
                    "This project has no file yet. Press ⌘S to choose one.",
                  ];
  function updatePhotos(next: LinkedPhotos) {
    latestPhotos.current = next;
    setPhotos(next);
  }
  /** Looks at the linked files again, because other apps can change them. */
  async function recheckPhotos(): Promise<LinkedPhotos> {
    const known = Object.keys(latestPhotos.current);
    if (!known.length) return latestPhotos.current;
    const found = await checkPhotos(known);
    const next = { ...latestPhotos.current };
    let differs = false;
    for (const version of known)
      if (version in next && next[version] !== (found[version] ?? "missing")) {
        next[version] = found[version] ?? "missing";
        differs = true;
      }
    if (differs) updatePhotos(next);
    return latestPhotos.current;
  }
  const problems = (project: Project, photos: LinkedPhotos) =>
    project.assets.filter((a) => (photos[a.version] ?? "ready") !== "ready")
      .length;
  const needAttention = (count: number) =>
    `${count} ${count === 1 ? "photo is" : "photos are"} missing or changed on disk. See Preflight.`;
  function change(next: Project) {
    const result = revise(latest.current, next);
    latest.current = result;
    setSaveState("Saving changes…");
    setSnapshot(result);
  }
  function changeSpread(next: Spread) {
    change({
      ...project,
      spreads: project.spreads.map((s) => (s.id === next.id ? next : s)),
    });
  }
  function updateCrop(id: string, crop: Crop) {
    if (active)
      changeSpread({
        ...active,
        frames: active.frames.map((f) => (f.id === id ? { ...f, crop } : f)),
      });
  }
  /** Another place or size for a frame of the open spread, by hand. */
  function arrangeFrame(id: string, rect: Rect) {
    const from = active?.frames.find((f) => f.id === id);
    if (!active || !from || active.locked) return;
    const { x, y, width, height } = rect;
    if (
      from.x === x &&
      from.y === y &&
      from.width === width &&
      from.height === height
    )
      return;
    const asset = project.assets.find((a) => a.id === from.assetId);
    const next = asset
      ? placeFrame(from, rect, asset, project).frame
      : { ...from, x, y, width, height };
    // Later frames lie on top, on the screen and in the export.
    const frames = comesForward(active.frames, from, next)
      ? [...active.frames.filter((f) => f !== from), next]
      : active.frames.map((f) => (f === from ? next : f));
    changeSpread({ ...active, custom: true, frames });
  }
  /** One step forward or backward among the photos it overlaps. */
  function stackFrame(id: string, way: 1 | -1) {
    const frames = active && restack(active.frames, id, way);
    if (frames && !active.locked && !preview)
      changeSpread({ ...active, custom: true, frames });
  }
  function navigate(id: string) {
    setActiveId(id);
    setSelectedFrame("");
    setSelectedSpreads([]);
  }
  /** Photos of the library, spreads and the photo on the spread alike. */
  function deselect() {
    setSelectedFrame("");
    setSelectedAssets([]);
    setSelectedSpreads([]);
    pickedSpread.current = false;
    assetAnchor.current = "";
  }
  /** A click on a photo of the library, or a key that goes to it. */
  function selectAsset(id: string, how: ReturnType<typeof pickFor>) {
    const next = pick(
      filteredAssets.map((a) => a.id),
      { ids: selectedAssets, anchor: assetAnchor.current },
      id,
      how,
    );
    assetAnchor.current = next.anchor;
    assetHead.current = id;
    setSelectedAssets(next.ids);
  }
  function selectFrame(id: string, more?: boolean) {
    if (!more) setSelectedFrame(id);
    else
      setSelectedFrames((ids) =>
        ids.includes(id) ? ids.filter((i) => i !== id) : [...ids, id],
      );
  }
  /** A click on a spread of the panel or the storyboard. */
  function clickSpread(id: string, e: ReactMouseEvent) {
    const how = pickFor(e, mac);
    pickedSpread.current = true;
    spreadHead.current = id;
    if (how === "only" || preview) navigate(id);
    else selectSpread(id, how === "range");
  }
  function selectAllSpreads() {
    if (preview || !active) return;
    pickedSpread.current = true;
    setSelectedFrame("");
    if (project.spreads.length > 1)
      setSelectedSpreads(project.spreads.map((s) => s.id));
  }
  const selectedIn = (part: Region) =>
    part === "library"
      ? selectedAssets
      : part === "canvas"
        ? selectedFrames
        : chosenSpreads.length
          ? chosenSpreads.map((s) => s.id)
          : pickedSpread.current && active
            ? [active.id]
            : [];
  /** What a rectangle was drawn around. */
  function selectMarquee(part: Region, ids: string[]) {
    if (part === "library") {
      assetAnchor.current = ids[0] ?? "";
      assetHead.current = ids.at(-1) ?? "";
      setSelectedAssets(ids);
    } else if (part === "canvas") setSelectedFrames(ids);
    else {
      pickedSpread.current = ids.length > 0;
      // One of them has to be open.
      if (ids.length && !ids.includes(active?.id ?? "")) navigate(ids[0]);
      spreadHead.current = ids.at(-1) ?? "";
      if (ids.length) setSelectedFrame("");
      setSelectedSpreads(ids.length > 1 ? ids : []);
    }
  }
  /** The element an arrow key goes to, from the one with this ID. */
  function neighbour(selector: string, id: string, direction: Direction) {
    const all = [...document.querySelectorAll<HTMLElement>(selector)];
    const to = beside(
      all.map((element) => element.getBoundingClientRect()),
      all.findIndex((element) => element.dataset.id === id),
      direction,
    );
    return to === undefined ? undefined : all[to];
  }
  /** ⌘-click adds or removes a spread, ⇧-click selects up to it. */
  function selectSpread(id: string, range: boolean) {
    if (!active) return;
    const ids = project.spreads.map((s) => s.id);
    const chosen = chosenSpreads.length
      ? chosenSpreads.map((s) => s.id)
      : [active.id];
    let open = active.id,
      next: string[];
    if (range) {
      const [from, to] = [ids.indexOf(open), ids.indexOf(id)];
      next = ids.slice(Math.min(from, to), Math.max(from, to) + 1);
    } else if (chosen.includes(id)) {
      next = chosen.filter((s) => s !== id);
      if (!next.length) return;
      if (open === id) open = next[next.length - 1];
    } else {
      next = [...chosen, id];
      open = id;
    }
    if (open !== active.id) navigate(open);
    setSelectedFrame("");
    setSelectedSpreads(next.length > 1 ? next : []);
  }
  function performUndo() {
    const next = undo(latest.current);
    if (next === latest.current) return;
    latest.current = next;
    setSaveState("Saving changes…");
    setSnapshot(next);
  }
  function performRedo() {
    const next = redo(latest.current);
    if (next === latest.current) return;
    latest.current = next;
    setSaveState("Saving changes…");
    setSnapshot(next);
  }
  const toggleFocus = () =>
    setWorkspace(workspace === "focus" ? beforeFocus.current : "focus");
  /** The export that is running, until its file is being saved. */
  const exporting = useRef<AbortController | null>(null);
  const closeModal = useCallback(() => {
    exporting.current?.abort();
    setModal(null);
  }, []);
  const cancelSwitch = useCallback(() => {
    // Leaving mid-save would still switch once the save completes.
    if (!savingFile.current) setModal(null);
  }, []);
  useEffect(() => {
    if (boot.current) return;
    boot.current = true;
    (async () => {
      try {
        const stored = await readSnapshot(),
          p = stored ? null : await demoProject();
        const next = stored || { project: p!, past: [], future: [] };
        const links = desktop
          ? await checkPhotos(
              allAssets(next)
                .filter((a) => !a.source)
                .map((a) => a.version),
              true,
            ).catch(() => ({}))
          : {};
        const loaded = await loadUrls(next, links);
        if (desktop) {
          const { id, revision } = next.project;
          const file = await projectFile(id).catch(() => null);
          // A file newer than this copy must never be overwritten by it.
          if (file && file.revision > revision)
            await releaseProject().catch(() => {});
          else if (file) setSavedFile({ id, ...file });
        }
        latest.current = next;
        setSnapshot(next);
        setUrls(loaded);
        updatePhotos(links);
        const count = problems(next.project, links);
        if (count) notify(needAttention(count));
        setActiveId(
          next.project.spreads[1]?.id || next.project.spreads[0]?.id || "",
        );
        if (desktop && showsAtLaunch()) setModal("projects");
        setReady(true);
        setSaveState(
          stored ? "Recovered from this device" : "Saved on this device",
        );
      } catch (error) {
        setFatal(errorMessage(error));
      }
    })();
  }, []);
  useEffect(() => {
    const close = (e: globalThis.PointerEvent) => {
      if (fileMenu.current && !fileMenu.current.contains(e.target as Node))
        fileMenu.current.removeAttribute("open");
    };
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("foliq-theme", theme);
  }, [theme]);
  useEffect(() => {
    localStorage.setItem("foliq-workspace", workspace);
    if (workspace === "focus") return;
    beforeFocus.current = workspace;
    localStorage.setItem("foliq-before-focus", workspace);
  }, [workspace]);
  useEffect(() => {
    if (!ready) return;
    setSaveState("Saving changes…");
    const timer = setTimeout(() => {
      saveTimer.current = undefined;
      persist(snapshot).catch((error) => notify(errorMessage(error)));
    }, 600);
    saveTimer.current = timer;
    return () => clearTimeout(timer);
  }, [snapshot, ready]);
  // The project file follows the recovery copy, after a pause in the work. A
  // failed save is tried again with the next edit.
  useEffect(() => {
    if (!ready || !autosaves || file.revision === project.revision) return;
    if (busy || modal === "unsaved") return;
    const timer = setTimeout(() => void autosave(), 2000);
    return () => clearTimeout(timer);
  }, [snapshot, photos, savedFile, ready, busy, modal]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 5500);
    return () => clearTimeout(timer);
  }, [toast, notices]);
  useEffect(() => {
    const onBefore = (e: BeforeUnloadEvent) => {
      if (
        saveState === "Saving changes…" ||
        saveState.startsWith("Save failed")
      ) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", onBefore);
    return () => window.removeEventListener("beforeunload", onBefore);
  }, [saveState]);
  // An untouched project without a file is complete in the recovery copy.
  const unsaved = file
    ? file.revision !== project.revision
    : snapshot.past.length > 0 || snapshot.future.length > 0;
  const holdClose =
    guarding && ready && (unsaved || saveState === "Saving changes…");
  useEffect(() => {
    closeRequest.current = () => void requestClose();
  });
  useEffect(() => {
    if (!desktop) return;
    let stop = () => {},
      active = true;
    onCloseRequested(() => closeRequest.current())
      .then((unlisten) => {
        if (!active) return unlisten();
        stop = unlisten;
        setGuarding(true);
      })
      .catch(() => {});
    return () => {
      active = false;
      stop();
    };
  }, []);
  useEffect(() => {
    if (!desktop || !ready) return;
    // Photos are usually retouched or moved while another app is in front.
    const onFocus = () => {
      if (checking.current) return;
      checking.current = true;
      const { project } = latest.current;
      const before = problems(project, latestPhotos.current);
      recheckPhotos()
        .then((photos) => {
          const count = problems(latest.current.project, photos);
          if (count > before) notify(needAttention(count));
        })
        .catch(() => {})
        .finally(() => (checking.current = false));
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [ready]);
  useEffect(() => {
    if (desktop) void reportUnsaved(holdClose).catch(() => {});
  }, [holdClose]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const command =
        desktop && (e.metaKey || e.ctrlKey) ? e.key.toLowerCase() : "";
      if (command === "s" || (/^[no]$/.test(command) && !e.shiftKey)) {
        e.preventDefault();
        if (busy || e.repeat) return;
        if (modal && !(modal === "projects" && command !== "s")) return;
        if (command === "s") void saveToFile(e.shiftKey ? "saveAs" : "save");
        else void requestSwitch(command === "n" ? "new" : "open");
        return;
      }
      if (
        (e.metaKey || e.ctrlKey) &&
        !e.shiftKey &&
        !e.altKey &&
        e.key.toLowerCase() === "d"
      ) {
        // Never the browser's bookmark dialog.
        e.preventDefault();
        if (
          (view === "editor" || view === "storyboard") &&
          !preview &&
          !modal &&
          !pageContext &&
          !busy &&
          !target.closest('[role="menu"]')
        )
          deselect();
        return;
      }
      if (
        modal ||
        pageContext ||
        busy ||
        target.closest(
          // A slider keeps the focus after use, and Escape means nothing to it.
          `input${e.key === "Escape" ? ':not([type="range"])' : ""},textarea,select,[contenteditable="true"],[role="dialog"],[role="menu"],summary`,
        )
      )
        return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (!preview) {
          e.shiftKey ? performRedo() : performUndo();
        }
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void backup();
        return;
      }
      if (view === "storyboard") storyKey(e, target);
      if (view !== "editor") return;
      const inLibrary = !!library.current?.contains(target);
      // The header keeps the focus after its controls are used, for example the
      // workspace menu. In Safari and the Mac app that is mostly the body.
      const nowhere =
        target === document.body || !!target.closest(".app-header");
      const forLibrary = inLibrary || nowhere;
      const forSpreads =
        !!target.closest(".filmstrip") ||
        (nowhere && region.current === "spreads");
      const forCanvas =
        !!target.closest(".canvas-stage") ||
        (nowhere && region.current === "canvas");
      if (
        (e.metaKey || e.ctrlKey) &&
        !e.shiftKey &&
        !e.altKey &&
        e.key.toLowerCase() === "a"
      ) {
        const panel = document.querySelector(".filmstrip");
        if (forSpreads && panel?.getClientRects().length) {
          e.preventDefault();
          selectAllSpreads();
          return;
        }
        if (forCanvas) {
          e.preventDefault();
          if (!preview && active && !active.locked)
            setSelectedFrames(active.frames.map((f) => f.id));
          return;
        }
        // A workspace can hide the library; never select what cannot be seen.
        if (!forLibrary || !library.current?.getClientRects().length) return;
        e.preventDefault();
        setSelectedAssets(filteredAssets.map((a) => a.id));
        assetAnchor.current = filteredAssets[0]?.id ?? "";
        assetHead.current = filteredAssets.at(-1)?.id ?? "";
        return;
      }
      if (e.key === "Delete" || e.key === "Backspace") {
        if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || preview) return;
        if (forSpreads) {
          e.preventDefault();
          if (pickedSpread.current) removeSpreads();
          return;
        }
        if (inLibrary || (nowhere && region.current === "library")) {
          e.preventDefault();
          removeShown();
          return;
        }
        if (!frame) return;
        // Only the canvas; a selected frame is not what the other panels show.
        if (!target.closest(".canvas-stage") && !nowhere) return;
        // Keyboard focus can be on another frame than the selected one.
        const focused = target.closest(".photo-frame");
        if (focused && !focused.classList.contains("selected")) return;
        e.preventDefault();
        removeFrames(selectedFrames);
        return;
      }
      const direction = (
        {
          ArrowLeft: "left",
          ArrowRight: "right",
          ArrowUp: "up",
          ArrowDown: "down",
        } as const
      )[e.key];
      // From one photo of the library to another, once one is selected.
      if (
        direction &&
        !e.altKey &&
        !e.metaKey &&
        !e.ctrlKey &&
        !preview &&
        (inLibrary || (nowhere && region.current === "library")) &&
        library.current?.getClientRects().length
      ) {
        const shown = filteredAssets.filter((a) =>
          selectedAssets.includes(a.id),
        );
        if (shown.length) {
          e.preventDefault();
          const from =
            shown.find((a) => a.id === assetHead.current) ?? shown[0];
          const next = neighbour(".asset-tile", from.id, direction);
          if (!next) return;
          selectAsset(next.dataset.id!, e.shiftKey ? "range" : "only");
          next.focus();
          return;
        }
      }
      // With Shift the spread moves, not the photo. Only after using the panel.
      if (direction && e.altKey && e.shiftKey && !e.metaKey && !e.ctrlKey) {
        if (preview) return;
        if (region.current !== "spreads") {
          if (!frame || !active || active.locked) return;
          e.preventDefault();
          if (selectedFrames.length > 1) {
            notify("Select one photo to move it with the keys.");
            return;
          }
          // A twentieth of an inch, without lining up.
          const by = {
            x: { left: -1, right: 1, up: 0, down: 0 }[direction],
            y: { left: 0, right: 0, up: -1, down: 1 }[direction],
          };
          arrangeFrame(
            frame.id,
            moveRect(
              frame,
              {
                x: (by.x * 0.05) / (project.pageWidth * 2),
                y: (by.y * 0.05) / project.pageHeight,
              },
              [],
              active.side,
              project,
            ).rect,
          );
          return;
        }
        e.preventDefault();
        nudgeSpreads(direction === "left" || direction === "up" ? -1 : 1);
        return;
      }
      if (direction && e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
        if (preview || !active) return;
        if (frame) e.preventDefault();
        if (e.repeat) return;
        if (active.locked)
          notify("This spread is locked. Unlock it to move photos.");
        else if (selectedFrames.length > 1)
          notify("Select one photo to swap it with the keys.");
        else if (!frame) {
          if (active.frames.length > 1)
            notify(
              `Click a photo on the spread first. Then ${mac ? "⌥" : "Alt"} and an arrow key swap it with the one beside it.`,
            );
        } else {
          const other = photoBeside(
            active.frames,
            frame.id,
            direction,
            project,
          );
          if (other) swapWith(frame.id, other);
          else notify("There is no photo on that side to swap with.");
        }
        return;
      }
      // The keys below are plain keys; combinations belong to the system.
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        const i = project.spreads.findIndex((s) => s.id === active?.id);
        const next =
          project.spreads[
            clamp(
              i + (e.key === "ArrowRight" ? 1 : -1),
              0,
              project.spreads.length - 1,
            )
          ];
        if (next) navigate(next.id);
      }
      if (
        !preview &&
        active &&
        (e.key === "ArrowUp" || e.key === "ArrowDown")
      ) {
        e.preventDefault();
        changeLayout(e.key === "ArrowDown" ? 1 : -1);
      }
      if (
        e.key === "Tab" &&
        !e.shiftKey &&
        (target.closest(".canvas-stage") || target === document.body)
      ) {
        e.preventDefault();
        if (!e.repeat) toggleFocus();
      }
      if (e.key === "Escape") {
        if (preview) {
          setSelectedFrame("");
          setPreview(false);
        } else if (transforming) setTransformed("");
        else deselect();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  useEffect(() => {
    if ((view !== "editor" && view !== "storyboard") || preview) return;
    let start: { x: number; y: number } | null = null;
    const down = (e: globalThis.PointerEvent) => {
      // The click that closes a menu does only that.
      start =
        !menuIsOpen() && isEmptyArea(e.target)
          ? { x: e.clientX, y: e.clientY }
          : null;
    };
    const click = (e: MouseEvent) => {
      const from = start;
      start = null;
      if (!from || !isEmptyArea(e.target)) return;
      if (e.metaKey || e.ctrlKey || e.shiftKey) return;
      // Dragging, for example a scroll bar, is not a click.
      if (Math.hypot(e.clientX - from.x, e.clientY - from.y) > 4) return;
      deselect();
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("click", click);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("click", click);
    };
  }, [view, preview]);
  useEffect(() => {
    const pointer = (e: globalThis.PointerEvent) => {
      const target = e.target as Element;
      // These are used on what is already selected.
      if (
        target.closest(
          ".app-header,.layout-bar,.toast,.context-backdrop,.modal-backdrop",
        )
      )
        return;
      region.current = target.closest(".asset-panel")
        ? "library"
        : target.closest(".filmstrip")
          ? target.closest(".text-button,.add-spread-tile")
            ? undefined
            : "spreads"
          : target.closest(".canvas-stage,.inspector")
            ? "canvas"
            : target.closest(".content-view")
              ? "storyboard"
              : undefined;
    };
    // Photos on the spread keep the event to themselves, so listen first.
    window.addEventListener("pointerdown", pointer, true);
    return () => window.removeEventListener("pointerdown", pointer, true);
  }, []);
  /**
   * New desktop projects link to the chosen files. Projects that already contain
   * their originals, and the web demo, store a copy instead.
   */
  function choosePhotoFiles(replaced?: Asset) {
    if (desktop && isLinked(latest.current.project, latestPhotos.current)) {
      void importLinked(replaced);
      return;
    }
    replaceId.current = replaced?.id ?? "";
    (replaced ? replaceInput : filesInput).current?.click();
  }
  async function importLinked(replaced?: Asset) {
    replaceId.current = replaced?.id ?? "";
    setBusy("Choosing photos…");
    setOpening(true);
    try {
      const photos = await recheckPhotos();
      // A retouched file is already in its place, so there is nothing to choose.
      const jobs =
        replaced && photos[replaced.version] === "changed"
          ? [() => refreshPhoto(replaced.version)]
          : (await choosePhotos(!replaced)).map((_, i) => () => linkPhoto(i));
      if (jobs.length) await importPhotos(jobs, !!replaced);
    } catch (error) {
      notify(errorMessage(error));
    } finally {
      setBusy("");
      setOpening(false);
    }
  }
  /** Photos or folders dropped on the window go to the library. */
  async function importDropped(files?: File[]) {
    setFilesOver(false);
    if (!ready) return;
    if (busy || opening || modal) {
      notify(
        busy
          ? "Foliq is still working. Drop the photos again when it has finished."
          : "Close this window first, then drop the photos again.",
      );
      return;
    }
    if (files) {
      await importPhotos(
        files.map((file) => () => importImage(file)),
        false,
      );
      return;
    }
    setBusy("Looking for photos…");
    setOpening(true);
    try {
      const { names, refused } = await takeDropped();
      const linked = isLinked(latest.current.project, latestPhotos.current);
      if (names.length)
        await importPhotos(
          names.map(
            (name, i) => () => (linked ? linkPhoto(i) : copyPhoto(i, name)),
          ),
          false,
          refused,
        );
      else
        notify(
          refused.length
            ? `${refused[0]} is no photo that Foliq can use. Drop JPEG, PNG or WebP files, or a folder with them.`
            : "There are no JPEG, PNG or WebP photos in that folder.",
        );
    } catch (error) {
      notify(errorMessage(error));
    } finally {
      setBusy("");
      setOpening(false);
    }
  }
  async function importFiles(files: FileList | null, replace = false) {
    if (!files?.length) return;
    const chosen = replace ? [files[0]] : Array.from(files);
    await importPhotos(
      chosen.map((file) => () => importImage(file)),
      replace,
    );
    if (filesInput.current) filesInput.current.value = "";
    if (replaceInput.current) replaceInput.current.value = "";
  }
  async function importPhotos(
    jobs: (() => Promise<Imported>)[],
    replace: boolean,
    /** Names of what was dropped along with them and is no photo. */
    refused: string[] = [],
  ) {
    setBusy(replace ? "Refreshing original…" : "Importing photos…");
    const imported: Imported[] = [],
      failed: string[] = [];
    for (const [i, job] of jobs.entries()) {
      try {
        imported.push(await job());
        setBusy(`Importing ${i + 1} of ${jobs.length}…`);
      } catch (error) {
        failed.push(errorMessage(error));
      }
    }
    const linked = imported.filter((item) => !item.blob);
    if (linked.length) {
      await rememberPhotos();
      updatePhotos({
        ...latestPhotos.current,
        ...Object.fromEntries(
          linked.map((item) => [item.asset.version, "ready" as const]),
        ),
      });
    }
    if (imported.length) {
      const urlChanges: Record<string, string> = {};
      for (const item of imported)
        if (item.blob) {
          pendingBlobs.current.set(item.asset.version, item.blob);
          urlChanges[item.asset.version] = item.url;
        }
      setUrls((prev) => ({ ...prev, ...urlChanges }));
      const current = latest.current.project;
      if (replace) {
        const original = current.assets.find((a) => a.id === replaceId.current),
          item = imported[0];
        if (original) {
          const changed =
            Math.abs(
              original.width / original.height -
                item.asset.width / item.asset.height,
            ) > 0.001;
          const updated = {
            ...item.asset,
            id: original.id,
            review: changed,
            // Refreshed in place, so the folder it was imported from still applies.
            ...(item.asset.filename === original.filename && !item.blob
              ? { path: original.path }
              : {}),
          };
          let next = {
            ...current,
            assets: current.assets.map((a) =>
              a.id === original.id ? updated : a,
            ),
          };
          if (changed)
            next = {
              ...next,
              spreads: next.spreads.map((s) => ({
                ...s,
                frames: s.frames.map((f) =>
                  f.assetId === original.id
                    ? { ...f, crop: fitCrop(updated, f, next) }
                    : f,
                ),
              })),
            };
          change(next);
          notify(
            changed
              ? "Proportions changed. Review every affected crop in Preflight."
              : "Original refreshed. All existing crops preserved.",
          );
        }
      } else {
        change({
          ...current,
          assets: [...current.assets, ...imported.map((i) => i.asset)],
        });
        setSelectedAssets(imported.map((i) => i.asset.id));
        notify(
          `${imported.length} ${imported.length === 1 ? "photo" : "photos"} imported${failed.length ? `; ${failed.length} failed` : ""}${refused.length ? `; ${refused.length} skipped, such as ${refused[0]}` : ""}.`,
        );
      }
    }
    if (failed.length) notify(failed.slice(0, 2).join(" "));
    setBusy("");
  }
  async function openPortable(file: File | undefined) {
    if (!file) return;
    setBusy("Opening portable album…");
    setOpening(true);
    try {
      const parsed = await parsePortable(file);
      const { project: current, past, future } = latest.current;
      if (current.assets.length || past.length || future.length) {
        setIncoming(parsed);
        setModal("replace");
      } else await replaceAlbum(parsed);
    } catch (error) {
      notify(errorMessage(error));
    } finally {
      setBusy("");
      setOpening(false);
      if (portableInput.current) portableInput.current.value = "";
    }
  }
  // Desktop: unsaved work is settled first, then the file is chosen and checked.
  async function requestSwitch(to: Exclude<Switch, "quit">) {
    const { project, past, future } = latest.current;
    const untouched = !project.assets.length && !past.length && !future.length;
    if (file?.revision === project.revision || untouched) {
      continueSwitch(to);
      return;
    }
    if (autosaves) {
      setBusy("Saving project…");
      const saved = await autosave();
      setBusy("");
      if (saved) {
        continueSwitch(to);
        return;
      }
    }
    setSwitchTo(to);
    setModal("unsaved");
  }
  async function requestClose() {
    if (closing.current || (modal === "unsaved" && switchTo === "quit")) return;
    if (busy) {
      notify("Foliq is still working. Quit again when it has finished.");
      return;
    }
    closing.current = true;
    clearTimeout(saveTimer.current);
    const safe = await persist(latest.current).then(
      () => true,
      () => false,
    );
    const saved = !unsaved || (autosaves && (await autosave()));
    closing.current = false;
    if (saved && (safe || file)) {
      continueSwitch("quit");
      return;
    }
    setRecovered(safe);
    setSwitchTo("quit");
    setModal("unsaved");
  }
  function continueSwitch(to: Switch) {
    // The project list stays until another project is really open.
    if (modal !== "projects") setModal(null);
    if (to === "quit") {
      void quitApp().catch((error) => notify(errorMessage(error)));
      return;
    }
    if (to === "new") openForm("new");
    else void openProject(to === "open" ? undefined : to);
  }
  async function openProject(recent?: RecentProject) {
    setBusy("Opening project…");
    setOpening(true);
    try {
      const chosen = await openProjectFile(recent);
      if (chosen instanceof File)
        await replaceAlbum(await parsePortable(chosen));
      else if (chosen) {
        const project = validateProject(chosen.project);
        await replaceAlbum({
          project,
          photos: chosen.photos,
          blobs: new Map(),
          urls: await loadUrls(
            { project, past: [], future: [] },
            chosen.photos,
          ),
        });
      }
    } catch (error) {
      notify(errorMessage(error));
    } finally {
      setBusy("");
      setOpening(false);
    }
  }
  function keepCurrentAlbum() {
    if (incoming) Object.values(incoming.urls).forEach(URL.revokeObjectURL);
    setIncoming(null);
    closeModal();
  }
  async function replaceAlbum(parsed: OpenedAlbum) {
    setIncoming(null);
    // The project list hides the current album until the new one is there.
    if (modal !== "projects") closeModal();
    setBusy(desktop ? "Opening project…" : "Opening portable album…");
    setOpening(true);
    const { id, revision } = parsed.project;
    try {
      await autosaving.current;
      const next = { project: parsed.project, past: [], future: [] };
      // Copies of one album share an ID. If this is interrupted, the opened copy
      // must not be able to save over the current file.
      if (desktop && (await projectFile(id))) {
        await releaseProject();
        setSavedFile(null);
      }
      clearTimeout(saveTimer.current);
      try {
        await queueSave(next, parsed.blobs);
      } catch (error) {
        // The current album stays open, so its pending edits still need saving.
        void persist(latest.current).catch(() => {});
        throw error;
      }
      // From here on nothing can fail, so the new photos can take over.
      const adopted = desktop
        ? await adoptProject(id, revision).catch(() => null)
        : null;
      pendingBlobs.current.clear();
      latest.current = next;
      setSnapshot(next);
      setUrls(parsed.urls);
      updatePhotos(parsed.photos ?? {});
      setSelectedAssets([]);
      navigate(parsed.project.spreads[0]?.id || "");
      setView("editor");
      closeModal();
      if (!desktop) {
        notify("Portable album opened. The source file was not modified.");
        return;
      }
      setFailedId("");
      const count = problems(next.project, parsed.photos ?? {});
      setSavedFile(adopted && { id, ...adopted });
      notify(
        adopted
          ? `Opened ${adopted.name}.${count ? ` ${needAttention(count)}` : ""}`
          : "Project opened. Foliq will ask where to save it.",
      );
    } catch (error) {
      notify(errorMessage(error));
    } finally {
      setBusy("");
      setOpening(false);
    }
  }
  /**
   * Writes a linked project to its own file without interrupting the work.
   * Resolves to true only when the current project is on disk.
   */
  function autosave(): Promise<boolean> {
    const job = autosaving.current.then(async () => {
      const current = latest.current;
      const { id, revision } = current.project;
      if (
        savingFile.current ||
        !isLinked(current.project, latestPhotos.current)
      )
        return false;
      setFileSaving(true);
      try {
        // Keep the recovery copy at least as new as the file.
        clearTimeout(saveTimer.current);
        await persist(current).catch(() => {});
        const result = await saveProject(
          current.project,
          new Blob([JSON.stringify(current.project)]),
          "auto",
          "linked",
        );
        if (result.status === "cancelled") return false;
        setSavedFile({ id, name: result.name, revision, linked: true });
        setFailedId("");
        lastFailure.current = "";
        return latest.current.project.revision === revision;
      } catch (error) {
        const message = errorMessage(error);
        setFailedId(id);
        // Once is enough; the header keeps showing that saving fails.
        if (message !== lastFailure.current) notify(message);
        lastFailure.current = message;
        return false;
      } finally {
        setFileSaving(false);
      }
    });
    autosaving.current = job;
    return job;
  }
  /** Resolves to true only when the current project is on disk. */
  async function saveToFile(mode: SaveMode): Promise<boolean> {
    if (savingFile.current) return false;
    savingFile.current = true;
    setBusy("Saving project…");
    try {
      await autosaving.current;
      setFileSaving(true);
      // Keep the recovery copy at least as new as the file.
      clearTimeout(saveTimer.current);
      await persist(latest.current).catch(() => {});
      const current = latest.current.project;
      const linked = isLinked(current, latestPhotos.current);
      const result = await saveProject(
        current,
        linked
          ? new Blob([JSON.stringify(current)])
          : await portableBlob(current, new Map(pendingBlobs.current)),
        mode,
        linked ? "linked" : "portable",
      );
      if (result.status === "cancelled") return false;
      setSavedFile({
        id: current.id,
        name: result.name,
        revision: result.revision,
        linked,
      });
      setFailedId("");
      lastFailure.current = "";
      notify(`Saved to ${result.name}.`);
      return latest.current.project.revision === result.revision;
    } catch (error) {
      setFailedId(latest.current.project.id);
      notify(errorMessage(error));
      return false;
    } finally {
      savingFile.current = false;
      setFileSaving(false);
      setBusy("");
    }
  }
  async function convert() {
    if (savingFile.current) return;
    savingFile.current = true;
    stopConverting.current = false;
    setBusy("Choose where to save…");
    try {
      const result = await convertProject(
        latest.current,
        latestPhotos.current,
        async (version) =>
          pendingBlobs.current.get(version) ?? readOriginal(version),
        (done, total) =>
          setBusy(
            done < total
              ? `Copying photo ${done + 1} of ${total}…`
              : "Saving project…",
          ),
        () => stopConverting.current,
      );
      if (!result) return;
      const { snapshot, photos, file, folder } = result;
      latest.current = snapshot;
      setSnapshot(snapshot);
      updatePhotos(photos);
      setSavedFile({
        id: snapshot.project.id,
        name: file.name,
        revision: file.revision,
        linked: true,
      });
      setFailedId("");
      setModal(null);
      // The links must be there before the recovery copy relies on them.
      await rememberPhotos();
      await persist(snapshot);
      notify(`Saved to ${file.name}. Its photos are in “${folder}”.`);
    } catch (error) {
      notify(errorMessage(error));
    } finally {
      savingFile.current = false;
      setBusy("");
    }
  }
  async function backup() {
    setBusy("Preparing portable backup…");
    try {
      await savePromise.current.catch(() => {});
      const result = await saveFile(
        await portableBlob(
          latest.current.project,
          new Map(pendingBlobs.current),
          (version) =>
            version in latestPhotos.current ? readPhoto(version) : undefined,
        ),
        `${project.name.replace(/[^a-z0-9 -]/gi, "") || "album"}.foliq`,
      );
      if (result !== "cancelled")
        notify(`Portable backup ${result}, including originals.`);
    } catch (error) {
      notify(errorMessage(error));
    } finally {
      setBusy("");
    }
  }
  function changeLayout(delta: number) {
    if (!active || active.locked || preview) return;
    if (!layoutOptions.length) return;
    const index = layoutOptions.findIndex(
      (option) => option.key === activeGeometry,
    );
    // The first step forward goes to the best layout, not to the one after
    // whatever the spread has now. From there it goes through all of them.
    const first = delta > 0 && index && !layoutBases.current.has(active);
    applyLayout(
      layoutOptions[
        first
          ? 0
          : (Math.max(index, 0) + delta + layoutOptions.length) %
            layoutOptions.length
      ].spread,
    );
  }
  /**
   * Takes placements off the open spread, which gets a new layout for the
   * others. The photos stay in the library.
   */
  function removeFrames(ids: string[]) {
    if (!active || active.locked || preview) return;
    const removed = keepPhotos(
      active,
      project,
      (f) => !ids.includes(f.id),
      arrangement,
    );
    if (!removed) return;
    if (removed.base) layoutBases.current.set(removed.spread, removed.base);
    changeSpread(removed.spread);
    setSelectedFrame("");
  }
  function dropAsset(assetId: string, frameId?: string) {
    if (!active || active.locked || preview) return;
    const a = project.assets.find((a) => a.id === assetId);
    if (!a) return;
    if (frameId) {
      changeSpread({
        ...active,
        frames: active.frames.map((f) =>
          f.id === frameId
            ? pinFrame({ ...f, assetId, crop: fitCrop(a, f, project) }, true)
            : f,
        ),
      });
      return;
    }
    addPhotos([assetId]);
  }
  /** A photo that is dragged takes the other selected ones along. */
  function dropOnSpread(assetId: string, spread = active, frameId?: string) {
    const ids = selectedAssets.includes(assetId) ? selectedAssets : [assetId];
    if (frameId && ids.length === 1) dropAsset(assetId, frameId);
    else addPhotos(ids, spread);
  }
  const assetById = (id?: string) => project.assets.find((a) => a.id === id);
  const frameById = (id?: string) => active?.frames.find((f) => f.id === id);
  const misfitMessage =
    "This photo’s shape does not suit that frame, so nothing changed. Hold Control while you drop it to place it anyway.";
  const photoDrag = usePhotoDrag(
    (id, place, misfit) => {
      if (misfit) notify(misfitMessage);
      else if (place)
        dropOnSpread(
          id,
          project.spreads.find((s) => s.id === place.spreadId) ?? active,
          place.frameId,
        );
    },
    (x, y, id) => {
      const target = placeAt(x, y);
      const frame = frameById(target?.place.frameId),
        photo = assetById(id);
      // Several photos are added to the spread instead of replacing this one.
      const several = selectedAssets.includes(id) && selectedAssets.length > 1;
      if (!target || !frame || !photo || several) return target;
      const misfit = !suitsFrame(
        photo,
        frame,
        assetById(frame.assetId),
        project,
      );
      return { ...target, misfit };
    },
  );
  /** The spread of a placed photo; while it is dragged another can be open. */
  const spreadOf = (id: string) =>
    project.spreads.find((s) => s.frames.some((f) => f.id === id));
  /**
   * A photo changes places with one of the open spread, as one step. While it is
   * dragged it can come from another spread.
   */
  function swapWith(id: string, other: string) {
    if (!active || preview) return;
    if (active.locked) {
      notify("This spread is locked. Unlock it to move photos.");
      return;
    }
    const source = spreadOf(id);
    const across = source && source.id !== active.id;
    const swapped = across
      ? swapAcross(project, id, other)
      : swapPhotos(active, project, id, other);
    if (!swapped) return;
    if ("spreads" in swapped) change({ ...project, spreads: swapped.spreads });
    else changeSpread(swapped.spread);
    notify(
      `Photos swapped${across ? ` with spread ${spreadNumber(source.id)}` : ""}.${
        swapped.reshaped
          ? " Check their crops, because the frames have another shape."
          : ""
      }`,
    );
  }
  const spreadNumber = (id: string) =>
    String(project.spreads.findIndex((s) => s.id === id) + 1).padStart(2, "0");
  /** Moves photos to another spread, as one step. Says whether it did. */
  function moveToSpread(ids: string[], targetId: string) {
    const source = spreadOf(ids[0]),
      target = project.spreads.find((s) => s.id === targetId);
    if (!source || preview || !target || target === source) return false;
    const refused = refusal(target, ids.length);
    if (source.locked || refused) {
      const room = 8 - target.frames.length;
      notify(
        source.locked
          ? "This spread is locked. Unlock it to move photos."
          : refused === "locked"
            ? `Spread ${spreadNumber(targetId)} is locked. Unlock it to move photos there.`
            : room > 0
              ? `Spread ${spreadNumber(targetId)} has room for ${room} more photo${room > 1 ? "s" : ""}, not for ${ids.length}. Nothing was moved.`
              : `Spread ${spreadNumber(targetId)} is full. A spread holds up to 8 photos.`,
      );
      return false;
    }
    const moved = movePhotos(project, ids, targetId, arrangement);
    if (!moved) return false;
    for (const [spread, base] of moved.bases)
      layoutBases.current.set(spread, base);
    change({ ...project, spreads: moved.spreads });
    const several = ids.length > 1;
    notify(
      `${several ? `${ids.length} photos` : "Photo"} moved to spread ${spreadNumber(targetId)}.${
        source.frames.length > ids.length
          ? ""
          : source.id === active?.id
            ? " This spread is empty now."
            : ` Spread ${spreadNumber(source.id)} is empty now.`
      } One undo brings ${several ? "them" : "it"} back.`,
    );
    return true;
  }
  /** The photos that are dragged; another spread has no selection. */
  const carried = useRef<string[]>([]);
  /** Opens the spread again that a dragged photo was taken from. */
  function backToSpread(id: string) {
    const source = spreadOf(id);
    if (!source || source.id === active?.id) return;
    navigate(source.id);
    // Several photos are still selected then, to try again.
    if (carried.current.length > 1) setSelectedFrames(carried.current);
  }
  const placedDrag = usePhotoDrag(
    (id, place, misfit) => {
      const away = spreadOf(id)?.id !== active?.id;
      if (!misfit && place?.frameId) return swapWith(id, place.frameId);
      if (
        !misfit &&
        place?.spreadId &&
        moveToSpread(carried.current, place.spreadId) &&
        place.spreadId === active?.id
      )
        return;
      // Only a photo that came to the open spread keeps it open.
      backToSpread(id);
      if (misfit)
        notify(
          "These photos do not suit each other’s frames, so nothing changed. Hold Control while you drop to swap them anyway.",
        );
      else if (away && active?.locked && !place)
        notify(
          `Spread ${spreadNumber(active.id)} is locked. Unlock it to move photos there.`,
        );
      else if (!place)
        notify(
          carried.current.length > 1
            ? "Drop the photos on another spread, or hold them beside this one to open the next."
            : "Drop a photo on another photo to swap them, or hold it beside the spread to open the next one. Double-click it to move it freely.",
        );
    },
    (x, y, id) => {
      const target = placeAt(x, y);
      if (!target) return;
      const source = spreadOf(id);
      const several = carried.current.length > 1;
      // Several photos go on the spread; they swap with none.
      if (several && target.place.frameId)
        target.element = target.element.closest(".album-canvas")!;
      const frameId = several ? undefined : target.place.frameId;
      // Beside the photos of another spread that was opened during the drag.
      const spreadId =
        target.place.spreadId ??
        (frameId || source?.id === active?.id ? undefined : active?.id);
      if (!frameId && !spreadId) return;
      const spread = project.spreads.find((s) => s.id === spreadId);
      const refused =
        frameId === id ||
        spreadId === source?.id ||
        (!!spread && !!refusal(spread, carried.current.length));
      const from = source?.frames.find((f) => f.id === id),
        to = frameById(frameId);
      const one = assetById(from?.assetId),
        other = assetById(to?.assetId);
      // Both photos get another frame.
      const misfit =
        !refused &&
        !!(from && to && one && other) &&
        !(
          suitsFrame(one, to, other, project) &&
          suitsFrame(other, from, one, project)
        );
      return { ...target, place: { frameId, spreadId }, refused, misfit };
    },
    { turn: moveSpread, back: backToSpread },
  );
  /** A spread that is dragged takes the other chosen ones along. */
  const spreadsWith = (id: string) => {
    const chosen = chosenSpreads.map((s) => s.id);
    return chosen.length > 1 && chosen.includes(id) ? chosen : [id];
  };
  const movedSpreads = (id: string, target?: string, after?: boolean) =>
    moveItems(
      project.spreads,
      spreadsWith(id),
      after
        ? project.spreads[project.spreads.findIndex((s) => s.id === target) + 1]
            ?.id
        : target,
    );
  const dropSpread = (id: string, place?: DropPlace) => {
    const spreads =
      place?.spreadId && movedSpreads(id, place.spreadId, place.after);
    if (spreads) change({ ...project, spreads });
  };
  const gapFor = (find: typeof gapAt) => (x: number, y: number, id: string) => {
    const gap = find(x, y);
    if (!gap) return;
    const { spreadId, after } = gap.place;
    return { ...gap, refused: !movedSpreads(id, spreadId, after) };
  };
  // The panel and the storyboard put spreads in order in the same way.
  const spreadDrag = usePhotoDrag(dropSpread, gapFor(gapAt));
  const cardDrag = usePhotoDrag(dropSpread, gapFor(cardGapAt));
  const takeCard = (e: PointerEvent, spread: Spread) => {
    // With these keys a press selects or asks for the menu.
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
    cardDrag.start(e, {
      id: spread.id,
      count: spreadsWith(spread.id).length,
      content: (
        <AlbumCanvas
          project={project}
          spread={spread}
          urls={urls}
          photos={photos}
        />
      ),
    });
  };
  function openCard(id: string) {
    navigate(id);
    setView("editor");
  }
  /** The keys of the storyboard. */
  function storyKey(e: KeyboardEvent, target: HTMLElement) {
    const card = target.closest<HTMLElement>(".story-card")?.dataset.id;
    // A button of a card keeps Enter and the like for itself.
    if (target.closest(".story-card-info")) return;
    const nowhere = target === document.body || !!target.closest(".app-header");
    if (!card && !nowhere) return;
    if (
      (e.metaKey || e.ctrlKey) &&
      !e.shiftKey &&
      !e.altKey &&
      e.key.toLowerCase() === "a"
    ) {
      e.preventDefault();
      selectAllSpreads();
      return;
    }
    if (
      e.altKey &&
      e.shiftKey &&
      !e.metaKey &&
      !e.ctrlKey &&
      pickedSpread.current &&
      (e.key === "ArrowLeft" || e.key === "ArrowRight")
    ) {
      e.preventDefault();
      nudgeSpreads(e.key === "ArrowLeft" ? -1 : 1);
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey || !active) return;
    if (e.key === "Escape") return deselect();
    if (!card && region.current !== "storyboard") return;
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      if (!e.repeat && pickedSpread.current) removeSpreads();
      return;
    }
    if (e.key === "Enter" && (card || pickedSpread.current)) {
      e.preventDefault();
      openCard(card ?? active.id);
      return;
    }
    const direction = (
      {
        ArrowLeft: "left",
        ArrowRight: "right",
        ArrowUp: "up",
        ArrowDown: "down",
      } as const
    )[e.key];
    if (!direction) return;
    e.preventDefault();
    const from =
      card ??
      (project.spreads.some((s) => s.id === spreadHead.current)
        ? spreadHead.current
        : active.id);
    const next = neighbour(".story-card", from, direction);
    if (!next) return;
    pickedSpread.current = true;
    spreadHead.current = next.dataset.id!;
    if (e.shiftKey) selectSpread(next.dataset.id!, true);
    else navigate(next.dataset.id!);
    next.querySelector<HTMLElement>(".story-preview")?.focus();
  }
  /** Moves the open or chosen spreads one place, with the keyboard. */
  function nudgeSpreads(step: 1 | -1) {
    if (!active) return;
    const ids = spreadsWith(active.id);
    const at = project.spreads.flatMap((s, i) =>
      ids.includes(s.id) ? [i] : [],
    );
    const edge = step < 0 ? at[0] - 1 : at[at.length - 1] + 2;
    if (edge < 0 || edge > project.spreads.length) return;
    const spreads = moveItems(project.spreads, ids, project.spreads[edge]?.id);
    if (spreads) change({ ...project, spreads });
  }
  function addPhotos(ids: string[], spread = active) {
    if (!spread || preview) return;
    if (spread.locked) {
      notify("This spread is locked. Unlock it to add photos.");
      return;
    }
    const room = 8 - spread.frames.length;
    const add = ids
      .slice(0, room)
      .map((id) => project.assets.find((a) => a.id === id))
      .filter((a): a is Asset => !!a);
    if (!add.length) {
      notify("A spread supports up to 8 photos.");
      return;
    }
    const next = {
      ...spread,
      frames: [
        ...spread.frames,
        ...add.map((a) => ({
          id: uid(),
          assetId: a.id,
          x: 0,
          y: 0,
          width: 1,
          height: 1,
          crop: { x: 0, y: 0, width: 1, height: 1 },
        })),
      ],
    };
    if (spread.custom) {
      // Arranged by hand: the others stay, and new ones go where there is room.
      const frames = [...spread.frames];
      next.frames.slice(frames.length).forEach((f, i) => {
        const rect = freePlace({ ...spread, frames }, add[i], project);
        frames.push({ ...f, ...rect, crop: fitCrop(add[i], rect, project) });
      });
      changeSpread({ ...spread, frames });
    } else changeSpread(relayout(next, project, spread.layout));
    if (spread.id !== active?.id) navigate(spread.id);
    // The ones that did not fit stay selected for another spread.
    setSelectedAssets(ids.slice(room));
    if (ids.length > room)
      notify(
        `${add.length} of ${ids.length} photos added. A spread holds up to 8; the others are still selected.`,
      );
  }
  /** Reads the capture times that are not known yet from the original photos. */
  async function readCaptureTimes(assets: Asset[]) {
    const unknown = assets.filter((a) => !captured.current.has(a.version));
    for (const [i, { version, filename, source }] of unknown.entries()) {
      setBusy(
        `Reading capture times…${unknown.length > 9 ? ` ${i + 1} of ${unknown.length}` : ""}`,
      );
      let blob: Blob | undefined;
      try {
        blob =
          pendingBlobs.current.get(version) ??
          (version in latestPhotos.current
            ? await readPhoto(version)
            : await readOriginal(version));
      } catch {
        // Reported below, like a photo that is not there.
      }
      // The bundled demo photos have no capture time.
      if (!blob && !source)
        throw new Error(
          `${filename} cannot be read, so its capture time is unknown. Nothing was changed. See Preflight, or sort by file name.`,
        );
      captured.current.set(
        version,
        blob ? readCaptured(await blob.slice(0, 1 << 20).arrayBuffer()) : null,
      );
    }
  }
  const canSort =
    sortable.reduce((n, s) => n + s.frames.length, 0) > 1 && !preview && !busy;
  async function sortPhotos(by: SortBy, reverse: boolean) {
    if (!canSort) return;
    const before = sortable,
      locked = chosenSpreads.filter((s) => s.locked).length;
    const placed = new Set(
      before.flatMap((s) => s.frames.map((f) => f.assetId)),
    );
    const assets = project.assets.filter((a) => placed.has(a.id));
    if (by === "captured") {
      try {
        await readCaptureTimes(assets);
      } catch (error) {
        notify(errorMessage(error));
        return;
      } finally {
        setBusy("");
      }
    }
    // Reading takes a moment, and the spreads can have changed meanwhile.
    const current = latest.current.project;
    if (!before.every((s) => current.spreads.includes(s))) {
      notify("The album changed while its photos were read. Sort it again.");
      return;
    }
    const sorted = sortSpreads(before, current, by, reverse, captured.current);
    const undated =
      by === "captured"
        ? assets.filter((a) => !captured.current.get(a.version)).length
        : 0;
    const note =
      (undated === assets.length
        ? " No capture times were found, so import order was used."
        : undated
          ? ` ${undated} without a capture time ${undated > 1 ? "are" : "is"} last, in import order.`
          : "") +
      (locked
        ? ` ${locked} locked spread${locked > 1 ? "s were" : " was"} left as ${locked > 1 ? "they are" : "it is"}.`
        : "");
    if (!sorted.changed) {
      notify(`The photos are already in this order.${note}`);
      return;
    }
    change({
      ...current,
      spreads: current.spreads.map((s) =>
        before.includes(s) ? sorted.spreads[before.indexOf(s)] : s,
      ),
    });
    // Another layout must not undo the order that was just asked for.
    const keep =
      arrangement === "fit" ? " Other layouts now keep this order." : "";
    chooseArrangement("order");
    notify(
      `Photos ${before.length > 1 ? `of ${before.length} spreads ` : ""}sorted by ${by === "captured" ? "capture time" : "file name"}.${note}${keep}${
        sorted.reshaped
          ? ` Check the crop of ${sorted.reshaped} photo${sorted.reshaped > 1 ? "s" : ""} in a frame of another shape.`
          : ""
      }`,
    );
  }
  /** At the end, or at this place. Selected photos go in, as always. */
  function addSpread(at = project.spreads.length) {
    const assets = selectedAssets
      .map((id) => project.assets.find((a) => a.id === id))
      .filter((a): a is Asset => !!a);
    const next = makeSpread(
      assets,
      project,
      `Untitled moment ${project.spreads.length + 1}`,
    );
    const spreads = [...project.spreads];
    spreads.splice(at, 0, next);
    change({ ...project, spreads });
    navigate(next.id);
    setSelectedAssets([]);
    setView("editor");
  }
  /** The selected photos that the panel shows. */
  function removeShown() {
    // A workspace can hide the library; never remove what cannot be seen.
    if (preview || !library.current?.getClientRects().length) return;
    const ids = filteredAssets
      .map((a) => a.id)
      .filter((id) => selectedAssets.includes(id));
    if (ids.length) removeFromLibrary(ids);
  }
  /** Takes photos out of the album; asks when some are placed on spreads. */
  function removeFromLibrary(ids: string[], agreed = false) {
    const { bases, removed, kept, changed, ...next } = removeAssets(
      project,
      ids,
      arrangement,
    );
    const photos = (n: number) => `${n} photo${n > 1 ? "s" : ""}`;
    if (!removed) {
      notify(
        `${kept > 1 ? "These photos are" : "This photo is"} on a locked spread. Unlock it to remove ${kept > 1 ? "them" : "it"}.`,
      );
      return;
    }
    if (changed && !agreed) {
      setRemoval({
        ids,
        placed: ids.filter((id) => used.has(id)).length - kept,
        changed,
        kept,
      });
      setModal("remove");
      return;
    }
    for (const [spread, base] of bases) layoutBases.current.set(spread, base);
    change(next.project);
    setSelectedAssets(selectedAssets.filter((id) => !ids.includes(id)));
    setSelectedFrame("");
    notify(
      `${photos(removed)} removed from the album${
        changed ? `, also from ${changed} spread${changed > 1 ? "s" : ""}` : ""
      }.${kept ? ` ${photos(kept)} on locked spreads kept.` : ""} Your original files stay where they are. One undo brings everything back.`,
    );
  }
  /** The open or chosen spreads, or these. Locked ones stay. */
  function removeSpreads(ids = active ? spreadsWith(active.id) : []) {
    const asked = project.spreads.filter((s) => ids.includes(s.id));
    if (preview || !asked.length) return;
    const gone = asked.filter((s) => !s.locked);
    if (!gone.length) {
      notify(
        asked.length > 1
          ? "These spreads are locked. Unlock them to remove them."
          : "This spread is locked. Unlock it to remove it.",
      );
      return;
    }
    const all = project.spreads;
    const left = all.filter((s) => !gone.includes(s));
    const after = all.slice(all.indexOf(gone.at(-1)!) + 1);
    const locked = asked.length - gone.length;
    change({ ...project, spreads: left });
    if (!active || gone.includes(active))
      navigate((after.find((s) => left.includes(s)) ?? left.at(-1))?.id ?? "");
    const count = (n: number) => `${n} spread${n > 1 ? "s" : ""}`;
    notify(
      `${count(gone.length)} removed${locked ? `, ${count(locked)} locked and kept` : ""}. The photos are still in the library. One undo brings everything back.`,
    );
  }
  function copySpreads(ids: string[]) {
    const spreads = duplicateSpreads(project, ids);
    if (spreads) change({ ...project, spreads });
    else
      notify(
        `An album holds up to ${maxSpreads} spreads. Nothing was changed.`,
      );
  }
  function setLocked(ids: string[], locked: boolean) {
    const spreads = lockSpreads(project, ids, locked);
    if (!spreads) return;
    change({ ...project, spreads });
    if (locked && active && ids.includes(active.id)) setSelectedFrame("");
  }
  /** Takes the photos off the open or chosen spreads, or off these. */
  function clearPhotos(ids = active ? spreadsWith(active.id) : []) {
    const spreads = !preview && clearSpreads(project, ids);
    if (!spreads) return;
    change({ ...project, spreads });
    if (active && ids.includes(active.id)) setSelectedFrame("");
    const asked = project.spreads.filter((s) => ids.includes(s.id));
    if (asked.length < 2) return;
    const locked = asked.filter((s) => s.locked).length;
    notify(
      `Photos cleared from ${asked.length - locked} spreads${locked ? `, ${locked} locked and kept` : ""}. They are still in the library. One undo brings them back.`,
    );
  }
  function autoDesign() {
    if (preview || busy) return;
    if (!project.assets.length) {
      choosePhotoFiles();
      return;
    }
    const available = project.assets.filter((a) =>
      selectedAssets.length ? selectedAssets.includes(a.id) : !used.has(a.id),
    );
    if (!available.length) {
      notify(
        selectedAssets.length
          ? "The selected photos are no longer in this album."
          : "All photos are placed. Select photos to design more spreads.",
      );
      return;
    }
    const plan = planAutoDesign(project, available, arrangement);
    if (!plan) {
      notify(
        `An album holds up to ${maxSpreads} spreads. Select fewer photos. Nothing was changed.`,
      );
      return;
    }
    const { spreads, continued, filled, added, bases } = plan;
    for (const [spread, base] of bases) layoutBases.current.set(spread, base);
    const changed = [continued, ...filled, ...added];
    change({ ...project, spreads });
    navigate(spreads.find((s) => changed.includes(s.id))!.id);
    setSelectedAssets([]);
    const plural = (n: number, word: string) =>
      `${n} ${word}${n > 1 ? "s" : ""}`;
    notify(
      `${plural(available.length, "photo")} placed: ${[
        continued && "last spread continued",
        filled.length && `${plural(filled.length, "empty spread")} filled`,
        added.length && `${plural(added.length, "new spread")} added`,
      ]
        .filter(Boolean)
        .join(", ")}.`,
    );
  }
  function openForm(kind: "new" | "settings") {
    setForm({
      name: kind === "new" ? "Untitled album" : project.name,
      client: kind === "new" ? "" : project.client,
      width: project.pageWidth,
      height: project.pageHeight,
      safeZone: project.safeZone,
      targetPpi: project.targetPpi,
    });
    setModal(kind);
  }
  function saveForm() {
    if (
      !form.name.trim() ||
      form.width < 1 ||
      form.width > 30 ||
      form.height < 1 ||
      form.height > 30
    )
      return;
    if (modal === "new") {
      const p = blankProject(
        form.name.trim(),
        form.client,
        form.width,
        form.height,
      );
      p.safeZone = form.safeZone;
      p.targetPpi = form.targetPpi;
      change(p);
      setActiveId("");
      setSelectedAssets([]);
      setSelectedFrame("");
      setView("editor");
    } else {
      let next = {
        ...project,
        name: form.name.trim(),
        client: form.client,
        pageWidth: form.width,
        pageHeight: form.height,
        safeZone: form.safeZone,
        targetPpi: form.targetPpi,
      };
      if (
        form.width !== project.pageWidth ||
        form.height !== project.pageHeight
      )
        next = {
          ...next,
          spreads: next.spreads.map((s) => ({
            ...s,
            frames: s.frames.map((f) => {
              const a = next.assets.find((a) => a.id === f.assetId);
              return a ? { ...f, crop: fitCrop(a, f, next) } : f;
            }),
          })),
        };
      change(next);
    }
    closeModal();
  }
  function openExport(kind: typeof exportKind) {
    setExportKind(kind);
    setModal("export");
    void recheckPhotos().catch((error) => notify(errorMessage(error)));
  }
  async function exportAlbum() {
    if (
      !exportCheck ||
      exportCheck.errors.length ||
      uncheckedColors.length ||
      busy
    )
      return;
    const agreed = exportCheck.key,
      settings = exportSettings,
      stop = new AbortController();
    // The album as it is now; changes made from here on are not part of it.
    const p = latest.current.project;
    const pages = p.spreads.filter((s) => settings.spreadIds.includes(s.id));
    const check = async () => {
      const found = await recheckPhotos();
      stop.signal.throwIfAborted();
      const ready = Object.keys(urls).filter(
        (version) => (found[version] ?? "ready") === "ready",
      );
      const result = checkNow(p, settings, ready, found);
      if (result.errors.length) throw new Error(whyBlocked(p, result.errors));
      return result;
    };
    const name = `Foliq-${p.name.replace(/[^a-z0-9 -]/gi, "")}-R${p.revision}-${settings.kind}`;
    const one = exportScope === "current";
    exporting.current = stop;
    setBusy("Checking the photos…");
    try {
      await queueSave(latest.current, new Map(pendingBlobs.current));
      const { findings, key } = await check();
      if (key !== agreed)
        throw new Error(
          "Nothing was exported. The checks have changed; look at them again.",
        );
      if (settings.kind === "print" && !one) {
        const folder = await printFolder(p, pages, settings, name, findings, {
          stop,
          check,
        });
        if (!folder) return;
        notify(
          `${pages.length} ${pages.length === 1 ? "page" : "pages"} for print saved in “${folder}”.`,
        );
        setModal(null);
        return;
      }
      setBusy(one ? "Rendering the spread…" : "Preparing screen proof…");
      const blob =
        settings.kind === "print"
          ? new Blob(
              [(await renderPrint(p, pages[0], urls, settings.ppi)).data],
              { type: "image/jpeg" },
            )
          : one
            ? await renderSpread(p, pages[0], urls, settings.ppi)
            : await albumZip(
                p,
                urls,
                settings.ppi,
                setBusy,
                findings,
                stop.signal,
              );
      // A photo may have been replaced while the pages were made.
      await check();
      exporting.current = null;
      const result = await saveFile(blob, `${name}.${one ? "jpg" : "zip"}`);
      if (result === "cancelled") return;
      notify(
        settings.kind === "print"
          ? "1 page for print saved."
          : `Revision ${p.revision} screen proof exported.`,
      );
      setModal(null);
    } catch (error) {
      notify(
        stop.signal.aborted
          ? "Export stopped. Nothing was saved."
          : errorMessage(error),
      );
    } finally {
      exporting.current = null;
      setBusy("");
    }
  }
  /** One page at a time goes to disk, so a long album needs no more memory. */
  async function printFolder(
    p: Project,
    pages: Spread[],
    settings: typeof exportSettings,
    name: string,
    findings: Finding[],
    { stop, check }: { stop: AbortController; check: () => Promise<unknown> },
  ): Promise<string | null> {
    if (!(await beginExport(name))) return null;
    try {
      const files = [];
      for (const [i, spread] of pages.entries()) {
        stop.signal.throwIfAborted();
        setBusy(`Page ${i + 1} of ${pages.length}…`);
        const { data, width, height } = await renderPrint(
          p,
          spread,
          urls,
          settings.ppi,
        );
        stop.signal.throwIfAborted();
        const file = `${String(i + 1).padStart(3, "0")}-${spread.side}.jpg`;
        await exportPage(file, data);
        files.push({ file, width, height });
      }
      await check();
      await exportPage(
        "export-report.json",
        new TextEncoder().encode(
          JSON.stringify(
            {
              project: p.name,
              revision: p.revision,
              exportedAt: new Date().toISOString(),
              type: "print",
              ppi: settings.ppi,
              trimInches: { page: p.pageWidth, height: p.pageHeight },
              color: "sRGB IEC61966-2.1, embedded",
              certifiedByLab: false,
              pages: files,
              accepted: findings.filter((f) => f.level === "warning"),
            },
            null,
            2,
          ),
        ),
      );
      stop.signal.throwIfAborted();
      exporting.current = null;
      return await finishExport(files.length + 1);
    } catch (error) {
      await cancelExport().catch(() => {});
      throw error;
    }
  }
  function gotoFinding(f: Finding) {
    if (f.spreadId) {
      navigate(f.spreadId);
      setSelectedFrame(f.frameId || "");
      setView("editor");
    }
  }
  function saveTemplate() {
    if (!active?.frames.length) return;
    const next = [
      ...savedTemplates,
      {
        name: `My layout ${savedTemplates.length + 1}`,
        rects: active.frames.map(({ x, y, width, height }) => ({
          x,
          y,
          width,
          height,
        })),
      },
    ];
    setSavedTemplates(next);
    localStorage.setItem("foliq-templates", JSON.stringify(next));
    notify("Layout saved to your templates on this device.");
  }
  async function copyNames() {
    const names = [
      ...new Set(
        project.assets.filter((a) => used.has(a.id)).map((a) => a.filename),
      ),
    ].join("\n");
    try {
      await navigator.clipboard.writeText(names);
      notify("Unique filenames copied.");
    } catch {
      await saveText(names, "text/plain", "foliq-used-filenames.txt");
    }
  }
  async function saveText(text: string, type: string, name: string) {
    try {
      const result = await saveFile(new Blob([text], { type }), name);
      if (result === "saved") notify("File saved.");
    } catch (error) {
      notify(errorMessage(error));
    }
  }
  // Going through the layouts always starts from the spread as it was before,
  // so the options keep their order and nothing adds up on the way.
  const layoutBase = active && (layoutBases.current.get(active) ?? active);
  const layoutOptions = useMemo(
    () =>
      layoutBase
        ? rankLayouts(
            { ...layoutBase, locked: false },
            project,
            arrangement,
          ).map(({ spread }) => ({
            ...layoutInfo(spread.layout),
            index: spread.layout,
            spread,
            key: placesKey(spread.frames),
          }))
        : [],
    // Only what the ranking reads, so that it does not run on every render.
    [
      layoutBase,
      project.assets,
      project.fold,
      project.pageWidth,
      project.pageHeight,
      arrangement,
    ],
  );
  const activeGeometry = active ? placesKey(active.frames) : "";
  /** The same places, and every photo where this option puts it. */
  const isApplied = (option: Spread) =>
    !!active &&
    activeGeometry === placesKey(option.frames) &&
    readingOrder(active.frames).every(
      (place, i) =>
        active.frames[place].id ===
        option.frames[readingOrder(option.frames)[i]].id,
    );
  function applyLayout(option: Spread) {
    if (!active || !layoutBase || active.locked || preview) return;
    const next = { ...option, locked: active.locked };
    layoutBases.current.set(next, layoutBase);
    changeSpread(next);
  }
  /** Choosing "fit" also lets the photos that were placed by hand move again. */
  function chooseArrangement(next: Arrangement) {
    if (
      next === "fit" &&
      active &&
      !active.locked &&
      !preview &&
      active.frames.some((f) => f.pinned)
    )
      changeSpread({
        ...active,
        frames: active.frames.map((f) => pinFrame(f, false)),
      });
    setArrangement(next);
    localStorage.setItem("foliq-arrangement", next);
  }
  const arrangementSwitch = (
    <div
      className="segmented arrangement"
      role="group"
      aria-label="Photo order"
    >
      {(
        [
          [
            "fit",
            "Best fit",
            "Photos may change places, so portrait photos get vertical frames and less is cropped. Photos you placed yourself stay until you click this.",
          ],
          ["order", "Keep order", "Photos stay in their order"],
        ] as const
      ).map(([value, label, title]) => (
        <button
          key={value}
          title={title}
          aria-pressed={arrangement === value}
          className={arrangement === value ? "active" : ""}
          onClick={() => chooseArrangement(value)}
        >
          {label}
        </button>
      ))}
    </div>
  );
  const favouriteKeys = new Set(savedTemplates.map((t) => placesKey(t.rects)));
  const favourite = favouriteKeys.has(activeGeometry);
  const visibleLayouts = layoutOptions.filter((item) => {
    if (layoutFilter === "bleed") return item.edgeToEdge;
    if (layoutFilter === "favourites") return favouriteKeys.has(item.key);
    return true;
  });
  const quickLayouts = layoutOptions.slice(0, 5);
  const fullBleed = layoutOptions.find(
    (item) => item.index === fullBleedLayout,
  );
  if (fullBleed && !quickLayouts.includes(fullBleed))
    quickLayouts.push(fullBleed);
  else if (layoutOptions.length > 5) quickLayouts.push(layoutOptions[5]);
  const fitTemplate = (rects: Rect[]) =>
    layoutBase &&
    arrange(layoutBase, project, rects, layoutBase.layout, arrangement);
  function toggleFavourite() {
    if (!active) return;
    if (favourite) {
      const next = savedTemplates.filter(
        (t) => placesKey(t.rects) !== activeGeometry,
      );
      setSavedTemplates(next);
      localStorage.setItem("foliq-templates", JSON.stringify(next));
      notify("Layout removed from favourites.");
    } else saveTemplate();
  }
  function moveSpread(delta: number) {
    const index = project.spreads.findIndex((s) => s.id === active?.id);
    const next = project.spreads[index + delta];
    if (next) navigate(next.id);
  }
  const [stage, setStage] = useState<HTMLDivElement | null>(null);
  const swipe = useRef<(delta: number) => void>(moveSpread);
  swipe.current = moveSpread;
  useEffect(() => {
    if (!stage) return;
    const step = swipes();
    // The wheel event does not always tell which buttons are pressed.
    let held = false;
    const press = () => (held = true),
      release = () => (held = false);
    const wheel = (e: globalThis.WheelEvent) => {
      // With Control it is a pinch.
      if (e.ctrlKey) return;
      if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY))
        // Otherwise a browser may go back a page.
        e.preventDefault();
      // Not while something is dragged.
      if (held) return;
      const delta = step(e);
      if (delta) swipe.current(delta);
    };
    stage.addEventListener("wheel", wheel, { passive: false });
    stage.addEventListener("pointerdown", press, true);
    // Of the window only: capturing would also catch each control that blurs.
    window.addEventListener("blur", release);
    const ends = ["pointerup", "pointercancel"];
    for (const end of ends) window.addEventListener(end, release, true);
    return () => {
      stage.removeEventListener("wheel", wheel);
      stage.removeEventListener("pointerdown", press, true);
      window.removeEventListener("blur", release);
      for (const end of ends) window.removeEventListener(end, release, true);
    };
  }, [stage]);
  const closeContext = useCallback(() => setPageContext(null), []);
  function showPageContext(id: string, x: number, y: number, frameId?: string) {
    if (preview) return;
    if (frameId && !selectedFrames.includes(frameId)) setSelectedFrame(frameId);
    setPageContext({ id, frameId, x, y });
  }
  function showAssetContext(id: string, x: number, y: number) {
    if (preview) return;
    if (!selectedAssets.includes(id)) selectAsset(id, "only");
    setPageContext({ id: "", assetId: id, x, y });
  }
  const unlockFirst = "Unlock the spread first";
  /** What a right click on a placed photo offers, for all selected ones. */
  function frameCommands(id: string): Command[][] {
    const several = selectedFrames.length > 1 && selectedFrames.includes(id);
    const ids = several ? selectedFrames : [id];
    return [
      several
        ? []
        : ([1, -1] as const).map((way) => ({
            label: way > 0 ? "Bring Forward" : "Send Backward",
            refused:
              (!active || !restack(active.frames, id, way)) &&
              "No other photo overlaps it that way",
            run: () => stackFrame(id, way),
          })),
      [
        {
          label: several ? `Remove ${ids.length} photos` : "Remove from spread",
          keys: "⌫",
          run: () => removeFrames(ids),
        },
      ],
    ];
  }
  /** For one spread, or for all chosen ones when it is one of them. */
  function spreadCommands(id: string): Command[][] {
    const ids = spreadsWith(id);
    const spreads = project.spreads.filter((s) => ids.includes(s.id));
    const n = spreads.length > 1 ? ` ${spreads.length} spreads` : "";
    const open = spreads.filter((s) => !s.locked);
    const refused = !open.length && unlockFirst;
    return [
      view === "storyboard" && !n
        ? [{ label: "Open", keys: "↩", run: () => openCard(id) }]
        : [],
      [
        {
          label: n ? `Duplicate${n}` : "Duplicate spread",
          refused:
            project.spreads.length + spreads.length > maxSpreads &&
            `An album holds up to ${maxSpreads} spreads`,
          run: () => copySpreads(ids),
        },
        {
          label: open.length
            ? n
              ? `Lock${n}`
              : "Lock spread"
            : n
              ? `Unlock${n}`
              : "Unlock spread",
          run: () => setLocked(ids, open.length > 0),
        },
      ],
      [
        {
          label: n ? `Clear photos of${n}` : "Clear photos",
          refused:
            refused ||
            (!open.some((s) => s.frames.length) && "There are no photos"),
          run: () => clearPhotos(ids),
        },
        {
          label: n ? `Remove${n}` : "Remove spread",
          keys: "⌫",
          refused,
          run: () => removeSpreads(ids),
        },
      ],
    ];
  }
  function assetCommands(id: string): Command[][] {
    const ids = selectedAssets.includes(id) ? selectedAssets : [id];
    const n = ids.length > 1 ? ` ${ids.length} photos` : "";
    return [
      [
        {
          label: n ? `Add${n} to spread` : "Add to spread",
          refused: !active
            ? "There is no spread yet"
            : active.locked && unlockFirst,
          run: () => addPhotos(ids),
        },
      ],
      [
        {
          label: n ? `Remove${n} from album` : "Remove from album",
          keys: "⌫",
          run: () => removeFromLibrary(ids),
        },
      ],
    ];
  }
  /** Only the first and the last spread can be a single page. */
  function sideCommands(id: string): Command[] {
    const first = project.spreads[0]?.id === id,
      last = project.spreads.at(-1)?.id === id;
    const spread = project.spreads.find((s) => s.id === id);
    if (!first && !last) return [];
    const to = (label: string, side: Spread["side"]) => ({
      label,
      refused: spread?.locked && unlockFirst,
      run: () => setPageSide(id, side),
    });
    return [
      to("Full spread", "spread"),
      ...(first ? [to("Opening · right page", "opening")] : []),
      ...(last ? [to("Closing · left page", "closing")] : []),
    ];
  }
  const turned = project.spreads.find((s) => s.id === pageChange?.id);
  function setPageSide(id: string | undefined, side: Spread["side"]) {
    const spread = project.spreads.find((s) => s.id === id);
    if (!spread || spread.locked || preview || spread.side === side) return;
    if (
      spread.side === "spread" &&
      side !== "spread" &&
      spread.frames.length > 1
    ) {
      setPageChange({ id: spread.id, side });
      setModal("page");
    } else takePhotosOff(spread, side);
  }
  function movePhotosOn(id: string, side: "opening" | "closing") {
    const plan = planPageChange(project, id, side, arrangement);
    setModal(null);
    if (!plan) {
      notify(
        `An album holds up to ${maxSpreads} spreads. Nothing was changed.`,
      );
      return;
    }
    const { spreads, redesigned, added, emptied, bases } = plan;
    for (const [spread, base] of bases) layoutBases.current.set(spread, base);
    change({ ...project, spreads });
    setSelectedFrame("");
    const count = (n: number, what: string) =>
      `${n} spread${n > 1 ? "s" : ""} ${what}`;
    notify(
      `Photos moved: ${[
        redesigned.length && count(redesigned.length, "designed again"),
        added.length && count(added.length, "added"),
        emptied.length && count(emptied.length, "left empty"),
      ]
        .filter(Boolean)
        .join(", ")}. One undo brings everything back.`,
    );
  }
  function takePhotosOff(spread: Spread, side: Spread["side"]) {
    const next = changeSide(spread, side, project);
    changeSpread(next);
    if (!next.frames.some((f) => f.id === selectedFrame)) setSelectedFrame("");
    const removed = spread.frames.length - next.frames.length;
    if (removed)
      notify(
        `First photo kept. ${removed} other photo${removed > 1 ? "s" : ""} taken off this page, still in the library. Undo brings ${removed > 1 ? "them" : "it"} back.`,
      );
  }
  useEffect(() => {
    dropFiles.current = (files) => void importDropped(files);
  });
  useEffect(() => {
    if (desktop) {
      let active = true;
      const stops: (() => void)[] = [];
      for (const listening of [
        onFilesOver(setFilesOver),
        onFilesDropped(() => dropFiles.current()),
      ])
        listening
          .then((stop) => (active ? stops.push(stop) : stop()))
          .catch((error) => notify(errorMessage(error)));
      return () => {
        active = false;
        for (const stop of stops) stop();
      };
    }
    // Without this a browser would open a file that is dropped on the page.
    const files = (e: globalThis.DragEvent) => {
      if (!e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();
      if (e.type === "dragover") setFilesOver(true);
      if (e.type === "drop") dropFiles.current([...e.dataTransfer.files]);
    };
    // Out of the window, not from one part of the page to another.
    const leave = (e: globalThis.DragEvent) =>
      !e.relatedTarget && setFilesOver(false);
    const events = ["dragover", "drop"] as const;
    for (const event of events) window.addEventListener(event, files);
    window.addEventListener("dragleave", leave);
    return () => {
      for (const event of events) window.removeEventListener(event, files);
      window.removeEventListener("dragleave", leave);
    };
  }, []);
  useEffect(() => {
    document
      .querySelector(".spread-thumb.active")
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active?.id, workspace]);
  const layoutDock = (
    <div className="dock-row">
      <div
        className="layout-bar"
        data-testid="layout-dock"
        role="group"
        aria-label="Layout controls"
      >
        <div className="layout-stepper">
          <button
            onClick={() => changeLayout(-1)}
            disabled={!active?.frames.length || active.locked || preview}
            aria-label="Previous layout · ↑"
            title="Previous layout · ↑"
          >
            <ChevronLeft size={17} /> Layout
          </button>
          <span>
            {active?.frames.length
              ? `${layoutOptions.findIndex((item) => item.key === activeGeometry) + 1 || "Custom"} / ${layoutOptions.length}`
              : "—"}
          </span>
          <button
            onClick={() => changeLayout(1)}
            disabled={!active?.frames.length || active.locked || preview}
            aria-label="Next layout · ↓"
            title="Next layout · ↓"
          >
            Layout <ChevronRight size={17} />
          </button>
        </div>
        <span className="dock-divider" />
        <button
          className="toolbar-text"
          onClick={() => setModal("layouts")}
          disabled={!active?.frames.length || active.locked || preview}
        >
          <Grid2X2 size={16} />
          <span>All layouts</span>
        </button>
        <button
          className={`icon-button favourite-button ${favourite ? "active" : ""}`}
          aria-label={favourite ? "Remove favourite layout" : "Save template"}
          title={favourite ? "Remove favourite layout" : "Save template"}
          aria-pressed={favourite}
          onClick={toggleFavourite}
          disabled={!active?.frames.length || preview}
        >
          <Star size={18} fill={favourite ? "currentColor" : "none"} />
        </button>
        <span className="dock-divider" />
        <button
          className="toolbar-text"
          onClick={() => clearPhotos()}
          title={
            unlocked.length > 1
              ? `Take the photos off ${unlocked.length} spreads`
              : "Take all photos off this spread"
          }
          disabled={!sortable.length || preview}
        >
          <Eraser size={17} />
          <span>Clear</span>
        </button>
        <span className="dock-divider" />
        <SortMenu
          disabled={!canSort}
          spreads={sortable.length}
          onSort={(by, reverse) => void sortPhotos(by, reverse)}
        />
        <button
          className="toolbar-text"
          title="Continue the last spread and fill empty ones with the selected or unused photos, then add new spreads. Locked spreads are kept."
          onClick={autoDesign}
          disabled={preview || !!busy}
        >
          <Sparkles size={16} />
          <span>Auto design</span>
        </button>
      </div>
    </div>
  );
  const filteredAssets = project.assets.filter(
    (a) =>
      (filter !== "unused" || !used.has(a.id)) &&
      a.filename.toLowerCase().includes(search.toLowerCase()),
  );
  const addSelected = (
    <button
      className="library-import add-selected button primary"
      onClick={() => addPhotos(selectedAssets)}
      disabled={!active || active.locked || preview}
      title={
        active?.locked
          ? "Unlock the spread to add photos"
          : "Add the selected photos to the open spread"
      }
    >
      <Plus size={17} /> Add to spread
    </button>
  );
  const panels = usePanels(workspace);
  const activeIndex = project.spreads.findIndex((s) => s.id === active?.id);
  useSlide(
    paperFit.element,
    project.spreads.map((s) => s.id),
    active?.id,
  );
  const assetPanel = (
    <section
      ref={library}
      // Safari does not focus a clicked button, so the panel takes the focus.
      tabIndex={-1}
      className={`asset-panel ${workspace === "studio" ? "horizontal" : ""}`}
      aria-label="Photo library"
    >
      <div className="panel-title">
        <span>
          Photos <small>{project.assets.length}</small>
        </span>
        {workspace === "studio" && !!selectedAssets.length && (
          <>
            <small className="tray-selected">
              {selectedAssets.length} selected
            </small>
            {addSelected}
          </>
        )}
        <button
          className="tray-import"
          onClick={() => choosePhotoFiles()}
          disabled={!!busy}
        >
          <Plus size={15} /> Import
        </button>
        {workspace === "studio" && (
          <>
            <label className="tray-filter">
              <select
                aria-label="Photo filter"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              >
                <option value="">All photos</option>
                <option value="unused">
                  Unused ({project.assets.length - used.size})
                </option>
              </select>
            </label>
            <div className="tray-search">
              <Search size={15} />
              <input
                aria-label="Search photos"
                placeholder="Search photos"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </>
        )}
      </div>
      <div className="library-search" hidden={workspace === "studio"}>
        <Search size={15} />
        <input
          aria-label="Search photos"
          placeholder="Find a photo…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      <div className="library-tabs" hidden={workspace === "studio"}>
        <button
          className={!filter ? "active" : ""}
          onClick={() => setFilter("")}
        >
          All photos
        </button>
        <button
          className={filter === "unused" ? "active" : ""}
          onClick={() => setFilter("unused")}
        >
          Unused <span>{project.assets.length - used.size}</span>
        </button>
      </div>
      <div className="photo-grid" onWheel={scrollSideways}>
        {filteredAssets.map((a, i) => (
          <button
            key={a.id}
            draggable={false}
            onPointerDown={(e) =>
              !preview &&
              photoDrag.start(e, {
                id: a.id,
                url: urls[a.version],
                count: selectedAssets.includes(a.id)
                  ? selectedAssets.length
                  : 1,
              })
            }
            data-id={a.id}
            onContextMenu={(e) => {
              e.preventDefault();
              showAssetContext(a.id, e.clientX, e.clientY);
            }}
            aria-pressed={selectedAssets.includes(a.id)}
            className={`asset-tile ${selectedAssets.includes(a.id) ? "chosen" : ""}`}
            title={`${a.filename} · ${a.width} × ${a.height}\nDrag to a spread or a frame, or double-click to add`}
            onClick={(e) => selectAsset(a.id, pickFor(e, mac))}
            onDoubleClick={(e) =>
              pickFor(e, mac) === "only" && addPhotos([a.id])
            }
          >
            <div className="asset-image">
              <Photo
                url={urls[a.version]}
                alt={a.filename}
                status={photos[a.version]}
              />
              {used.has(a.id) && (
                <span className="used-badge">
                  <Check size={10} />
                </span>
              )}
              {selectedAssets.includes(a.id) && (
                <span className="select-badge">
                  <Check size={11} />
                </span>
              )}
            </div>
            <span>{a.filename}</span>
            <small>
              {i + 1 < 10 ? "0" : ""}
              {i + 1}
            </small>
          </button>
        ))}
        {!filteredAssets.length && (
          <div className="library-empty">
            <Images size={25} />
            <p>
              {project.assets.length
                ? "No matching photos"
                : "Make room for memories."}
            </p>
            <button className="text-button" onClick={() => choosePhotoFiles()}>
              Import photos
            </button>
          </div>
        )}
      </div>
      {selectedAssets.length && workspace !== "studio" ? (
        addSelected
      ) : (
        <button
          className="library-import button"
          onClick={() => choosePhotoFiles()}
          disabled={!!busy}
        >
          <Plus size={17} /> Import photos
        </button>
      )}
      <div className="library-footer">
        {selectedAssets.length ? (
          <span className="library-selected">
            {selectedAssets.length} selected
          </span>
        ) : (
          <>
            <span>
              <HardDrive size={12} />{" "}
              {desktop && isLinked(project, photos)
                ? "Linked to your folders"
                : "Stored locally"}
            </span>
            <span>Drag to place</span>
          </>
        )}
      </div>
    </section>
  );
  if (fatal)
    return (
      <div className="boot-screen">
        <Leaf size={38} />
        <h1>We couldn’t open the local album.</h1>
        <p>{fatal}</p>
        <p>
          Your stored data has been kept. Try reopening in the same browser.
        </p>
      </div>
    );
  if (!ready)
    return (
      <div className="boot-screen">
        <Leaf size={38} />
        <h1>Foliq Studio</h1>
        <p>Opening your local workspace…</p>
      </div>
    );
  return (
    <div
      inert={opening}
      className={`app workspace-${workspace} ${preview ? "is-preview" : ""} ${workspace === "studio" && !studioInspectorOpen ? "inspector-collapsed" : ""}`}
    >
      <input
        ref={filesInput}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        multiple
        hidden
        onChange={(e) => void importFiles(e.target.files)}
      />
      <input
        ref={portableInput}
        type="file"
        accept=".foliq,.json"
        hidden
        onChange={(e) => void openPortable(e.target.files?.[0])}
      />
      <input
        ref={replaceInput}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        hidden
        onChange={(e) => void importFiles(e.target.files, true)}
      />
      <main className="main">
        <header className="app-header">
          <div className="header-project">
            <strong className="header-brand">
              <Leaf size={22} aria-hidden="true" />
              Foliq
            </strong>
            <details
              className="project-file-menu"
              ref={fileMenu}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  fileMenu.current?.removeAttribute("open");
                }
              }}
            >
              <summary aria-label="Project menu" title="Project menu">
                <h1>{project.name}</h1>
                <ChevronDown size={14} />
              </summary>
              <div
                className="project-menu"
                role="menu"
                onClick={() => fileMenu.current?.removeAttribute("open")}
              >
                <button
                  role="menuitem"
                  title={desktop ? "New project · ⌘N" : undefined}
                  onClick={() =>
                    desktop ? void requestSwitch("new") : openForm("new")
                  }
                  disabled={desktop && !!busy}
                >
                  <Plus size={16} />
                  {desktop ? "New project" : "New album"}
                </button>
                <button
                  role="menuitem"
                  title={desktop ? "Open project · ⌘O" : undefined}
                  onClick={() =>
                    desktop
                      ? void requestSwitch("open")
                      : portableInput.current?.click()
                  }
                  disabled={!!busy}
                >
                  <FolderOpen size={16} />
                  {desktop ? "Open project…" : "Open portable project"}
                </button>
                {desktop && (
                  <>
                    <button
                      role="menuitem"
                      onClick={() => setModal("projects")}
                      disabled={!!busy}
                    >
                      <History size={16} />
                      Recent projects…
                    </button>
                    <button
                      role="menuitem"
                      title="Save project · ⌘S"
                      onClick={() => void saveToFile("save")}
                      disabled={!!busy}
                    >
                      <Save size={16} />
                      Save project
                    </button>
                    <button
                      role="menuitem"
                      title="Save as · ⇧⌘S"
                      onClick={() => void saveToFile("saveAs")}
                      disabled={!!busy}
                    >
                      <SaveAll size={16} />
                      Save as…
                    </button>
                    {!isLinked(project, photos) && (
                      <button
                        role="menuitem"
                        onClick={() => setModal("convert")}
                        disabled={!!busy}
                      >
                        <FolderOutput size={16} />
                        Convert to linked photos…
                      </button>
                    )}
                  </>
                )}
                <button
                  role="menuitem"
                  onClick={() => void backup()}
                  disabled={!!busy}
                >
                  <ArrowDownToLine size={16} />
                  {desktop ? "Save a backup copy" : "Download backup"}
                </button>
                <button
                  role="menuitem"
                  disabled={preview}
                  onClick={() => openForm("settings")}
                >
                  <Settings2 size={16} />
                  Album settings
                </button>
              </div>
            </details>
            <div className="save-status" title={statusDetail}>
              {desktop && status !== "Saved" ? (
                <CircleAlert size={13} />
              ) : (
                <CheckCheck size={13} />
              )}
              <span>{status}</span>
            </div>
          </div>
          <nav className="mode-tabs header-modes" aria-label="Main navigation">
            {(
              [
                ["editor", "Editor", <LayoutTemplate size={15} />],
                ["storyboard", "Storyboard", <BookOpen size={15} />],
                ["preflight", "Preflight", <ShieldCheck size={15} />],
                ["retouch", "Retouch", <FileImage size={15} />],
              ] as const
            ).map(([key, label, icon]) => (
              <button
                key={key}
                aria-label={label}
                aria-current={view === key ? "page" : undefined}
                className={view === key ? "active" : ""}
                title={
                  key === "preflight" && toReview
                    ? `Preflight · ${toReview} to review`
                    : label
                }
                onClick={() => {
                  setView(key);
                  setPreview(false);
                }}
              >
                {icon}
                {label}
                {key === "preflight" && toReview > 0 && (
                  <small className="nav-count">{toReview}</small>
                )}
              </button>
            ))}
          </nav>
          <div className="header-tools">
            {buttonIcon(
              <Undo2 size={18} />,
              "Undo · ⌘Z",
              performUndo,
              !snapshot.past.length || preview,
            )}
            {buttonIcon(
              <Redo2 size={18} />,
              "Redo · ⇧⌘Z",
              performRedo,
              !snapshot.future.length || preview,
            )}
            <span className="header-divider" />
            {buttonIcon(
              theme === "light" ? <Moon size={19} /> : <Sun size={19} />,
              theme === "light"
                ? "Switch to dark theme"
                : "Switch to light theme",
              () => setTheme(theme === "light" ? "dark" : "light"),
            )}
            <button
              className="icon-button header-help"
              aria-label="Help and storage"
              title="Help and storage"
              onClick={() => setModal("about")}
            >
              <CircleHelp size={18} />
            </button>
            <WorkspacePicker value={workspace} onChange={setWorkspace} />
            <MenuButton
              label="Export"
              className="button primary header-export"
              menuClassName="export-menu"
              disabled={!!busy || !active}
              items={[
                {
                  label: "Export for Print",
                  detail: desktop
                    ? "Full resolution JPEG"
                    : "Only in the Mac app",
                  disabled: !desktop,
                  onChoose: () => openExport("print"),
                },
                {
                  label: "Export for Proof",
                  detail: "With a watermark, for the screen",
                  onChoose: () => openExport("proof"),
                },
              ]}
            >
              <Upload size={16} />
              <span>Export</span>
              <ChevronDown size={12} />
            </MenuButton>
          </div>
        </header>
        {view === "editor" && (
          <>
            <div
              className="editor-body"
              {...panels.tracks}
              style={
                {
                  ...panels.tracks.style,
                  "--spread-ratio":
                    (project.pageWidth * 2) / project.pageHeight,
                } as CSSProperties
              }
            >
              {assetPanel}
              {panels.handle(
                "left",
                workspace === "studio"
                  ? "Width of the spreads"
                  : "Width of the photos",
              )}
              {panels.handle(
                "bottom",
                workspace === "studio"
                  ? "Height of the photos"
                  : "Height of the spreads",
              )}
              <div className="canvas-column">
                <div className="canvas-stage" ref={setStage} tabIndex={0}>
                  <div className="canvas-caption">
                    <div className="spread-navigation">
                      {buttonIcon(
                        <ChevronLeft size={18} />,
                        "Previous spread",
                        () => moveSpread(-1),
                        !active || project.spreads[0]?.id === active.id,
                      )}
                      <strong>
                        Spread{" "}
                        {String(
                          project.spreads.findIndex(
                            (s) => s.id === active?.id,
                          ) + 1,
                        ).padStart(2, "0")}{" "}
                        / {project.spreads.length}
                      </strong>
                      {buttonIcon(
                        <ChevronRight size={18} />,
                        "Next spread",
                        () => moveSpread(1),
                        !active || project.spreads.at(-1)?.id === active.id,
                      )}
                    </div>
                    <div className="stage-tools">
                      <button
                        className={`stage-preview ${preview ? "active" : ""}`}
                        aria-label="Preview"
                        aria-pressed={preview}
                        title={preview ? "Back to editing · Esc" : "Preview"}
                        disabled={!active}
                        onClick={() => setPreview(!preview)}
                      >
                        <Eye size={15} />
                        <span>Preview</span>
                      </button>
                      <button
                        className="stage-size"
                        disabled={preview}
                        onClick={() => openForm("settings")}
                      >
                        {project.pageWidth} × {project.pageHeight} in{" "}
                        <ChevronDown size={12} />
                      </button>
                      <span className="stage-divider" />
                      <span className="fit-label">Fit</span>
                      <button
                        className={`guide-toggle ${guides && !preview ? "active" : ""}`}
                        onClick={() => setGuides(!guides)}
                        disabled={preview}
                        aria-pressed={guides && !preview}
                      >
                        <Grid2X2 size={14} />
                        <span>
                          {guides && !preview ? "Guides on" : "Guides off"}
                        </span>
                      </button>
                      {buttonIcon(
                        <Settings2 size={16} />,
                        (
                          workspace === "studio"
                            ? studioInspectorOpen
                            : inspectorOpen
                        )
                          ? "Close inspector"
                          : "Open inspector",
                        () =>
                          workspace === "studio"
                            ? setStudioInspectorOpen(!studioInspectorOpen)
                            : setInspectorOpen(!inspectorOpen),
                        workspace === "focus" || preview,
                      )}
                      {buttonIcon(
                        <Maximize size={17} />,
                        "Toggle focus workspace",
                        () => toggleFocus(),
                      )}
                    </div>
                  </div>
                  <div
                    className="canvas-wrap"
                    ref={paperFit.ref}
                    onContextMenu={(e) => {
                      if (active) {
                        e.preventDefault();
                        showPageContext(
                          active.id,
                          e.clientX,
                          e.clientY,
                          (e.target as Element).closest<HTMLElement>(
                            ".interactive [data-id]",
                          )?.dataset.id,
                        );
                      }
                    }}
                  >
                    {active ? (
                      <AlbumCanvas
                        project={project}
                        spread={active}
                        urls={urls}
                        photos={photos}
                        selected={selectedFrame}
                        group={selectedFrames}
                        interactive={!preview && !active.locked}
                        guides={guides && !preview}
                        onSelect={(id, more) => {
                          selectFrame(id, more);
                          if (workspace === "studio")
                            setStudioInspectorOpen(true);
                        }}
                        onCrop={updateCrop}
                        onArrange={arrangeFrame}
                        transforming={transforming}
                        onTransform={(id) => {
                          if (id) setSelectedFrame(id);
                          setTransformed(id);
                        }}
                        onTake={(e, f) => {
                          const asset = project.assets.find(
                            (a) => a.id === f.assetId,
                          );
                          // A selected photo takes the others along.
                          carried.current = selectedFrames.includes(f.id)
                            ? selectedFrames
                            : [f.id];
                          placedDrag.start(e, {
                            id: f.id,
                            url: asset && urls[asset.version],
                            count: carried.current.length,
                          });
                        }}
                        paperSize={paperFit.size}
                      />
                    ) : (
                      <div className="first-spread">
                        <Images size={38} />
                        <h2>Every album starts with a moment.</h2>
                        <p>
                          Import your photos, then create your first spread.
                        </p>
                        <button
                          className="button primary"
                          onClick={() => addSpread()}
                        >
                          <Plus size={16} /> Create a spread
                        </button>
                      </div>
                    )}
                    {!!paperFit.size.width &&
                      !preview &&
                      workspace !== "focus" &&
                      ([-1, 1] as const).map((side) => {
                        const s = project.spreads[activeIndex + side];
                        const { width, height } = paperFit.size;
                        return (
                          s && (
                            // The arrows above do the same, so this is for the
                            // pointer only.
                            <button
                              key={side}
                              className="spread-peek"
                              tabIndex={-1}
                              aria-hidden
                              title={
                                side < 0 ? "Previous spread" : "Next spread"
                              }
                              style={{
                                width,
                                height,
                                left: `calc(50% + ${(side - 0.5) * width + side * peekGap}px)`,
                              }}
                              onClick={() => navigate(s.id)}
                              onContextMenu={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                              }}
                            >
                              <AlbumCanvas
                                project={project}
                                spread={s}
                                urls={urls}
                                photos={photos}
                              />
                            </button>
                          )
                        );
                      })}
                  </div>
                  {workspace === "focus" && (
                    <>
                      <button
                        className="focus-arrow previous"
                        aria-label="Previous spread in focus"
                        onClick={() => moveSpread(-1)}
                        disabled={
                          !active || project.spreads[0]?.id === active.id
                        }
                      >
                        <ChevronLeft size={26} />
                      </button>
                      <button
                        className="focus-arrow next"
                        aria-label="Next spread in focus"
                        onClick={() => moveSpread(1)}
                        disabled={
                          !active || project.spreads.at(-1)?.id === active.id
                        }
                      >
                        <ChevronRight size={26} />
                      </button>
                    </>
                  )}
                  {layoutDock}
                  {workspace === "focus" && (
                    <div className="focus-pagination" aria-label="Spreads">
                      {project.spreads.map((s, i) => (
                        <button
                          key={s.id}
                          aria-label={`Go to spread ${i + 1}`}
                          aria-current={
                            active?.id === s.id ? "true" : undefined
                          }
                          title={s.title}
                          onClick={() => navigate(s.id)}
                        />
                      ))}
                    </div>
                  )}
                </div>
              </div>
              <aside
                className={`inspector ${workspace === "essentials" && (single || inspectorOpen) ? "contextual open" : ""} ${inspectorOpen ? "requested" : ""}`}
                aria-label="Inspector"
                hidden={
                  workspace === "focus" ||
                  preview ||
                  // It would lie over the photo that is being moved.
                  (workspace === "essentials" &&
                    (!single || transforming) &&
                    !inspectorOpen) ||
                  (workspace === "studio" && !studioInspectorOpen)
                }
              >
                <div className="panel-title">
                  <span>
                    {frame
                      ? "Photo settings"
                      : workspace === "studio"
                        ? "Layouts & settings"
                        : "Spread settings"}
                  </span>
                  <button
                    className="icon-button"
                    aria-label="Close inspector"
                    onClick={() => {
                      setInspectorOpen(false);
                      if (workspace === "studio") setStudioInspectorOpen(false);
                      setSelectedFrame("");
                    }}
                  >
                    <X size={16} />
                  </button>
                </div>
                {frame && asset ? (
                  <>
                    <div className="inspector-image">
                      <Photo
                        url={urls[asset.version]}
                        alt={asset.filename}
                        status={photos[asset.version]}
                      />
                    </div>
                    <div className="inspector-filename">
                      {asset.filename}
                      <small>
                        {asset.width.toLocaleString()} ×{" "}
                        {asset.height.toLocaleString()} px
                      </small>
                    </div>
                    <div
                      className={`ppi-tag ${effectivePpi(asset, frame, project) < project.targetPpi ? "warn" : ""}`}
                    >
                      <CircleAlert size={13} />
                      {effectivePpi(asset, frame, project)} PPI effective
                    </div>
                    <div className="inspector-section">
                      <h3>Crop & position</h3>
                      <label className="slider-label">
                        Zoom{" "}
                        <span>
                          {(
                            fitCrop(asset, frame, project).width /
                            frame.crop.width
                          ).toFixed(1)}
                          ×
                        </span>
                      </label>
                      <input
                        aria-label="Crop zoom"
                        type="range"
                        min="1"
                        max="4"
                        step="0.05"
                        value={
                          fitCrop(asset, frame, project).width /
                          frame.crop.width
                        }
                        disabled={active.locked}
                        onChange={(e) =>
                          updateCrop(
                            frame.id,
                            zoomCrop(
                              asset,
                              frame,
                              project,
                              Number(e.target.value),
                            ),
                          )
                        }
                      />
                      <p className="helper">
                        Double-click the photo to move and resize it. Hold{" "}
                        {mac ? "⌥" : "Alt"} and drag to move it inside its
                        frame.
                      </p>
                      <button
                        className="button full"
                        disabled={active.locked}
                        onClick={() =>
                          updateCrop(frame.id, fitCrop(asset, frame, project))
                        }
                      >
                        <RotateCcw size={14} /> Reset crop
                      </button>
                    </div>
                    {project.spreads.length > 1 && (
                      <div className="inspector-section">
                        <label className="field-label">
                          Move to spread
                          <select
                            value=""
                            disabled={active.locked}
                            onChange={(e) =>
                              moveToSpread([frame.id], e.target.value)
                            }
                          >
                            <option value="" disabled>
                              Choose a spread…
                            </option>
                            {project.spreads.map((s) => {
                              const refused = refusal(s);
                              const count = s.frames.length;
                              return (
                                s.id !== active.id && (
                                  <option
                                    key={s.id}
                                    value={s.id}
                                    disabled={!!refused}
                                  >
                                    {spreadNumber(s.id)} ·{" "}
                                    {refused ??
                                      (count
                                        ? `${count} photo${count > 1 ? "s" : ""}`
                                        : "empty")}
                                  </option>
                                )
                              );
                            })}
                          </select>
                        </label>
                      </div>
                    )}
                    <div className="inspector-section">
                      <h3>Original photo</h3>
                      <button
                        className="button full"
                        onClick={() => {
                          choosePhotoFiles(asset);
                        }}
                      >
                        <Upload size={14} /> Refresh retouched photo
                      </button>
                      {asset.review && (
                        <button
                          className="button full"
                          onClick={() => {
                            const next = {
                              ...project,
                              assets: project.assets.map((a) =>
                                a.id === asset.id ? { ...a, review: false } : a,
                              ),
                            };
                            change(next);
                            notify(
                              "Review acknowledged for all usages of this photo.",
                            );
                          }}
                        >
                          <CheckCheck size={14} /> Confirm all crops reviewed
                        </button>
                      )}
                      <button
                        className="text-button danger"
                        disabled={active.locked}
                        title="Remove from this spread · Delete. The photo stays in the library."
                        onClick={() => removeFrames([frame.id])}
                      >
                        <Trash2 size={13} /> Remove from spread
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    {workspace === "studio" &&
                      active &&
                      active.frames.length > 0 && (
                        <section className="inspector-layouts">
                          <h3>
                            Layouts <small>{layoutOptions.length}</small>
                          </h3>
                          {arrangementSwitch}
                          <div className="quick-layouts">
                            {quickLayouts.map((item) => (
                              <button
                                key={item.key}
                                title={`Apply ${item.name}`}
                                aria-label={`Apply ${item.name}`}
                                disabled={active.locked || preview}
                                className={
                                  isApplied(item.spread) ? "active" : ""
                                }
                                onClick={() => applyLayout(item.spread)}
                              >
                                <AlbumCanvas
                                  project={project}
                                  spread={item.spread}
                                  urls={urls}
                                  photos={photos}
                                />
                              </button>
                            ))}
                          </div>
                          <button
                            className="button full"
                            onClick={() => setModal("layouts")}
                            disabled={active.locked || preview}
                          >
                            Browse {layoutOptions.length} layouts
                          </button>
                        </section>
                      )}
                    <div className="inspector-section">
                      <h3>The canvas</h3>
                      <label className="field-label">
                        Spread name
                        <input
                          value={active?.title || ""}
                          disabled={!active || active.locked}
                          onChange={(e) =>
                            active &&
                            changeSpread({ ...active, title: e.target.value })
                          }
                          placeholder="Name this moment"
                        />
                      </label>
                      <label className="field-label">
                        Page type
                        <select
                          value={active?.side || "spread"}
                          disabled={!active || active.locked}
                          onChange={(e) =>
                            setPageSide(
                              active?.id,
                              e.target.value as Spread["side"],
                            )
                          }
                        >
                          <option value="spread">Full spread</option>
                          <option value="opening">Opening · right page</option>
                          <option value="closing">Closing · left page</option>
                        </select>
                      </label>
                      <label className="background-row">
                        Background{" "}
                        <input
                          aria-label="Spread background"
                          type="color"
                          value={active?.background || "#ffffff"}
                          disabled={!active || active.locked}
                          onChange={(e) =>
                            active &&
                            changeSpread({
                              ...active,
                              background: e.target.value,
                            })
                          }
                        />
                        <span>{active?.background || "#ffffff"}</span>
                      </label>
                    </div>
                    <div className="inspector-section">
                      <h3>Fold protection</h3>
                      <div className="segmented">
                        <button
                          className={project.fold === "avoid" ? "active" : ""}
                          onClick={() => {
                            const next = {
                              ...project,
                              fold: "avoid" as const,
                            };
                            next.spreads = next.spreads.map((s) =>
                              s.locked ||
                              // By hand, and not across the fold.
                              (s.custom &&
                                allowsRects(s.frames, s.side, "avoid"))
                                ? s
                                : relayout(s, next, s.layout),
                            );
                            change(next);
                          }}
                        >
                          Avoid fold
                        </button>
                        <button
                          className={project.fold === "across" ? "active" : ""}
                          onClick={() => change({ ...project, fold: "across" })}
                        >
                          Across
                        </button>
                      </div>
                      <p className="helper">
                        Keep photographs clear of the center fold. Applies to
                        unlocked spreads.
                      </p>
                      <div className="spec-row">
                        <span>Safe zone</span>
                        <b>{project.safeZone} in</b>
                      </div>
                    </div>
                    <div className="inspector-section">
                      <button
                        className="button full"
                        disabled={!active}
                        onClick={() =>
                          active &&
                          changeSpread({ ...active, locked: !active.locked })
                        }
                      >
                        {active?.locked ? (
                          <UnlockKeyhole size={14} />
                        ) : (
                          <LockKeyhole size={14} />
                        )}{" "}
                        {active?.locked ? "Unlock spread" : "Lock spread"}
                      </button>
                      <p className="helper">
                        Locked spreads stay just as you left them.
                      </p>
                    </div>
                    <div className="inspector-tip">
                      <Leaf size={18} />
                      <p>
                        A little breathing room.
                        <br />
                        <span>Let your best moments speak.</span>
                      </p>
                    </div>
                  </>
                )}
              </aside>
              <section className="filmstrip" aria-label="Spread browser">
                <div className="filmstrip-heading">
                  <span>
                    Spreads{" "}
                    <b>
                      {chosenSpreads.length > 1 &&
                        `${chosenSpreads.length} of `}
                      {project.spreads.length}
                      {chosenSpreads.length > 1 && " selected"}
                    </b>
                  </span>
                  <div>
                    <button
                      className="icon-button remove-spread"
                      onClick={() => removeSpreads()}
                      disabled={preview || !unlocked.length}
                      aria-label={
                        unlocked.length > 1
                          ? `Remove ${unlocked.length} spreads`
                          : "Remove spread"
                      }
                      title={
                        !unlocked.length && active
                          ? "Unlock the spread to remove it"
                          : unlocked.length > 1
                            ? `Remove ${unlocked.length} spreads`
                            : "Remove spread"
                      }
                    >
                      <Trash2 size={15} />
                    </button>
                    <button
                      className="text-button"
                      onClick={() => addSpread()}
                      disabled={preview}
                    >
                      <Plus size={14} /> Add spread
                    </button>
                  </div>
                </div>
                <div className="spread-list" onWheel={scrollSideways}>
                  {project.spreads.map((s, i) => (
                    <Fragment key={s.id}>
                      {i > 0 && !preview && (
                        <div className="spread-gap">
                          <button
                            // The panel stays one Tab per spread; Add spread and
                            // Option+Shift+arrow do the same with the keyboard.
                            tabIndex={-1}
                            title="Add a spread here"
                            aria-label={`Add a spread between ${i} and ${i + 1}`}
                            onClick={() => addSpread(i)}
                          >
                            <span>
                              <Plus size={12} strokeWidth={3} />
                            </span>
                          </button>
                        </div>
                      )}
                      <button
                        className={`spread-thumb ${active?.id === s.id ? "active" : ""} ${chosenSpreads.length > 1 && chosenSpreads.includes(s) ? "chosen" : ""}`}
                        aria-pressed={
                          chosenSpreads.length > 1
                            ? chosenSpreads.includes(s)
                            : undefined
                        }
                        aria-current={active?.id === s.id ? "true" : undefined}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          showPageContext(s.id, e.clientX, e.clientY);
                        }}
                        onPointerDown={(e) => {
                          // With these keys a press selects or asks for the menu.
                          if (preview || e.metaKey || e.ctrlKey || e.shiftKey)
                            return;
                          spreadDrag.start(e, {
                            id: s.id,
                            count: spreadsWith(s.id).length,
                            content: (
                              <AlbumCanvas
                                project={project}
                                spread={s}
                                urls={urls}
                                photos={photos}
                              />
                            ),
                          });
                        }}
                        onClick={(e) => clickSpread(s.id, e)}
                        data-id={s.id}
                        title={`${s.title}${s.locked ? " · Locked" : ""}`}
                      >
                        <div>
                          <AlbumCanvas
                            project={project}
                            spread={s}
                            urls={urls}
                            photos={photos}
                          />
                          {s.locked && (
                            <LockKeyhole className="thumb-lock" size={11} />
                          )}
                        </div>
                        <span>
                          <b>{String(i + 1).padStart(2, "0")}</b>
                          {s.title}
                        </span>
                      </button>
                    </Fragment>
                  ))}
                  <button
                    className="add-spread-tile"
                    aria-label="New spread"
                    onClick={() => addSpread()}
                    disabled={preview}
                  >
                    <Plus size={20} />
                    <span>New spread</span>
                  </button>
                </div>
              </section>
            </div>
          </>
        )}
        {view === "storyboard" && (
          <section className="content-view">
            <div className="view-heading">
              <div>
                <h2>A story, spread by spread.</h2>
                <p>
                  Drag to reorder. Crops and photo references travel with every
                  spread.
                </p>
              </div>
              <button className="button primary" onClick={() => addSpread()}>
                <Plus size={16} /> Add spread
              </button>
            </div>
            <label className="story-density">
              Density{" "}
              <select
                aria-label="Storyboard columns"
                value={storyDensity}
                onChange={(e) => setStoryDensity(Number(e.target.value))}
              >
                <option value={2}>2 columns</option>
                <option value={3}>3 columns</option>
                <option value={4}>4 columns</option>
              </select>
              {chosenSpreads.length > 1 && (
                <span>
                  {chosenSpreads.length} of {project.spreads.length} selected
                </span>
              )}
            </label>
            <div className={`storyboard-grid density-${storyDensity}`}>
              {project.spreads.map((s, i) => (
                <article
                  className={`story-card ${active?.id === s.id ? "active" : ""} ${chosenSpreads.length > 1 && chosenSpreads.includes(s) ? "chosen" : ""}`}
                  onClick={(e) => {
                    if (!(e.target as Element).closest(".icon-button"))
                      clickSpread(s.id, e);
                  }}
                  onDoubleClick={(e) => {
                    if (
                      !(e.target as Element).closest(".icon-button") &&
                      pickFor(e, mac) === "only"
                    )
                      openCard(s.id);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    showPageContext(s.id, e.clientX, e.clientY);
                  }}
                  key={s.id}
                  data-id={s.id}
                >
                  <button
                    className="story-preview"
                    aria-label={`Spread ${i + 1}, ${s.title}`}
                    aria-pressed={
                      chosenSpreads.length > 1
                        ? chosenSpreads.includes(s)
                        : active?.id === s.id
                    }
                    title="Double-click to open"
                    onPointerDown={(e) => takeCard(e, s)}
                  >
                    <AlbumCanvas
                      project={project}
                      spread={s}
                      urls={urls}
                      photos={photos}
                    />
                  </button>
                  <div
                    className="story-card-info"
                    onPointerDown={(e) => {
                      if (!(e.target as Element).closest("button"))
                        takeCard(e, s);
                    }}
                  >
                    <span className="story-number">
                      {String(i + 1).padStart(2, "0")}
                    </span>
                    <div>
                      <strong>{s.title}</strong>
                      <small>
                        {s.frames.length} photos ·{" "}
                        {s.side === "spread"
                          ? "Full spread"
                          : s.side === "opening"
                            ? "Opening page"
                            : "Closing page"}
                      </small>
                    </div>
                    {buttonIcon(
                      s.locked ? (
                        <LockKeyhole size={15} />
                      ) : (
                        <UnlockKeyhole size={15} />
                      ),
                      s.locked ? "Unlock spread" : "Lock spread",
                      () => setLocked([s.id], !s.locked),
                    )}
                    {buttonIcon(<Copy size={15} />, "Duplicate spread", () =>
                      copySpreads([s.id]),
                    )}
                    {buttonIcon(
                      <Trash2 size={15} />,
                      "Delete spread",
                      () => removeSpreads([s.id]),
                      s.locked,
                    )}
                  </div>
                </article>
              ))}
            </div>
            {!project.spreads.length && (
              <div className="empty-view">
                <Images size={30} />
                <h2>Your storyboard is ready for its first moment.</h2>
                <button className="button" onClick={() => addSpread()}>
                  Create a spread
                </button>
              </div>
            )}
          </section>
        )}
        {view === "preflight" && (
          <section className="content-view">
            <div className="view-heading">
              <div>
                <h2>A little care before you share.</h2>
                <p>
                  Live checks across the whole album · Revision{" "}
                  {project.revision}
                </p>
              </div>
              <button
                className="button"
                onClick={() =>
                  void recheckPhotos().then(
                    () =>
                      notify(
                        "Preflight is up to date for the current revision.",
                      ),
                    (error) => notify(errorMessage(error)),
                  )
                }
              >
                <RotateCcw size={15} /> Run preflight
              </button>
            </div>
            <div className="check-summary">
              <div>
                <ShieldCheck size={22} />
                <span>
                  <strong>{errors.length}</strong> Errors
                </span>
              </div>
              <div>
                <CircleAlert size={22} />
                <span>
                  <strong>{warnings.length}</strong> Warnings
                </span>
              </div>
              <div>
                <Images size={22} />
                <span>
                  <strong>{project.spreads.length}</strong> Spreads checked
                </span>
              </div>
            </div>
            <div className="findings">
              {findingGroups.map(([reason, items]) => (
                <details
                  className="finding-group"
                  key={reason}
                  open={items.length === 1}
                >
                  <summary>
                    <span className={`finding-icon ${items[0].level}`}>
                      <CircleAlert size={18} />
                    </span>
                    <span>
                      <strong>
                        {reason === "ppi"
                          ? "Low resolution"
                          : reason === "review"
                            ? "Retouch crop review"
                            : reason === "missing"
                              ? "Missing originals"
                              : reason === "changed"
                                ? "Photos changed on disk"
                                : reason === "fold"
                                  ? "Fold protection"
                                  : reason === "empty"
                                    ? "Empty spreads"
                                    : items[0].title}
                      </strong>
                      <small>
                        {items.length > 1
                          ? `${items.length} placements · expand to review each frame`
                          : items[0].spreadId
                            ? "1 placement · expand for location"
                            : items[0].detail}
                      </small>
                    </span>
                    <b>{items.length > 1 ? items.length : items[0].level}</b>
                    <ChevronDown size={17} />
                  </summary>
                  <div>
                    {items.map((f) => {
                      const spread = project.spreads.find(
                          (s) => s.id === f.spreadId,
                        ),
                        frame = spread?.frames.find(
                          (frame) => frame.id === f.frameId,
                        ),
                        a = project.assets.find((a) => a.id === frame?.assetId);
                      return (
                        <button
                          key={f.id}
                          className={`finding ${f.level}`}
                          onClick={() => gotoFinding(f)}
                          disabled={!f.spreadId}
                        >
                          {a && (
                            <Photo
                              className="finding-thumbnail"
                              url={urls[a.version]}
                              alt={a.filename}
                              status={photos[a.version]}
                            />
                          )}
                          <span>
                            <strong>{f.title}</strong>
                            <small>
                              {spread &&
                                `Spread ${project.spreads.indexOf(spread) + 1}${frame ? ` · Frame ${spread.frames.indexOf(frame) + 1}` : ""} · `}
                              {f.detail}
                            </small>
                          </span>
                          {f.spreadId && <ArrowUpRight size={17} />}
                        </button>
                      );
                    })}
                  </div>
                </details>
              ))}
            </div>
          </section>
        )}
        {view === "retouch" && (
          <section className="content-view">
            <div className="view-heading">
              <div>
                <h2>The finishing touches.</h2>
                <p>
                  Every photo, every placement. Refresh an original to update
                  all its usages.
                </p>
              </div>
              <div className="heading-actions">
                <button className="button" onClick={() => void copyNames()}>
                  <Copy size={15} /> Copy filenames
                </button>
                <button
                  className="button primary"
                  onClick={() =>
                    void saveText(
                      retouchCsv(project),
                      "text/csv;charset=utf-8",
                      "foliq-retouch-usages.csv",
                    )
                  }
                >
                  <Download size={15} /> Export CSV
                </button>
              </div>
            </div>
            <div className="retouch-search">
              <Search size={17} />
              <input
                aria-label="Search retouch filenames"
                placeholder="Search filenames…"
                value={retouchSearch}
                onChange={(e) => setRetouchSearch(e.target.value)}
              />
            </div>
            <div className="retouch-table">
              <div className="table-head">
                <span>PHOTO</span>
                <span>USED ON SPREADS</span>
                <span>SOURCE</span>
                <span>ACTION</span>
              </div>
              {project.assets
                .filter(
                  (a) =>
                    used.has(a.id) &&
                    a.filename
                      .toLowerCase()
                      .includes(retouchSearch.toLowerCase()),
                )
                .map((a) => {
                  const usages = project.spreads.flatMap((s, i) =>
                    s.frames
                      .filter((f) => f.assetId === a.id)
                      .map((f) => ({ spread: s, index: i, frame: f })),
                  );
                  return (
                    <div className="table-row" key={a.id}>
                      <div className="retouch-photo">
                        <Photo
                          url={urls[a.version]}
                          alt=""
                          status={photos[a.version]}
                        />
                        <span>
                          <b>{a.filename}</b>
                          <small>{a.path}</small>
                        </span>
                      </div>
                      <div className="usage-chips">
                        {usages.map((u) => (
                          <button
                            key={u.frame.id}
                            onClick={() => {
                              navigate(u.spread.id);
                              setSelectedFrame(u.frame.id);
                              setView("editor");
                            }}
                          >
                            {String(u.index + 1).padStart(2, "0")}
                          </button>
                        ))}
                      </div>
                      <span className="source-dimensions">
                        {a.width} × {a.height}
                        <small>
                          {!urls[a.version]
                            ? problemLabel(photos[a.version])
                            : a.review
                              ? "Crop review required"
                              : "Original available"}
                        </small>
                      </span>
                      <button
                        className="button"
                        onClick={() => {
                          choosePhotoFiles(a);
                        }}
                      >
                        <Upload size={13} /> Refresh
                      </button>
                    </div>
                  );
                })}
            </div>
            <div className="notice">
              <FileCheck2 size={18} />
              <p>
                The CSV includes every frame, including repeated photos with
                different crops. Refreshing a photo with the same proportions
                preserves its crops. Changed proportions are flagged for review.
              </p>
            </div>
          </section>
        )}
      </main>
      {photoDrag.ghost}
      {placedDrag.ghost}
      {spreadDrag.ghost}
      {cardDrag.ghost}
      {filesOver && !modal && !busy && (
        <div className="files-over" aria-hidden>
          <span>Drop to add to your photos</span>
        </div>
      )}
      <Marquee
        mac={mac}
        enabled={
          (view === "editor" || view === "storyboard") &&
          !preview &&
          !modal &&
          !pageContext &&
          !busy
        }
        selected={selectedIn}
        onSelect={selectMarquee}
      />
      {pageContext && (
        <ContextMenu
          {...pageContext}
          key={`${pageContext.x},${pageContext.y}`}
          label={
            pageContext.assetId
              ? "Photo of the library"
              : pageContext.frameId
                ? "Photo"
                : "Spread"
          }
          groups={
            pageContext.assetId
              ? assetCommands(pageContext.assetId)
              : [
                  ...(pageContext.frameId
                    ? frameCommands(pageContext.frameId)
                    : spreadCommands(pageContext.id)),
                  sideCommands(pageContext.id),
                ]
          }
          onClose={closeContext}
        />
      )}
      {modal && (
        <ModalShell
          title={
            modal === "new"
              ? "Start a new story"
              : modal === "settings"
                ? "Album settings"
                : modal === "layouts"
                  ? "A place for every moment"
                  : modal === "export"
                    ? exportKind === "print"
                      ? "Export for print"
                      : "Ready to share your story?"
                    : modal === "replace"
                      ? "Replace the current album?"
                      : modal === "unsaved"
                        ? `Save changes to “${project.name}”?`
                        : modal === "convert"
                          ? "Convert to linked photos"
                          : modal === "page"
                            ? `${pageChange?.side === "closing" ? "A closing" : "An opening"} page holds one photo`
                            : modal === "remove"
                              ? "Remove photos that are in use?"
                              : modal === "projects"
                                ? "Foliq Studio"
                                : "Made for the stories that matter."
          }
          subtitle={
            modal === "layouts"
              ? arrangement === "fit"
                ? "The layouts that suit these photos come first. Photos may change places."
                : "The layouts that suit these photos come first. Your photo order stays the same."
              : modal === "export"
                ? `${exportKind === "print" ? "Full resolution" : "Screen proof"} · Revision ${project.revision}`
                : undefined
          }
          onClose={
            modal === "replace"
              ? keepCurrentAlbum
              : modal === "unsaved" || modal === "convert"
                ? cancelSwitch
                : closeModal
          }
          wide={modal === "layouts"}
          cover={modal === "projects"}
        >
          {modal === "projects" && (
            <Projects
              project={project}
              status={status === "Saved" ? statusDetail : status}
              busy={!!busy}
              onContinue={closeModal}
              onNew={() => void requestSwitch("new")}
              onOpen={() => void requestSwitch("open")}
              onOpenRecent={(recent) => void requestSwitch(recent)}
            />
          )}
          {(modal === "new" || modal === "settings") && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                saveForm();
              }}
            >
              <label className="field-label">
                Album name
                <input
                  required
                  maxLength={120}
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </label>
              <label className="field-label">
                Client / collection
                <input
                  maxLength={180}
                  value={form.client}
                  onChange={(e) => setForm({ ...form, client: e.target.value })}
                  placeholder="e.g. Amelia & James · 14 June 2026"
                />
              </label>
              <div className="form-grid">
                <label className="field-label">
                  Page width (in)
                  <input
                    type="number"
                    min="1"
                    max="30"
                    step="0.01"
                    required
                    value={form.width}
                    onChange={(e) =>
                      setForm({ ...form, width: Number(e.target.value) })
                    }
                  />
                </label>
                <label className="field-label">
                  Page height (in)
                  <input
                    type="number"
                    min="1"
                    max="30"
                    step="0.01"
                    required
                    value={form.height}
                    onChange={(e) =>
                      setForm({ ...form, height: Number(e.target.value) })
                    }
                  />
                </label>
                <label className="field-label">
                  Safe zone (in)
                  <input
                    type="number"
                    min="0"
                    max="2"
                    step="0.01"
                    required
                    value={form.safeZone}
                    onChange={(e) =>
                      setForm({ ...form, safeZone: Number(e.target.value) })
                    }
                  />
                </label>
              </div>
              <label className="field-label">
                Target print PPI
                <input
                  type="number"
                  min="72"
                  max="600"
                  required
                  value={form.targetPpi}
                  onChange={(e) =>
                    setForm({ ...form, targetPpi: Number(e.target.value) })
                  }
                />
              </label>
              <div className="notice">
                <Images size={18} />
                <p>
                  Full spread: {form.width * 2} × {form.height} inches.
                  {modal === "new"
                    ? // On desktop, unsaved work was settled before this form.
                      desktop
                      ? ""
                      : " The current album remains available through Undo. Download a portable backup to keep it independently."
                    : " Changing page dimensions refits photo crops."}
                </p>
              </div>
              <div className="modal-actions">
                <button type="button" className="button" onClick={closeModal}>
                  Cancel
                </button>
                <button className="button primary" type="submit">
                  {modal === "new" ? "Create album" : "Save settings"}{" "}
                  <ArrowRight size={15} />
                </button>
              </div>
            </form>
          )}
          {modal === "layouts" && active && (
            <>
              <div className="layout-browser-toolbar">
                <span>
                  {layoutOptions.length} distinct layouts ·{" "}
                  {active.frames.length} photos ·{" "}
                  {project.fold === "avoid" ? "Fold protected" : "Across fold"}
                </span>
                {arrangementSwitch}
                <div
                  className="segmented layout-filters"
                  role="group"
                  aria-label="Filter layouts"
                >
                  {(
                    [
                      ["all", "All"],
                      ["bleed", "Full Bleed"],
                      ["favourites", "Favourites"],
                    ] as const
                  ).map(([filter, label]) => (
                    <button
                      key={filter}
                      aria-pressed={layoutFilter === filter}
                      className={layoutFilter === filter ? "active" : ""}
                      onClick={() => setLayoutFilter(filter)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              {layoutFilter === "bleed" && (
                <p className="layout-note">
                  Photos reach the outside trim edges.{" "}
                  {active.side === "spread" && project.fold === "avoid"
                    ? "The center gutter stays clear. Choose Across under Fold protection to fill across it."
                    : ""}
                </p>
              )}
              <div className="layout-gallery">
                {visibleLayouts.map((item, i) => (
                  <button
                    className={`layout-choice ${isApplied(item.spread) ? "active" : ""}`}
                    aria-pressed={isApplied(item.spread)}
                    key={item.key}
                    onClick={() => {
                      applyLayout(item.spread);
                      closeModal();
                    }}
                  >
                    <AlbumCanvas
                      project={project}
                      spread={item.spread}
                      urls={urls}
                      photos={photos}
                    />
                    <span>
                      {item.name}
                      {layoutFilter === "all" && !i && <em>Best match</em>}
                      {isApplied(item.spread) && <Check size={14} />}
                    </span>
                  </button>
                ))}
                {!visibleLayouts.length && (
                  <p className="helper">
                    {layoutFilter === "favourites"
                      ? "No favourite matches yet. Save a layout with the star in the dock."
                      : "No layouts match this filter."}
                  </p>
                )}
              </div>
              {savedTemplates.length > 0 && (
                <>
                  <h3 className="template-heading">Your templates</h3>
                  <div className="saved-templates">
                    {savedTemplates.map((t, i) => (
                      <button
                        key={i}
                        className="button"
                        disabled={!fitTemplate(t.rects)}
                        onClick={() => {
                          const option = fitTemplate(t.rects);
                          if (option) applyLayout(option.spread);
                          closeModal();
                        }}
                      >
                        <LayoutTemplate size={15} />
                        {t.name} · {t.rects.length} photos
                      </button>
                    ))}
                  </div>
                </>
              )}
              <p className="helper">
                Layouts follow the album’s fold protection setting. A spread
                supports 1–8 photos.
              </p>
            </>
          )}
          {exportCheck && (
            <>
              {exportKind === "proof" && (
                <div className="export-proof-card">
                  <div className="export-icon">
                    <FileImage size={27} />
                  </div>
                  <div>
                    <h3>A beautiful screen proof.</h3>
                    <p>
                      JPEG previews for review. Originals and crops stay intact.
                    </p>
                  </div>
                </div>
              )}
              <label className="field-label">
                Export scope
                <select
                  value={exportScope}
                  onChange={(e) =>
                    setExportScope(e.target.value as "all" | "current")
                  }
                >
                  <option value="all">
                    Entire album · {project.spreads.length} spreads ·{" "}
                    {exportKind === "print" ? "folder of JPEGs" : "ZIP"}
                  </option>
                  <option value="current">Current spread · JPEG</option>
                </select>
              </label>
              {exportKind === "print" ? (
                <label className="field-label">
                  Resolution (PPI)
                  <input
                    type="number"
                    min={printPpi.least}
                    max={printPpi.most}
                    step={1}
                    value={ppiForPrint}
                    onChange={(e) => setPpiForPrint(e.target.value)}
                  />
                </label>
              ) : (
                <label className="field-label">
                  Screen proof resolution
                  <select
                    value={proofPpi}
                    onChange={(e) => setProofPpi(Number(e.target.value))}
                  >
                    <option value={72}>72 proof PPI · lightweight</option>
                    <option value={100}>100 proof PPI · recommended</option>
                    <option value={150}>150 proof PPI · detailed</option>
                  </select>
                </label>
              )}
              <div
                className={`export-check ${exportCheck.errors.length ? "has-errors" : ""}`}
              >
                <ShieldCheck size={19} />
                <div>
                  <b>
                    {exportCheck.errors.length
                      ? `${exportCheck.errors.length} ${exportCheck.errors.length === 1 ? "error" : "errors"} must be resolved`
                      : exportKind === "proof"
                        ? "Ready for a screen proof"
                        : uncheckedColors.length
                          ? "Checking the photos…"
                          : exportCheck.warnings.length
                            ? "Look at this before you print"
                            : "No problems found"}
                  </b>
                  <span>
                    {exportKind === "print"
                      ? exportCheck.errors.length
                        ? exportCheck.errors[0].detail
                        : sumUp(project, exportCheck.warnings)
                      : `${exportCheck.warnings.length} ${exportCheck.warnings.length === 1 ? "warning" : "warnings"}${exportScope === "all" ? " · report included with album ZIP" : ""}`}
                  </span>
                </div>
                <button
                  className="text-button"
                  onClick={() => {
                    setView("preflight");
                    closeModal();
                  }}
                >
                  Review <ArrowUpRight size={13} />
                </button>
              </div>
              <div className="notice">
                <CircleAlert size={18} />
                <p>
                  {exportKind === "print"
                    ? "sRGB files. Test on copies. Not lab-certified. Do not send production jobs without validation."
                    : "A watermarked screen proof, not for print."}
                </p>
              </div>
              <div className="modal-actions">
                <button className="button" onClick={closeModal}>
                  Keep editing
                </button>
                <button
                  className="button primary"
                  disabled={
                    !!exportCheck.errors.length ||
                    !!uncheckedColors.length ||
                    !!busy
                  }
                  onClick={() => void exportAlbum()}
                >
                  <Download size={16} />{" "}
                  {exportKind === "proof"
                    ? "Export proof"
                    : exportCheck.warnings.length
                      ? "Export anyway"
                      : "Export"}
                </button>
              </div>
            </>
          )}
          {modal === "convert" && (
            <>
              <p>
                This project contains its photos. Foliq can save a new, small
                project file and copy the photos to a folder beside it. Later
                retouches can then be picked up from that folder.
              </p>
              <div className="notice">
                <CircleAlert size={18} />
                <p>
                  {file ? `${file.name} stays as it is. ` : ""}
                  Keep the new project file and its photo folder together. Undo
                  steps that use other photos are cleared.
                </p>
              </div>
              <div className="modal-actions">
                <button
                  className="button"
                  onClick={() => {
                    if (savingFile.current) stopConverting.current = true;
                    else closeModal();
                  }}
                >
                  {busy ? "Stop" : "Cancel"}
                </button>
                <button
                  className="button primary"
                  disabled={!!busy}
                  onClick={() => void convert()}
                >
                  <FolderOutput size={16} /> {busy || "Choose where to save…"}
                </button>
              </div>
            </>
          )}
          {modal === "unsaved" && (
            <>
              <p>
                {file
                  ? `${file.name} does not contain your latest changes.`
                  : "This project has not been saved to a file yet."}{" "}
                {switchTo !== "quit"
                  ? `Your changes will be lost if you don’t save before ${switchTo === "new" ? "starting a new" : "opening another"} project.`
                  : recovered
                    ? "If you quit without saving, Foliq keeps this work on this Mac and shows it when you open the app again."
                    : "The recovery copy could not be written, so your changes will be lost if you quit without saving."}
              </p>
              <div className="modal-actions">
                <button
                  className="button"
                  disabled={!!busy}
                  onClick={cancelSwitch}
                >
                  Cancel
                </button>
                <button
                  className="button"
                  disabled={!!busy}
                  onClick={() => continueSwitch(switchTo)}
                >
                  {switchTo === "quit" ? "Quit without saving" : "Don’t save"}
                </button>
                <button
                  className="button primary"
                  disabled={!!busy}
                  onClick={async () => {
                    if (await saveToFile("save")) continueSwitch(switchTo);
                  }}
                >
                  <Save size={16} /> Save
                </button>
              </div>
            </>
          )}
          {modal === "remove" && removal && (
            <>
              <p>
                {removal.ids.length > 1
                  ? `${removal.placed} of these ${removal.ids.length} photos ${removal.placed > 1 ? "are" : "is"}`
                  : "This photo is"}{" "}
                on {removal.changed} spread{removal.changed > 1 ? "s" : ""}, and
                will be taken off there too.
                {removal.kept > 0 &&
                  ` ${removal.kept} on locked spreads will stay.`}{" "}
                Your original files stay where they are.
              </p>
              <div className="modal-actions">
                <button className="button" onClick={closeModal}>
                  Cancel
                </button>
                <button
                  className="button primary"
                  onClick={() => {
                    setModal(null);
                    removeFromLibrary(removal.ids, true);
                  }}
                >
                  Remove{" "}
                  {removal.ids.length - removal.kept > 1
                    ? `${removal.ids.length - removal.kept} photos`
                    : "photo"}
                </button>
              </div>
            </>
          )}
          {modal === "page" && pageChange && turned && (
            <>
              <p>
                What should happen to the other{" "}
                {turned.frames.length > 2
                  ? `${turned.frames.length - 1} photos`
                  : "photo"}
                ?
              </p>
              <ul className="page-choices">
                <li>
                  <strong>
                    {pageChange.side === "opening"
                      ? "Move to next spread"
                      : "Move to spread before"}
                  </strong>{" "}
                  {pageChange.side === "opening"
                    ? "The first photo stays. The spreads after this page are designed again, three photos to a spread, in the same order. Locked spreads do not change."
                    : "The last photo stays. The others go on the spread in front of this page, or on a new one."}
                </li>
                <li>
                  <strong>Take off</strong> The first photo stays. The others
                  are still in your library, and no other spread changes.
                </li>
              </ul>
              <div className="modal-actions">
                <button className="button" onClick={closeModal}>
                  Cancel
                </button>
                <button
                  className="button"
                  onClick={() => {
                    setModal(null);
                    takePhotosOff(turned, pageChange.side);
                  }}
                >
                  Take off
                </button>
                <button
                  className="button primary"
                  onClick={() => movePhotosOn(turned.id, pageChange.side)}
                >
                  {pageChange.side === "opening"
                    ? "Move to next spread"
                    : "Move to spread before"}
                </button>
              </div>
            </>
          )}
          {modal === "replace" && incoming && (
            <>
              <p>
                Opening “{incoming.project.name}” replaces “{project.name}” and
                its undo history. This cannot be undone.
              </p>
              <div className="notice">
                <CircleAlert size={18} />
                <p>
                  Save a backup first if you want to keep the current album.
                </p>
              </div>
              <div className="modal-actions">
                <button
                  className="button"
                  disabled={!!busy}
                  onClick={keepCurrentAlbum}
                >
                  Cancel
                </button>
                <button
                  className="button"
                  disabled={!!busy}
                  onClick={() => void backup()}
                >
                  <Download size={16} /> Save backup
                </button>
                <button
                  className="button primary"
                  disabled={!!busy}
                  onClick={() => void replaceAlbum(incoming)}
                >
                  Replace album
                </button>
              </div>
            </>
          )}
          {modal === "about" && (
            <>
              <div className="about-logo">
                <Leaf size={38} />
                <h1>foliq.</h1>
                <span>STUDIO ALPHA 0.1</span>
              </div>
              <p className="about-copy">
                A quiet space to turn photographs into stories. This first
                working build keeps your album and imported originals on this
                device, with undo history and portable backups.
              </p>
              <div className="notice">
                <HardDrive size={18} />
                <p>
                  {desktop
                    ? "Save your project to a file with ⌘S. Changes since the last save are kept on this device for recovery only. Legacy migration and print color management are still in development."
                    : "Browser data can be cleared by your browser or operating system. Download portable backups regularly. The native desktop shell is scaffolded; native storage, legacy migration and print color management are still in development."}
                </p>
              </div>
              <h3 className="shortcut-heading">Keyboard shortcuts</h3>
              <dl className="shortcuts">
                {shortcuts.map(([keys, action]) => (
                  <div key={keys}>
                    <dt>{keys}</dt>
                    <dd>{action}</dd>
                  </div>
                ))}
              </dl>
              <p className="helper">
                Sample wedding photographs: Unsplash. Demo photos are bundled
                locally; the editor makes no cloud uploads.
              </p>
              <div className="modal-actions">
                <button className="button primary" onClick={closeModal}>
                  Back to your story <ArrowRight size={15} />
                </button>
              </div>
            </>
          )}
        </ModalShell>
      )}
      {toast && (
        <div className="toast" role="status">
          <Check size={17} />
          <span>{toast}</span>
          <button
            aria-label="Dismiss notification"
            onClick={() => setToast("")}
          >
            <X size={15} />
          </button>
        </div>
      )}
      {busy && modal !== "convert" && (
        <div className="busy-indicator" role="status">
          <span className="spinner" />
          {busy}
          {modal === "export" && (
            <button
              className="text-button"
              onClick={() => exporting.current?.abort()}
            >
              Stop
            </button>
          )}
        </div>
      )}
    </div>
  );
}
