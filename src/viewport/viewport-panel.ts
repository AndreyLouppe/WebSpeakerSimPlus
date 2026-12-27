// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * `<wss-viewport-panel>` Lit 3 Web Component stacking WebGL2 SPL Heatmap + HiDPI 2D CAD overlay
 * for Plan and Section views.
 */

import { DualCanvasController } from 'stagebus/canvas';
import { sbusTokensCss } from 'stagebus/ui';
import { LitElement, css, html, type PropertyValues } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import {
  isOnLayoutPicture,
  layoutPictureBounds,
  resolveLayoutPicture,
  visibleLayoutPicture,
  worldToLayoutPixel,
  type LayoutPixel,
} from '../model/layout-pictures.js';
import { listActiveTexts } from '../model/object-sets.js';
import { legendBarCorner } from './cad-grid-ruler.js';
import { resolveEffectiveSplRange, type ProjectStore } from '../model/project-store.js';
import {
  describeSectionPlane,
  resolveSectionPlane,
  sectionToWorld,
  worldToSection,
  type SectionPlane,
} from '../model/section-plane.js';
import { pictureBandText, pictureFileName } from '../export/picture-caption.js';
import '../export/picture-button.js';
import type { DrawnPicture, FineMapProvider, PictureDrawer } from '../export/picture-button.js';
import { renderViewPicture } from '../export/view-picture.js';
import type { SimulationSnapshot } from '../physics/sim-controller.js';
import { paintViewportCadOverlay, type ViewportMode } from './canvas-cad-painter.js';
import { GlHeatmapRenderer } from './gl-heatmap-renderer.js';
import { decodeLayoutImage, LayoutPictureLayer } from './layout-picture-layer.js';
import { draggablePicture } from './layout-picture-gestures.js';
import { drawScalePoints, ScalePicker, type ScalePoints } from './scale-picker.js';
import {
  createSplayGapEvent,
  findSplayGapAt,
  type SplayRegionShape,
} from './splay-region-overlay.js';
import { selectHeatmapGrid, type HeatmapGridInput } from './software-heatmap.js';
import {
  fitCameraToWorldBox,
  sampleScalarGridBilinear,
  screenToWorld,
  uniteBoxes,
  zoomCameraAtScreenPoint,
  type ViewportCamera2D,
  type WorldBox,
  type WorldPoint2D,
} from './viewport-coords.js';
import { formatFixed, formatShort } from '../model/format-number.js';
import { hitTestViewport, ViewportGestureController } from './viewport-interaction.js';

const PLANE_KEYS = ['xM', 'yM', 'angleDeg', 'dMin', 'dMax'] as const;

