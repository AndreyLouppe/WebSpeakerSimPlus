// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * Context-sensitive property inspector router for Point Sources, Subwoofer Arrays, Line Arrays,
 * DSP Groups, Audience/Stage Surfaces, Virtual Microphones, Layout Pictures, and Venue Environment.
 */

import { html, nothing, type TemplateResult } from 'lit';
import { resolveLayoutPicture } from '../../model/layout-pictures.js';
import { readLineArrays } from '../../model/line-arrays.js';
import { isSceneObject } from '../../model/object-selection.js';
import type { ProjectStore } from '../../model/project-store.js';
import type { SimulationSnapshot } from '../../physics/sim-controller.js';
import { renderArrangeSection, type ArrangeUiState } from './arrange-section.js';
import type { AlignmentUiState } from './auto-alignment-panel.js';
import { renderDspGroupInspector } from './dsp-group-inspector.js';
import { renderEnvironmentInspector } from './environment-inspector.js';
import { renderGroupInspector } from './group-inspector.js';
import {
  renderLayoutPictureInspector,
  type LayoutPictureUiState,
} from './layout-picture-inspector.js';
import { renderLineArrayInspector, type LineArrayUiState } from './line-array-inspector.js';
import { renderGlobalFilterInspector } from './global-filter-inspector.js';
import { renderPointSourceInspector } from './point-source-inspector.js';
import { renderSectionButton } from './section-rows.js';
import { renderSubArrayInspector } from './sub-array-inspector.js';
import { renderSurfaceInspector } from './surface-inspector.js';
import { renderVirtualMicInspector } from './virtual-mic-inspector.js';

export type { AlignmentUiState, ArrangeUiState };

/** Dispatches to the property inspector matching the currently selected scene entity. */
export function renderEntityInspector(
  store: ProjectStore,
  snapshot: SimulationSnapshot | null,
  alignUi: AlignmentUiState,
  arrangeUi: ArrangeUiState,
  layoutPictureUi: LayoutPictureUiState,
  lineArrayUi: LineArrayUiState,
): TemplateResult {
  const sel = store.selectedEntity;
  const scene = store.scene;

  if (!sel) {
    return renderEnvironmentInspector(store, snapshot);
  }
  if (store.selectedObjects.length > 1) return renderGroupInspector(store, arrangeUi);
  // Above the rest of each inspector: the section is changed while the object is adjusted
  const arrange = html`
    ${isSceneObject(sel) ? renderSectionButton(store, sel) : nothing}
    ${renderArrangeSection(store, arrangeUi)}
  `;

  switch (sel.kind) {
    case 'point-source': {
      const ps = scene.pointSources.find((p) => p.id === sel.id);
      return ps
        ? renderPointSourceInspector(store, ps, arrange)
        : renderEnvironmentInspector(store, snapshot);
    }
    case 'sub-array': {
      const sa = scene.subArrays.find((s) => s.id === sel.id);
      return sa
        ? renderSubArrayInspector(store, sa, arrange)
        : renderEnvironmentInspector(store, snapshot);
    }
    case 'line-array': {
      const la = readLineArrays(scene).find((s) => s.id === sel.id);
      return la
        ? renderLineArrayInspector(store, la, arrange, lineArrayUi)
        : renderEnvironmentInspector(store, snapshot);
    }
    case 'dsp-group': {
      const grp = scene.dspGroups.find((g) => g.id === sel.id);
      return grp
        ? renderDspGroupInspector(store, grp)
        : renderEnvironmentInspector(store, snapshot);
    }
    case 'global-filter':
      return renderGlobalFilterInspector(store);
    case 'surface': {
      const surf = scene.surfaces.find((s) => s.id === sel.id);
      return surf
        ? renderSurfaceInspector(store, surf, arrange)
        : renderEnvironmentInspector(store, snapshot);
    }
    case 'virtual-mic': {
      const mic = scene.virtualMics.find((m) => m.id === sel.id);
      return mic
        ? renderVirtualMicInspector(store, snapshot, mic, alignUi, arrange)
        : renderEnvironmentInspector(store, snapshot);
    }
    case 'layout-picture': {
      const picture = resolveLayoutPicture(scene, sel.id);
      return picture
        ? renderLayoutPictureInspector(store, sel.id, picture, layoutPictureUi)
        : renderEnvironmentInspector(store, snapshot);
    }
    case 'environment':
      return renderEnvironmentInspector(store, snapshot);
  }
}
