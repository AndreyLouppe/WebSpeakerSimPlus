// Copyright (C) 2026 WebSpeakerSim Contributors
// SPDX-License-Identifier: MIT

/**
 * The way from a plan over an AI into the form: copy the instructions, give them to any AI with the plan, paste its
 * answer. The app itself sends nothing anywhere. A recipe of somebody else and a design of Hornresp go the same way.
 */

import { html, nothing, type TemplateResult } from 'lit';
import { CurveFileError, readPlans } from '../../library/importers/index.js';
import {
  AI_INSTRUCTIONS,
  describeRefusal,
  isExample,
} from '../../library/recipe/ai-instructions.js';
import { describeRecipe } from '../../library/recipe/describe-recipe.js';
import { isHornrespDesign } from '../../library/recipe/hornresp-design.js';
import { RECIPE_FORMAT, type SpeakerRecipe } from '../../library/recipe/recipe.js';
import { renderError } from './speaker-facts.js';

/** What is in the field for an answer, and what came of it. */
export interface PasteState {
  readonly isOpen: boolean;
  readonly text: string;
  readonly error: string | null;
  /** Whether the AI that wrote the recipe can do something about the error. */
  readonly isForAi: boolean;
  /** The last thing copied, and whether the browser allowed it. */
  readonly copied: { readonly what: 'instructions' | 'refusal'; readonly isDone: boolean } | null;
}

/** Nothing pasted yet. */
export const EMPTY_PASTE: PasteState = {
  isOpen: false,
  text: '',
  error: null,
  isForAi: false,
  copied: null,
};

const NO_RECIPE =
  'This is neither a recipe (it starts with “{” and names the format wss-recipe-v1) nor a design of Hornresp. Copy the whole answer of the AI.';
const ONLY_INSTRUCTIONS =
  'These are the instructions themselves. Paste them into your AI, and its answer here.';

/** Plans in a pasted text, and what to show about them. */
export interface PasteReading {
  readonly recipes: readonly SpeakerRecipe[];
  readonly error: string | null;
  readonly isForAi: boolean;
  /** What was left out on purpose. */
  readonly note: string | null;
}

/** Says which older versions of a recipe were left out, null when there were none. */
export const describeRenewed = (names: readonly string[]): string | null =>
  names.length === 0
    ? null
    : `The text has more than one version of ${names.map((name) => `“${name}”`).join(', ')}: the last one is taken.`;

/** Reads what was pasted. A recipe that cannot be calculated is given as well: its form shows what to correct. */
export function readPaste(text: string): PasteReading {
  const isForAi = !isHornrespDesign(text);
  try {
    const { recipes, renewed } = readPlans(text, { isKnown: isExample });
    const note = describeRenewed(renewed);
    if (recipes.length === 0) {
      const isOwnText = text.includes(RECIPE_FORMAT);
      const error = isOwnText ? ONLY_INSTRUCTIONS : NO_RECIPE;
      return { recipes, error, isForAi: !isOwnText, note };
    }
    for (const recipe of recipes) {
      const result = describeRecipe(recipe);
      if ('error' in result) {
        return { recipes, error: `“${recipe.name}”: ${result.error}`, isForAi, note };
      }
    }
    return { recipes, error: null, isForAi, note };
  } catch (error) {
    if (!(error instanceof CurveFileError)) throw error;
    return { recipes: [], error: error.message, isForAi, note: null };
  }
}

/** Puts a text on the clipboard. Call it within the click. */
function copy(text: string): Promise<boolean> {
  // Without a secure address there is no clipboard
  const written = navigator.clipboard?.writeText(text) ?? Promise.reject(new Error('none'));
  return written.then(
    () => true,
    () => false,
  );
}

/** Renders the way over an AI, folded up until somebody wants it. */
export function renderRecipePaste(params: {
  readonly state: PasteState;
  readonly onChange: (patch: Partial<PasteState>) => void;
  readonly onRead: () => void;
}): TemplateResult {
  const { state, onChange, onRead } = params;
  const { copied, error } = state;
  const copyAs = (what: 'instructions' | 'refusal', text: string): void =>
    void copy(text).then((isDone) => onChange({ copied: { what, isDone } }));
  const isRefused = copied?.what === 'instructions' && !copied.isDone;

  return html`
    <details
      class="paste"
      ?open=${state.isOpen}
      @toggle=${(ev: Event) => {
        const { open } = ev.target as HTMLDetailsElement;
        if (open !== state.isOpen) onChange({ isOpen: open });
      }}
    >
      <summary data-testid="plan-paste-open">Let an AI fill in the form, or paste a recipe</summary>
      <ol class="paste-steps">
        <li>
          <span>Copy the instructions, and paste them into the AI chat that you use.</span>
          <div>
            <button
              type="button"
              class="sbus-btn"
              data-testid="btn-copy-ai-instructions"
              @click=${() => copyAs('instructions', AI_INSTRUCTIONS)}
            >
              Copy instructions for an AI
            </button>
            <span role="status" data-testid="ai-instructions-status"
              >${copied?.what === 'instructions' && copied.isDone ? 'Copied.' : nothing}</span
            >
          </div>
          ${
            isRefused
              ? html`
                  <label for="ai-instructions"
                    >The browser did not allow the copy. Click into the text to select all of it,
                    then copy it.</label
                  >
                  <textarea
                    id="ai-instructions"
                    name="ai-instructions"
                    rows="5"
                    readonly
                    data-testid="ai-instructions-text"
                    .value=${AI_INSTRUCTIONS}
                    @focus=${(ev: Event) => (ev.target as HTMLTextAreaElement).select()}
                  ></textarea>
                `
              : nothing
          }
        </li>
        <li>
          Send it the plan, as a picture or PDF, and the exact names of the drivers. Answer its
          questions as far as you can.
        </li>
        <li>
          <label for="plan-paste">Copy its whole answer and paste it here.</label>
          <textarea
            id="plan-paste"
            name="plan-paste"
            rows="5"
            spellcheck="false"
            data-testid="plan-paste"
            .value=${state.text}
            @input=${(ev: Event) =>
              onChange({ text: (ev.target as HTMLTextAreaElement).value, error: null })}
          ></textarea>
          ${renderError('plan-paste-error', error)}
          <div>
            <button
              type="button"
              class="sbus-btn"
              data-testid="btn-read-plan"
              ?disabled=${state.text.trim() === ''}
              @click=${onRead}
            >
              Fill in the form
            </button>
            ${
              error !== null && state.isForAi
                ? html`
                    <button
                      type="button"
                      class="sbus-btn"
                      data-testid="btn-copy-refusal"
                      @click=${() => copyAs('refusal', describeRefusal(error))}
                    >
                      Copy this for the AI
                    </button>
                  `
                : nothing
            }
            <span role="status" data-testid="copy-refusal-status"
              >${
                copied?.what !== 'refusal' || error === null
                  ? nothing
                  : copied.isDone
                    ? 'Copied. Paste it into the same chat.'
                    : 'The browser did not allow the copy. Select the message and copy it.'
              }</span
            >
          </div>
        </li>
      </ol>
      <p class="hint">
        A recipe from somebody else and a design of Hornresp go into the same field. As a file, drop
        them under “Import a file”.
      </p>
    </details>
  `;
}
