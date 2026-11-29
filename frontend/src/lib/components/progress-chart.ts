import { LitElement, css, html, type PropertyValues } from 'lit';
import { Chart, registerables, type ChartConfiguration } from 'chart.js';

Chart.register(...registerables);

/**
 * <progress-chart> - Chart.js wrapped in a web component.
 *
 * Properties:
 *   type   'bar' | 'line'
 *   labels string[]
 *   values number[]
 *   label  dataset label
 *   max    optional y-axis max (e.g. 100 for percentages)
 */
export class ProgressChart extends LitElement {
  static properties = {
    type: { type: String },
    labels: { type: Array },
    values: { type: Array },
    label: { type: String },
    max: { type: Number },
  };

  declare type: 'bar' | 'line';
  declare labels: string[];
  declare values: number[];
  declare label: string;
  declare max: number | undefined;

  private chart?: Chart;

  constructor() {
    super();
    this.type = 'bar';
    this.labels = [];
    this.values = [];
    this.label = '';
    this.max = undefined;
  }

  static styles = css`
    :host {
      display: block;
      position: relative;
      height: var(--chart-height, 260px);
    }
    canvas {
      width: 100% !important;
      height: 100% !important;
    }
  `;

  render() {
    return html`<canvas role="img" aria-label=${this.label}></canvas>`;
  }

  protected firstUpdated(): void {
    this.draw();
  }

  protected updated(changed: PropertyValues): void {
    if (!this.chart) return;
    if (changed.has('type')) {
      this.draw();
      return;
    }
    this.chart.data.labels = this.labels;
    this.chart.data.datasets[0]!.data = this.values;
    this.chart.update();
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this.chart?.destroy();
    this.chart = undefined;
  }

  private draw(): void {
    this.chart?.destroy();
    const canvas = this.renderRoot.querySelector('canvas');
    if (!canvas) return;
    const config: ChartConfiguration = {
      type: this.type,
      data: {
        labels: this.labels,
        datasets: [
          {
            label: this.label,
            data: this.values,
            backgroundColor: 'rgba(15, 118, 110, 0.75)',
            borderColor: '#0f766e',
            borderWidth: 2,
            borderRadius: 6,
            tension: 0.3,
            fill: false,
            pointRadius: 3,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          y: { beginAtZero: true, max: this.max, ticks: { precision: 0 }, grid: { color: '#f1f5f9' } },
          x: { grid: { display: false } },
        },
      },
    };
    this.chart = new Chart(canvas, config);
  }
}

if (!customElements.get('progress-chart')) customElements.define('progress-chart', ProgressChart);