@customElement('wss-viewport-panel')
/** Interactive 2D Plan/Section viewport combining a WebGL2 SPL heatmap and CAD overlay canvas. */
export class WssViewportPanel extends LitElement {
  static styles = [
    sbusTokensCss,
    css`
      :host {
        display: flex;
        flex-direction: column;
        position: relative;
        width: 100%;
        height: 100%;
        min-height: 140px;
        background: var(--sbus-bg-app);
        font-family: var(--_sbus-font-sans);
        font-variant-numeric: tabular-nums;
        border: 1px solid var(--sbus-border-subtle);
        border-radius: var(--sbus-radius-md);
        overflow: hidden;
        user-select: none;
      }

      .vp-header {
        container-type: inline-size;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        box-sizing: border-box;
        min-height: 35px;
        padding: 4px 6px 4px 12px;
        background: var(--sbus-bg-header);
        border-bottom: 1px solid var(--sbus-border-subtle);
        font-size: 12px;
        color: var(--sbus-text-secondary);
        z-index: 3;
      }

      /* Always one line high: a second one would move the map under the pointer */
      .vp-title {
        flex: 1;
        min-width: 0;
        font-weight: 600;
        color: var(--sbus-text-primary);
        display: flex;
        align-items: center;
        gap: 8px;
      }

      .vp-title > span {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      /* The title gives up its room first: a reading shrunk by a hair would already show "…" */
      .vp-title > .cursor-readout {
        flex-shrink: 0;
        max-width: calc(100% - 8px);
      }

      .vp-controls {
        flex-shrink: 0;
        display: flex;
        align-items: center;
        gap: 6px;
      }

      .cursor-readout {
        font-size: 12px;
        font-weight: 400;
        color: var(--sbus-text-muted);
      }

      @container (max-width: 410px) {
        .in-venue {
          display: none;
        }
      }

      .cursor-spl {
        color: var(--sbus-text-primary);
        font-weight: 600;
      }

      .vp-btn {
        min-height: 26px;
        padding: 2px 9px;
        border: 0;
        border-radius: var(--sbus-radius-sm);
        background: transparent;
        color: var(--sbus-text-secondary);
        font: inherit;
        font-size: 12px;
        cursor: pointer;
      }

      .vp-btn:hover,
      .vp-btn[data-active='true'] {
        background: var(--sbus-bg-hover);
        color: var(--sbus-text-primary);
      }

      .vp-btn[data-active='true'] {
        box-shadow: inset 0 -2px 0 var(--sbus-accent);
      }

      .vp-btn:focus-visible {
        outline: 2px solid var(--sbus-accent-bright);
        outline-offset: 1px;
      }

      .canvas-stage {
        position: relative;
        flex: 1;
        width: 100%;
        height: 100%;
        overflow: hidden;
        cursor: crosshair;
        /* Otherwise the browser takes a finger that moves for a scroll and ends the drag */
        touch-action: none;
      }

      /* The maps are as wide as the phone: a finger scrolls the page, unless it is on the selected object */
      @media (max-width: 720px) {
        .canvas-stage {
          touch-action: pan-y;
        }
      }

      canvas {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        display: block;
      }

      .cad-canvas {
        z-index: 2;
      }

      .picture-layer {
        position: absolute;
        inset: 0;
        overflow: hidden;
        background: #060911;
        pointer-events: none;
      }

      .picture-layer img {
        position: absolute;
        inset: 0 auto auto 0;
        max-width: none;
        transform-origin: 0 0;
      }

      .scale-hint {
        position: absolute;
        z-index: 3;
        top: 8px;
        left: 50%;
        transform: translateX(-50%);
        width: max-content;
        max-width: calc(100% - 16px);
        padding: 5px 10px;
        border: 1px solid var(--_sbus-border-strong);
        border-radius: var(--_sbus-radius-md);
        background: var(--_sbus-bg-elevated);
        color: var(--_sbus-text-primary);
        font-size: 12px;
        text-align: center;
        pointer-events: none;
      }

      .picture-layer[hidden],
      .picture-layer img[hidden] {
        display: none;
      }
    `,
  ];

  @property({ type: String })
  public mode: ViewportMode = 'plan';

  @property({ attribute: false })
  public store!: ProjectStore;

  @property({ attribute: false })
  public snapshot: SimulationSnapshot | null = null;

  @property({ type: Number })
  public revision = 0;

  /** Gives the fine map of the scene as it is, for a picture. */
  @property({ attribute: false })
  public whenFineMap!: FineMapProvider;

  /** While the scale of the picture of this view is being set: the view shows the picture alone. */
  @property({ attribute: false })
  public scalePoints: ScalePoints | null = null;

  /** Gets each point that is clicked on the picture during `scalePoints`. */
  @property({ attribute: false })
  public onScalePoint: ((pixel: LayoutPixel) => void) | null = null;

  /** What lies between the aims of the selected line array, for the section; empty without one. */
  @property({ attribute: false })
  public splayRegions: readonly SplayRegionShape[] = [];

  /** The one that is highlighted here, in the graph and in the inspector. */
  @property({ attribute: false })
  public splayGap: number | null = null;

  /** Parts of the reading under the pointer. A narrow view leaves out `inVenue`, to keep the level. */
  @state()
  private hoverPlace: {
    readonly across: string;
    readonly inVenue?: string;
    readonly up: string;
  } | null = null;

  @state()
  private hoverSplText = '';

  /** While the object that the section follows is dragged in it. */
  @state()
  private movedText = '';

  @state()
  private rulerActive = false;

  private glRenderer: GlHeatmapRenderer | null = null;
  private pictureLayer: LayoutPictureLayer | null = null;
  private gestures: ViewportGestureController | null = null;
  private readonly scalePicker = new ScalePicker(
    (camera) => {
      this.camera = camera;
      this.stageController.requestRepaint();
    },
    (px, py) => this.pickScalePoint(px, py),
  );
  /** The framing to go back to after `Set scale`, and its project. */
  private framingBefore: {
    readonly camera: ViewportCamera2D | null;
    readonly sceneId: string | null;
    readonly metersPerPixel: number | undefined;
  } | null = null;
  private subscribedStore: ProjectStore | null = null;
  private unsubscribeStore: (() => void) | null = null;

