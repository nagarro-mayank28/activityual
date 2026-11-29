import { LitElement, css, html, nothing } from 'lit';
import './streak-badge';

const CATEGORY_ICONS: Record<string, string> = {
  HEALTH: '💧',
  FITNESS: '🏋️',
  LEARNING: '📚',
  PRODUCTIVITY: '✅',
  MINDFULNESS: '🧘',
  SLEEP: '😴',
  OTHER: '⭐',
};

/**
 * <activity-card> - one habit with Done / Missed actions.
 *
 * Properties: name, category, schedule, preferredTime, status ('DONE' | 'MISSED' | ''), streak, best, due, busy
 * Events (bubble + composed, so they cross the shadow root):
 *   mark  -> detail { status: 'DONE' | 'MISSED' }
 *   clear -> undo today's entry
 */
export class ActivityCard extends LitElement {
  static properties = {
    name: { type: String },
    category: { type: String },
    schedule: { type: String },
    preferredTime: { type: String, attribute: 'preferred-time' },
    status: { type: String },
    streak: { type: Number },
    best: { type: Number },
    due: { type: Boolean },
    busy: { type: Boolean },
  };

  declare name: string;
  declare category: string;
  declare schedule: string;
  declare preferredTime: string;
  declare status: string;
  declare streak: number;
  declare best: number;
  declare due: boolean;
  declare busy: boolean;

  constructor() {
    super();
    this.name = '';
    this.category = 'OTHER';
    this.schedule = '';
    this.preferredTime = '';
    this.status = '';
    this.streak = 0;
    this.best = 0;
    this.due = true;
    this.busy = false;
  }

  static styles = css`
    :host {
      display: block;
    }
    .card {
      display: grid;
      grid-template-columns: auto 1fr auto;
      gap: 12px;
      align-items: center;
      padding: 14px 16px;
      border: 1px solid var(--line, #e2e8f0);
      border-radius: 12px;
      background: var(--surface, #fff);
      font-family: system-ui, sans-serif;
      transition: border-color 0.15s;
    }
    .card.done {
      border-color: #99f6e4;
      background: #f0fdfa;
    }
    .card.missed {
      background: #fafafa;
    }
    .icon {
      font-size: 24px;
    }
    .name {
      font-weight: 600;
      color: #0f172a;
    }
    .meta {
      font-size: 13px;
      color: #64748b;
      margin-top: 2px;
      display: flex;
      gap: 8px;
      flex-wrap: wrap;
      align-items: center;
    }
    .actions {
      display: flex;
      gap: 6px;
    }
    button {
      font: 600 13px system-ui, sans-serif;
      padding: 7px 12px;
      border-radius: 8px;
      border: 1px solid #cbd5e1;
      background: #fff;
      color: #334155;
      cursor: pointer;
    }
    button.primary {
      background: #0f766e;
      border-color: #0f766e;
      color: #fff;
    }
    button:disabled {
      opacity: 0.5;
      cursor: progress;
    }
    .state {
      font: 600 13px system-ui, sans-serif;
    }
    .state.done {
      color: #0f766e;
    }
    .state.missed {
      color: #b91c1c;
    }
    .link {
      border: none;
      background: none;
      color: #64748b;
      text-decoration: underline;
      padding: 4px;
    }
    @media (max-width: 520px) {
      .card {
        grid-template-columns: auto 1fr;
      }
      .actions {
        grid-column: 1 / -1;
      }
    }
  `;

  private emit(name: 'mark' | 'clear', detail?: unknown) {
    this.dispatchEvent(new CustomEvent(name, { detail, bubbles: true, composed: true }));
  }

  render() {
    const cls = this.status === 'DONE' ? 'done' : this.status === 'MISSED' ? 'missed' : '';
    return html`
      <div class="card ${cls}">
        <span class="icon" aria-hidden="true">${CATEGORY_ICONS[this.category] ?? '⭐'}</span>
        <div>
          <div class="name">${this.name}</div>
          <div class="meta">
            <span>${this.schedule}${this.preferredTime ? ` · ${this.preferredTime}` : ''}</span>
            <streak-badge .streak=${this.streak} .best=${this.best}></streak-badge>
          </div>
        </div>
        <div class="actions">
          ${this.status
            ? html`<span class="state ${cls}">${this.status === 'DONE' ? '✓ Done' : '✗ Missed'}</span>
                <button class="link" ?disabled=${this.busy} @click=${() => this.emit('clear')}>Undo</button>`
            : this.due
              ? html`<button class="primary" ?disabled=${this.busy} @click=${() => this.emit('mark', { status: 'DONE' })}>
                    Done
                  </button>
                  <button ?disabled=${this.busy} @click=${() => this.emit('mark', { status: 'MISSED' })}>Missed</button>`
              : nothing}
        </div>
      </div>
    `;
  }
}

if (!customElements.get('activity-card')) customElements.define('activity-card', ActivityCard);
