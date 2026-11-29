import { LitElement, css, html } from 'lit';

/**
 * <streak-badge streak="5" best="8"></streak-badge>
 * Framework-agnostic web component (Lit) - shows the current streak, highlights a personal best.
 */
export class StreakBadge extends LitElement {
  static properties = {
    streak: { type: Number },
    best: { type: Number },
  };

  declare streak: number;
  declare best: number;

  constructor() {
    super();
    this.streak = 0;
    this.best = 0;
  }

  static styles = css`
    :host {
      display: inline-flex;
    }
    .badge {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 2px 10px;
      border-radius: 999px;
      font: 600 13px/22px system-ui, sans-serif;
      background: var(--badge-bg, #f1f5f9);
      color: var(--badge-fg, #475569);
      white-space: nowrap;
    }
    .hot {
      background: #fff7ed;
      color: #c2410c;
    }
    .best {
      background: #fef3c7;
      color: #92400e;
    }
  `;

  render() {
    const hot = this.streak >= 3;
    const isBest = this.streak > 0 && this.streak >= this.best && this.best >= 3;
    const label = this.streak === 1 ? 'day' : 'days';
    return html`<span
      class="badge ${isBest ? 'best' : hot ? 'hot' : ''}"
      title=${isBest ? 'Personal best!' : `Current streak: ${this.streak} ${label}`}
      >${hot ? '🔥' : '•'} ${this.streak} ${label}${isBest ? ' · best' : ''}</span
    >`;
  }
}

if (!customElements.get('streak-badge')) customElements.define('streak-badge', StreakBadge);