  private camera: ViewportCamera2D | null = null;
  private lastFittedSceneId: string | null = null;
  /** The camera as `Fit` left it: another one was chosen by hand. */
  private fittedCamera: ViewportCamera2D | null = null;
  /** Where the section was at the last change. */
  private sectionPlane: SectionPlane | null = null;
  /** The pointer that drags. A second finger would make the object jump from one to the other. */
  private activePointerId: number | null = null;
  /** Off beside a map that shows the same scale already. */
  @property({ type: Boolean, attribute: 'without-legend' })
  public withoutLegend = false;

  /** The last gap that was told. */
  private pointedGap: number | null = null;
  private pointerDownPos: { readonly x: number; readonly y: number } | null = null;

  /** The finger that is down scrolls the page or taps, on a phone. */
  private isPageFinger = false;

  private isInsideLegendBar(px: number, py: number): boolean {
    const { cssWidth, cssHeight } = this.stageController.dimensions;
    const { relative } = resolveEffectiveSplRange(
      this.store.colormap,
      this.snapshot?.planGrid?.stats,
    );
    const corner = legendBarCorner(relative !== undefined);
    return (
      !this.withoutLegend &&
      !this.rulerActive &&
      !this.scalePoints &&
      cssWidth > 220 &&
      cssHeight > 60 &&
      px >= cssWidth - corner.width &&
      py >= cssHeight - corner.height
    );
  }

  private readonly stageController = new DualCanvasController(this, {
    maxDevicePixelRatio: 2,
    onResize: () => {
      if (!this.camera && this.store) {
        this.fitView();
        this.lastFittedSceneId = this.store.scene.id;
      }
    },
    onPaint: () => this.paintNow(),
    onContextRestored: () => {
      const glCanvas = this.stageController.underlayCanvas;
      if (glCanvas) {
        this.glRenderer?.dispose();
        this.glRenderer = new GlHeatmapRenderer(glCanvas);
      }
    },
  });

  protected firstUpdated(): void {
    const glCanvas = this.renderRoot.querySelector('.gl-canvas') as HTMLCanvasElement | null;
    const cadCanvas = this.renderRoot.querySelector('.cad-canvas') as HTMLCanvasElement | null;
    const stage = this.renderRoot.querySelector('.canvas-stage') as HTMLElement | null;
    const pictureHost = this.renderRoot.querySelector<HTMLElement>('.picture-layer');

    if (glCanvas) {
      this.glRenderer = new GlHeatmapRenderer(glCanvas);
    }

    if (this.store) {
      this.gestures = new ViewportGestureController(
        this.mode,
        this.store,
        (nextCam) => {
          this.camera = nextCam;
          this.stageController.requestRepaint();
        },
        () => this.stageController.requestRepaint(),
      );
    }

    if (pictureHost) {
      this.pictureLayer = new LayoutPictureLayer(pictureHost, () =>
        this.stageController.requestRepaint(),
      );
    }

    if (stage && glCanvas && cadCanvas) {
      this.stageController.attach(stage, glCanvas, cadCanvas);
    }
  }

  public disconnectedCallback(): void {
    super.disconnectedCallback();
    this.gestures?.onPointerCancel();
    if (this.unsubscribeStore) {
      this.unsubscribeStore();
      this.unsubscribeStore = null;
      this.subscribedStore = null;
    }
    this.stageController.detach();
    this.glRenderer?.dispose();
    this.pictureLayer?.dispose();
  }

  protected updated(changed: PropertyValues<this>): void {
    if (this.store !== this.subscribedStore) {
      if (this.unsubscribeStore) {
        this.unsubscribeStore();
        this.unsubscribeStore = null;
      }
      this.subscribedStore = this.store ?? null;
      if (this.subscribedStore) {
        this.sectionPlane = null;
        this.unsubscribeStore = this.subscribedStore.subscribe(() => {
          this.followSection();
          this.requestUpdate();
          this.stageController.requestRepaint();
        });
      }
    }

    const { cssWidth, cssHeight } = this.stageController.dimensions;
    if (this.store && cssWidth > 0 && cssHeight > 0) {
      if (!this.camera || this.lastFittedSceneId !== this.store.scene.id) {
        this.fitView();
        this.lastFittedSceneId = this.store.scene.id;
      }
    }
    this.followSection();
    if (changed.has('scalePoints') && !changed.get('scalePoints') !== !this.scalePoints) {
      this.switchScaleFraming();
    }
    this.stageController.requestRepaint();
  }

