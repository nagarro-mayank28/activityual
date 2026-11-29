import { LitElement, css, html } from 'lit';

/**
 * <recommendation-banner priority="high" activity="Workout" message="..."></recommendation-banner>
 * Suggestion banner. Optional action button (`action-label`) fires `accept`;
 * optional close button fires `dismiss`. Both events bubble and are composed.
 */
export class RecommendationBanner extends LitElement {
  static properties = {
    priority: { type: String },
    activity: { type: String },
    message: { type: String },
    dismissible: { type: Boolean },
    actionLabel: { type: String, attribute: 'action-label' },
    busy: { type: Boolean },
  };

  declare priority: 'high' | 'medium' | 'low';
  declare activity: string;
  declare message: string;
  declare dismissible: boolean;
  declare actionLabel: string;
  declare busy: boolean;

  constructor() {
    super();
    this.priority = 'low';
    this.activity = '';
    this.message = '';
    this.dismissible = false;
    this.actionLabel = '';
    this.busy = false;
  }

  static styles = css`
    :host {
      display: block;
    }
    .banner {
      display: flex;
      gap: 12px;
      align-items: flex-start;
      padding: 12px 14px;
      border-radius: 10px;
      border-left: 4px solid;
      font: 14px/1.45 system-ui, sans-serif;
      color: #1e293b;
    }
    .high {
      background: #fef2f2;
      border-color: #dc2626;
    }
    .medium {
      background: #fffbeb;
      border-color: #d97706;
    }
    .low {
      background: #f0fdfa;
      border-color: #0f766e;
    }
    .icon {
      font-size: 18px;
    }
    .body {
      flex: 1;
    }
    .tag {
      font-size: 12px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: #64748b;
    }
    .accept {
      margin-top: 8px;
      font: 600 13px system-ui, sans-serif;
      padding: 6px 12px;
      border-radius: 8px;
      border: 1px solid #0f766e;
      background: #0f766e;
      color: #fff;
      cursor: pointer;
    }
    .accept:disabled {
      opacity: 0.6;
      cursor: progress;
    }
    .close {
      border: none;
      background: none;
      font-size: 18px;
      line-height: 1;
      cursor: pointer;
      color: #64748b;
    }
  `;

  render() {
    const icon = this.priority === 'high' ? '⚠️' : this.priority === 'medium' ? '💡' : '🎉';
    return html`
      <div class="banner ${this.priority}" role="note">
        <span class="icon" aria-hidden="true">${icon}</span>
        <div class="body">
          ${this.activity ? html`<div class="tag">${this.activity}</div>` : null}
          <div>${this.message}</div>
          ${this.actionLabel
            ? html`<button
                class="accept"
                ?disabled=${this.busy}
                @click=${() => this.dispatchEvent(new CustomEvent('accept', { bubbles: true, composed: true }))}
              >
                ${this.actionLabel}
              </button>`
            : null}
        </div>
        ${this.dismissible
          ? html`<button
              class="close"
              aria-label="Dismiss"
              @click=${() => this.dispatchEvent(new CustomEvent('dismiss', { bubbles: true, composed: true }))}
            >
              ×
            </button>`
          : null}
      </div>
    `;
  }
}

if (!customElements.get('recommendation-banner')) customElements.define('recommendation-banner', RecommendationBanner);