  /**
   * `Set scale` starts with the whole picture. It ends with the framing from before, or, with a new
   * scale, with the picture and the venue: the next step brings one to the other.
   */
  private switchScaleFraming(): void {
    this.scalePicker.cancel();
    this.hoverSplText = '';
    if (this.scalePoints) {
      this.framingBefore = {
        camera: this.camera,
        sceneId: this.lastFittedSceneId,
        metersPerPixel: resolveLayoutPicture(this.store.scene, this.mode)?.metersPerPixel,
      };
      this.fitView();
      return;
    }
    const picture = visibleLayoutPicture(this.store.scene, this.mode);
    if (this.framingBefore?.camera && this.framingBefore.sceneId === this.lastFittedSceneId) {
      if (picture && picture.metersPerPixel !== this.framingBefore.metersPerPixel) {
        this.fitBox(uniteBoxes(layoutPictureBounds(picture), this.venueBox));
      } else {
        this.camera = this.framingBefore.camera;
      }
    } else {
      this.fitView();
    }
    this.framingBefore = null;
  }

  private pickScalePoint(px: number, py: number): void {
    const { cssWidth, cssHeight } = this.stageController.dimensions;
    const picture = resolveLayoutPicture(this.store.scene, this.mode);
    if (!this.camera || !picture) return;
    const world = screenToWorld(this.camera, cssWidth, cssHeight, px, py);
    if (isOnLayoutPicture(picture, world)) this.onScalePoint?.(worldToLayoutPixel(picture, world));
  }

  public fitView(): void {
    if (!this.store) return;
    const alone = this.scalePoints && resolveLayoutPicture(this.store.scene, this.mode);
    this.fitBox(alone ? layoutPictureBounds(alone) : this.venueBox);
  }

  private get venueBox(): WorldBox {
    const { scene } = this.store;
    if (this.mode === 'section') {
      const { dMin, dMax, zMin, zMax } = resolveSectionPlane(scene);
      return { uMin: dMin, uMax: dMax, vMin: zMin, vMax: zMax };
    }
    const { xMin, xMax, yMin, yMax } = scene.planBounds;
    return { uMin: xMin, uMax: xMax, vMin: yMin, vMax: yMax };
  }

  /**
   * Keeps the section in view when its plane moves or turns: the distances along it start at another
   * place. A framing of `Fit` fits again; one chosen by hand, or a drag, keeps its place in the venue.
   */
  private followSection(): void {
    if (this.mode !== 'section') return;
    const before = this.sectionPlane;
    const plane = resolveSectionPlane(this.store.scene);
    this.sectionPlane = plane;
    const { camera } = this;
    if (!before || !camera || this.lastFittedSceneId !== this.store.scene.id) return;
    if (before.angleDeg === 0 && plane.angleDeg === 0) return;
    if (PLANE_KEYS.every((key) => before[key] === plane[key])) return;
    const isFitted = camera === this.fittedCamera;
    if (isFitted && !this.gestures?.isDragging && !this.scalePoints) {
      this.fitView();
      return;
    }
    const middle = sectionToWorld(before, camera.centerX, 0);
    this.camera = { ...camera, centerX: worldToSection(plane, middle).d };
    if (isFitted) this.fittedCamera = this.camera;
  }

  private fitBox({ uMin, uMax, vMin, vMax }: WorldBox): void {
    const { cssWidth, cssHeight } = this.stageController.dimensions;
    if (cssWidth <= 0 || cssHeight <= 0) return;
    this.camera = fitCameraToWorldBox(
      uMin,
      uMax,
      vMin,
      vMax,
      cssWidth,
      cssHeight,
      undefined,
      this.smallestScale(2),
    );
    this.fittedCamera = this.camera;
    this.stageController.requestRepaint();
  }

  /** `usual`, or what it takes to see the venue and the whole picture of a large site. */
  private smallestScale(usual: number): number {
    const picture = resolveLayoutPicture(this.store.scene, this.mode);
    if (!picture) return usual;
    const { cssWidth, cssHeight } = this.stageController.dimensions;
    const { uMin, uMax, vMin, vMax } = uniteBoxes(layoutPictureBounds(picture), this.venueBox);
    return Math.min(usual, (0.8 * cssWidth) / (uMax - uMin), (0.8 * cssHeight) / (vMax - vMin));
  }

  private toggleRuler(): void {
    this.rulerActive = !this.rulerActive;
    if (this.gestures) {
      this.gestures.rulerToolActive = this.rulerActive;
      if (!this.rulerActive) {
        this.gestures.clearRuler();
      }
    }
  }

  private getActiveHeatmapInput(): HeatmapGridInput | null {
    return selectHeatmapGrid(this.snapshot, this.mode, resolveSectionPlane(this.store.scene));
  }

  private readonly preparePicture = (): PictureDrawer => {
    const { cssWidth, cssHeight } = this.stageController.dimensions;
    const { mode, camera, store } = this;
    const ruler = this.gestures?.rulerOverlay;
    if (!camera) throw new Error('The view is not ready.');
    return (snapshot) => {
      const { scene, colormap } = store;
      const speakerMap = store.getSpeakerMap();
      const picture = visibleLayoutPicture(scene, mode);
      const image = picture && store.getLayoutImage(picture.imageId);
      const draw = (layoutImage: ImageBitmap | null): DrawnPicture => {
        const canvas = renderViewPicture({
          mode,
          scene,
          snapshot,
          colormap,
          now: new Date(),
          speakerMap,
          camera,
          cssWidth,
          cssHeight,
          ruler,
          layoutImage,
        });
        layoutImage?.close();
        return {
          canvas,
          fileName: pictureFileName(
            scene.name,
            mode,
            pictureBandText(scene, mode),
            listActiveTexts(scene),
          ),
        };
      };
      return image ? decodeLayoutImage(image).then(draw) : draw(null);
    };
  };

  private paintNow(): void {
    const { cssWidth, cssHeight, dpr } = this.stageController.dimensions;
    if (!this.store || !this.camera || cssWidth <= 0 || cssHeight <= 0) return;

    const gridInput = this.getActiveHeatmapInput();
    const effectiveRange = resolveEffectiveSplRange(
      this.store.colormap,
      this.snapshot?.planGrid?.stats,
    );
    const placed = resolveLayoutPicture(this.store.scene, this.mode);
    const scalePoints = placed && this.scalePoints;
    const picture = scalePoints
      ? { ...placed, opacity: 1 }
      : visibleLayoutPicture(this.store.scene, this.mode);
    const image = picture && this.store.getLayoutImage(picture.imageId);
    const isShown =
      this.pictureLayer?.show(picture, image, this.camera, cssWidth, cssHeight) ?? true;
    if (!this.stageController.isContextLost) {
      this.glRenderer?.render(
        scalePoints ? null : gridInput,
        this.camera,
        this.store.colormap,
        effectiveRange,
        cssWidth,
        cssHeight,
        picture?.mapOpacity,
      );
    }

    const cadCanvas = this.stageController.overlayCanvas;
    if (cadCanvas) {
      const ctx = cadCanvas.getContext('2d');
      if (ctx) {
        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        if (scalePoints) {
          ctx.clearRect(0, 0, cssWidth, cssHeight);
          drawScalePoints(ctx, placed, scalePoints, this.camera, cssWidth, cssHeight);
          ctx.restore();
          return;
        }
        paintViewportCadOverlay(ctx, {
          mode: this.mode,
          scene: this.store.scene,
          speakerMap: this.store.getSpeakerMap(),
          selected: this.store.selectedEntity,
          selectedObjects: this.store.selectedObjects,
          virtualMicResponses: this.snapshot?.virtualMics ?? [],
          camera: this.camera,
          cssWidth,
          cssHeight,
          ruler: this.gestures?.rulerOverlay ?? null,
          colormap: this.store.colormap,
          effectiveSplRange: this.withoutLegend ? undefined : effectiveRange,
          missingLayoutPicture: isShown ? null : picture,
          hasHandles: true,
          zoneHandles: this.gestures?.layOutZoneHandles(this.camera, cssWidth, cssHeight),
          splayRegion: this.splayRegions.find(({ gap }) => gap === this.splayGap),
        });
        ctx.restore();
      }
    }
  }

  /** On a phone, whether a finger here is for the map and not for the page. */
  private keepsFinger(px: number, py: number): boolean {
    if (this.rulerActive || this.scalePoints) return true;
    const { cssWidth, cssHeight } = this.stageController.dimensions;
    if (!this.camera) return false;
    const picture = draggablePicture(this.store, this.mode);
    if (picture) {
      const world = screenToWorld(this.camera, cssWidth, cssHeight, px, py);
      if (isOnLayoutPicture(picture, world)) return true;
    }
    const hit = hitTestViewport(
      this.mode,
      this.store.scene,
      this.camera,
      cssWidth,
      cssHeight,
      px,
      py,
      this.gestures?.layOutZoneHandles(this.camera, cssWidth, cssHeight),
      this.store.getSpeakerMap(),
    );
    if (!hit) return false;
    if (hit.kind === 'slice-handle' || hit.kind === 'zone-handle') return true;
    if (hit.kind === 'slice-line') return false;
    const id = hit.kind === 'aim-handle' ? hit.sourceId : hit.id;
    return this.store.selectedObjects.some((selected) => selected.id === id);
  }

  /** `touch-action` cannot depend on what is under the finger. */
  private handleTouchStart(ev: TouchEvent): void {
    if (!isPhoneWidth() || !ev.cancelable) return;
    const rect = this.stageController.overlayCanvas?.getBoundingClientRect();
    const touch = ev.touches[0];
    if (rect && this.keepsFinger(touch.clientX - rect.left, touch.clientY - rect.top)) {
      ev.preventDefault();
    }
  }

  private handlePointerDown(ev: PointerEvent): void {
    const cadCanvas = this.stageController.overlayCanvas;
    const { cssWidth, cssHeight } = this.stageController.dimensions;
    if (!this.camera || !this.gestures || !cadCanvas || this.isOtherPointer(ev)) return;
    const rect = cadCanvas.getBoundingClientRect();
    const px = ev.clientX - rect.left;
    const py = ev.clientY - rect.top;
    this.pointerDownPos = { x: px, y: py };
    if (this.isInsideLegendBar(px, py)) {
      return;
    }
    this.isPageFinger = ev.pointerType === 'touch' && isPhoneWidth() && !this.keepsFinger(px, py);
    if (this.isPageFinger) return;
    cadCanvas.setPointerCapture(ev.pointerId);
    this.activePointerId = ev.pointerId;
    if (this.scalePoints) {
      this.scalePicker.onPointerDown(ev, px, py);
      return;
    }
    this.gestures.onPointerDown(ev, this.camera, cssWidth, cssHeight, px, py);
    this.pointAtSplay(screenToWorld(this.camera, cssWidth, cssHeight, px, py));
  }

  /** Tells which space between two aims is under the pointer. A finger that lifts leaves it highlighted. */
  private pointAtSplay(point: WorldPoint2D | null): void {
    if (this.splayRegions.length === 0) return;
    const gap = point && findSplayGapAt(this.splayRegions, point);
    // A field that has the focus may have changed what is highlighted
    const known = gap === null ? this.pointedGap : this.splayGap;
    if (gap !== known) this.dispatchEvent(createSplayGapEvent(gap));
    this.pointedGap = gap;
  }

  private handlePointerLeave(ev: PointerEvent): void {
    if (ev.pointerType !== 'touch') this.pointAtSplay(null);
  }

  private isOtherPointer({ pointerId }: PointerEvent): boolean {
    return this.activePointerId !== null && this.activePointerId !== pointerId;
  }

  private handlePointerMove(ev: PointerEvent): void {
    if (this.isOtherPointer(ev)) return;
    const cadCanvas = this.stageController.overlayCanvas;
    const { cssWidth, cssHeight } = this.stageController.dimensions;
    if (!this.camera || !cadCanvas) return;
    const rect = cadCanvas.getBoundingClientRect();
    const px = ev.clientX - rect.left;
    const py = ev.clientY - rect.top;

    if (this.scalePoints) this.scalePicker.onPointerMove(this.camera, px, py);
    else this.gestures?.onPointerMove(this.camera, cssWidth, cssHeight, px, py, ev);
    cadCanvas.style.cursor = this.cursorAt(px, py);

    const wp = screenToWorld(this.camera, cssWidth, cssHeight, px, py);
    this.hoverPlace = this.describePlace(wp);
    // During a drag the aims move under the pointer
    if (this.activePointerId === null) this.pointAtSplay(wp);
    this.movedText = this.gestures?.movedText ?? '';

    const g = this.scalePoints ? null : this.getActiveHeatmapInput();
    if (g) {
      const spl = sampleScalarGridBilinear(
        g.splDb,
        g.cols,
        g.rows,
        g.uMin,
        g.uMax,
        g.vMin,
        g.vMax,
        wp.u,
        wp.v,
      );
      this.hoverSplText = spl !== null && spl > -105 ? `${formatFixed(spl, 1)} dB` : '';
    }
  }

  /** At an angle, the distance along the section says little without the place in the venue. */
  private describePlace({ u, v }: WorldPoint2D): typeof this.hoverPlace {
    const meters = (value: number): string => `${formatFixed(value, 1)}m`;
    const plane = resolveSectionPlane(this.store.scene);
    if (this.mode === 'plan') return { across: `X ${meters(u)}`, up: `Y ${meters(v)}` };
    if (plane.angleDeg === 0) return { across: `X ${meters(u)}`, up: `Z ${meters(v)}` };
    const { x, y } = sectionToWorld(plane, u, v);
    return {
      across: `D ${meters(u)}`,
      inVenue: `X ${meters(x)}  Y ${meters(y)}`,
      up: `Z ${meters(v)}`,
    };
  }

  /** Empty for the usual cross. */
  private cursorAt(px: number, py: number): string {
    if (this.scalePoints || !this.camera) return '';
    if (this.isInsideLegendBar(px, py)) return 'pointer';
    const { cssWidth, cssHeight } = this.stageController.dimensions;
    const picture = draggablePicture(this.store, this.mode);
    if (this.rulerActive || (!picture && this.mode === 'section')) return '';
    const hit = hitTestViewport(
      this.mode,
      this.store.scene,
      this.camera,
      cssWidth,
      cssHeight,
      px,
      py,
      this.gestures?.layOutZoneHandles(this.camera, cssWidth, cssHeight),
      this.store.getSpeakerMap(),
    );
    if (hit?.kind === 'zone-handle') return hit.handle.cursor;
    if (hit?.kind === 'slice-line') return 'move';
    if (hit?.kind === 'slice-handle') return 'grab';
    const world = screenToWorld(this.camera, cssWidth, cssHeight, px, py);
    if (!picture || !isOnLayoutPicture(picture, world)) return '';
    return !hit || hit.kind === 'surface' ? 'move' : '';
  }

  private handlePointerUp(ev: PointerEvent): void {
    if (this.isOtherPointer(ev)) return;
    this.activePointerId = null;
    const cadCanvas = this.stageController.overlayCanvas;
    if (cadCanvas && this.pointerDownPos) {
      const rect = cadCanvas.getBoundingClientRect();
      const px = ev.clientX - rect.left;
      const py = ev.clientY - rect.top;
      const dist = Math.hypot(px - this.pointerDownPos.x, py - this.pointerDownPos.y);
      if (this.isPageFinger) {
        this.isPageFinger = false;
        this.pointerDownPos = null;
        if (dist < 10 && ev.type !== 'pointercancel') this.tap(ev, px, py);
        return;
      }
      if (dist < 5 && this.isInsideLegendBar(px, py)) {
        this.pointerDownPos = null;
        this.dispatchEvent(
          new CustomEvent('open-heatmap-popover', { bubbles: true, composed: true }),
        );
        return;
      }
    }
    this.pointerDownPos = null;
    if (cadCanvas?.hasPointerCapture(ev.pointerId)) {
      cadCanvas.releasePointerCapture(ev.pointerId);
    }
    if (this.scalePoints) {
      if (ev.type === 'pointercancel') this.scalePicker.cancel();
      else this.scalePicker.onPointerUp();
      return;
    }
    if (ev.type === 'pointercancel') this.gestures?.onPointerCancel();
    else this.gestures?.onPointerUp();
    this.movedText = '';
  }

  /** Selects what is under a finger that did not scroll. */
  private tap(ev: PointerEvent, px: number, py: number): void {
    const { cssWidth, cssHeight } = this.stageController.dimensions;
    if (!this.camera) return;
    this.gestures?.onPointerDown(ev, this.camera, cssWidth, cssHeight, px, py);
    this.gestures?.onPointerUp();
  }

  /** Two points that are close together make a double click too. */
  private handleDoubleClick(): void {
    if (!this.scalePoints) this.fitView();
  }

  private handleWheel(ev: WheelEvent): void {
    ev.preventDefault();
    const cadCanvas = this.stageController.overlayCanvas;
    const { cssWidth, cssHeight } = this.stageController.dimensions;
    if (!this.camera || !cadCanvas) return;
    const rect = cadCanvas.getBoundingClientRect();
    const px = ev.clientX - rect.left;
    const py = ev.clientY - rect.top;
    const factor = Math.exp(-ev.deltaY * 0.0015);
    this.camera = zoomCameraAtScreenPoint(
      this.camera,
      cssWidth,
      cssHeight,
      px,
      py,
      factor,
      this.smallestScale(1.5),
    );
    this.stageController.requestRepaint();
  }

  render() {
    const title =
      this.mode === 'plan'
        ? 'Plan'
        : this.store
          ? titleOfSection(resolveSectionPlane(this.store.scene))
          : 'Section';

    return html`
      <div class="vp-header">
        <div class="vp-title">
          <span title=${title}>${title}</span>
          ${
            this.hoverPlace
              ? html`<span class="cursor-readout"
                  >${this.hoverPlace.across}
                  ${
                    this.hoverPlace.inVenue
                      ? html`<span class="in-venue">${this.hoverPlace.inVenue} </span>`
                      : ''
                  }${this.hoverPlace.up}
                  ${
                    this.movedText
                      ? html`· <span class="cursor-moved">${this.movedText}</span>`
                      : ''
                  }
                  ${
                    this.hoverSplText
                      ? html`· <span class="cursor-spl">${this.hoverSplText}</span>`
                      : ''
                  }</span
                >`
              : ''
          }
        </div>
        <div class="vp-controls">
          <button
            class="vp-btn"
            data-active=${String(this.rulerActive)}
            aria-pressed=${this.rulerActive}
            title="Measure distance & flight time (or Shift+Drag)"
            @click=${this.toggleRuler}
          >
            Ruler
          </button>
          <button class="vp-btn" title="Reset zoom to venue bounds" @click=${this.fitView}>
            Fit
          </button>
          <wss-picture-button
            .available=${Boolean(this.snapshot?.planGrid)}
            .whenFineMap=${this.whenFineMap}
            .preparePicture=${this.preparePicture}
          ></wss-picture-button>
        </div>
      </div>
      <div
        class="canvas-stage"
        @touchstart=${this.handleTouchStart}
        @pointerdown=${this.handlePointerDown}
        @pointermove=${this.handlePointerMove}
        @pointerup=${this.handlePointerUp}
        @pointercancel=${this.handlePointerUp}
        @pointerleave=${this.handlePointerLeave}
        @dblclick=${this.handleDoubleClick}
        @wheel=${this.handleWheel}
      >
        <div class="picture-layer" hidden></div>
        <canvas class="gl-canvas"></canvas>
        <canvas class="cad-canvas"></canvas>
        ${
          this.scalePoints
            ? html`<div class="scale-hint" role="status" data-testid="lp-scale-hint">
                ${describeScaleStep(this.scalePoints)}
              </div>`
            : ''
        }
      </div>
    `;
  }
}

/** Where the maps stand under each other in a page that scrolls (`app-shell-styles.ts`). */
function isPhoneWidth(): boolean {
  return window.matchMedia('(max-width: 720px)').matches;
}

/** At 0° as ever: the distance along the section is X. */
function titleOfSection(plane: SectionPlane): string {
  if (plane.angleDeg !== 0) {
    return `Section ${describeSectionPlane(plane)}`;
  }
  const through = plane.attachedTo ? ` through ${plane.attachedTo.name}` : '';
  return `Section at Y = ${formatShort(plane.yM, 1)} m${through}`;
}

function describeScaleStep({ a, b }: ScalePoints): string {
  if (!a) return 'Click point A, one end of a distance that you know.';
  if (!b) return 'Click point B, the other end.';
  return 'Type the distance on the right. A click moves the nearer point.';
}

declare global {
  interface HTMLElementTagNameMap {
    'wss-viewport-panel': WssViewportPanel;
  }
}
