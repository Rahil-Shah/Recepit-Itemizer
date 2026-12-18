namespace ReceiptRing.UI {
  const SVG_NS = "http://www.w3.org/2000/svg";
  // The shortest arc a slice is drawn with, between its round caps.
  const MIN_ARC = 8;

  export class BudgetRingView {
    constructor(private readonly currencyFormatService: Services.CurrencyFormatService) {}

    /**
     * How much of the circle each slice is drawn over. A slice's share of the
     * circle is its share of the spending, except that none is drawn shorter
     * than `minSpan`: small slices are lifted to it, and what that costs is
     * taken from the larger slices in proportion to how far each is above it.
     * The spans always add up to the whole circle.
     */
    static drawnSpans(fractions: number[], circumference: number, minSpan: number): number[] {
      const floor = Math.min(minSpan, circumference / Math.max(fractions.length, 1));
      const natural = fractions.map((fraction) => fraction * circumference);
      const deficit = natural.reduce((sum, span) => sum + Math.max(floor - span, 0), 0);
      const excess = natural.reduce((sum, span) => sum + Math.max(span - floor, 0), 0);
      if (deficit <= 0 || excess <= 0) return natural;
      return natural.map((span) => (span < floor ? floor : span - (deficit * (span - floor)) / excess));
    }

    render(
      ringEl: HTMLElement,
      legendEl: HTMLElement,
      month: Services.MonthlySpend | null
    ): void {
      ringEl.replaceChildren();
      legendEl.replaceChildren();

      if (!month || month.total <= 0) {
        const empty = document.createElement("p");
        empty.className = "budget-ring-empty";
        empty.textContent = "No spending recorded for this month.";
        ringEl.append(empty);
        return;
      }

      ringEl.append(this.buildSvg(month));
      legendEl.append(this.buildLegend(month));
    }

    private buildSvg(month: Services.MonthlySpend): SVGElement {
      const size = 240;
      const stroke = 22;
      const radius = (size - stroke) / 2 - 2;
      const cx = size / 2;
      const cy = size / 2;
      const circumference = 2 * Math.PI * radius;
      // Room left between neighbouring slices, on top of their round caps.
      const gap = 5;

      const svg = document.createElementNS(SVG_NS, "svg");
      svg.setAttribute("viewBox", `0 0 ${size} ${size}`);
      svg.setAttribute("width", String(size));
      svg.setAttribute("height", String(size));
      svg.setAttribute("class", "budget-ring-svg");
      svg.setAttribute("role", "img");
      svg.setAttribute("aria-label", `Spending by category, total ${this.currencyFormatService.format(month.total)}`);

      const circle = (r: number, className: string, width: number): SVGCircleElement => {
        const element = document.createElementNS(SVG_NS, "circle");
        element.setAttribute("cx", String(cx));
        element.setAttribute("cy", String(cy));
        element.setAttribute("r", String(r));
        element.setAttribute("fill", "none");
        element.setAttribute("stroke-width", String(width));
        // Coloured by the stylesheet, so it follows the theme's palette.
        element.setAttribute("class", className);
        return element;
      };

      svg.append(circle(radius, "budget-ring-track", stroke));

      // Slices too thin to draw as an arc share one quiet segment at the end,
      // so a tail of 0% categories never turns into a row of beads.
      const visible = month.categories.filter((slice) => slice.amount / month.total >= 0.025);
      const rest = month.total - visible.reduce((sum, slice) => sum + slice.amount, 0);
      const slices: Array<{ category: string; amount: number; color: string | null }> = visible.map((slice) => ({
        category: slice.category,
        amount: slice.amount,
        color: slice.color
      }));
      if (rest > 0.005) slices.push({ category: "Smaller categories", amount: rest, color: null });

      const spans = BudgetRingView.drawnSpans(
        slices.map((slice) => slice.amount / month.total),
        circumference,
        stroke + gap + MIN_ARC
      );

      let offset = 0;
      slices.forEach((slice, index) => {
        const segment = circle(radius, slice.color ? "budget-ring-slice" : "budget-ring-slice is-rest", stroke);
        if (slice.color) segment.setAttribute("stroke", slice.color);
        segment.setAttribute("stroke-linecap", "round");
        const span = spans[index];
        if (slices.length === 1) {
          segment.setAttribute("stroke-dasharray", `${circumference} 0`);
        } else {
          // A round cap reaches half the stroke past each end of the dash, so
          // the dash is shortened by a full stroke plus the gap. Every span is
          // at least that plus MIN_ARC, so no slice shrinks to a lone dot
          // whose cap sits on its neighbours.
          const length = Math.max(span - stroke - gap, 0.01);
          const start = offset + (span - length) / 2;
          segment.setAttribute("stroke-dasharray", `${length} ${circumference}`);
          segment.setAttribute("stroke-dashoffset", String(-start));
        }
        segment.setAttribute("transform", `rotate(-90 ${cx} ${cy})`);
        const title = document.createElementNS(SVG_NS, "title");
        title.textContent = `${slice.category}: ${this.currencyFormatService.format(slice.amount)}`;
        segment.append(title);
        svg.append(segment);
        offset += span;
      });

      // An inner hairline that fills as the month goes by: how far through
      // the month this spending got. A month already over is a full circle.
      const elapsed = this.monthElapsed(month.month);
      const innerRadius = radius - stroke / 2 - 12;
      const innerCircumference = 2 * Math.PI * innerRadius;
      svg.append(circle(innerRadius, "budget-ring-days-track", 2));
      const days = circle(innerRadius, "budget-ring-days", 2);
      days.setAttribute("stroke-linecap", "round");
      days.setAttribute("stroke-dasharray", `${Math.max(elapsed.fraction * innerCircumference, 0.01)} ${innerCircumference}`);
      days.setAttribute("transform", `rotate(-90 ${cx} ${cy})`);
      svg.append(days);

      const totalText = document.createElementNS(SVG_NS, "text");
      totalText.setAttribute("x", String(cx));
      totalText.setAttribute("y", String(cy + 2));
      totalText.setAttribute("text-anchor", "middle");
      totalText.setAttribute("class", "budget-ring-total");
      totalText.textContent = this.currencyFormatService.format(month.total);
      svg.append(totalText);

      const caption = document.createElementNS(SVG_NS, "text");
      caption.setAttribute("x", String(cx));
      caption.setAttribute("y", String(cy + 24));
      caption.setAttribute("text-anchor", "middle");
      caption.setAttribute("class", "budget-ring-caption");
      caption.textContent = elapsed.label;
      svg.append(caption);

      return svg;
    }

    /** How far into a "YYYY-MM" month today is, and how to say so. */
    private monthElapsed(key: string): { fraction: number; label: string } {
      const [year, month] = key.split("-").map(Number);
      const now = new Date();
      if (!year || !month) return { fraction: 1, label: "spent" };
      const daysInMonth = new Date(year, month, 0).getDate();
      if (year === now.getFullYear() && month === now.getMonth() + 1) {
        const day = now.getDate();
        return { fraction: day / daysInMonth, label: `spent · day ${day} of ${daysInMonth}` };
      }
      const isPast = year < now.getFullYear() || (year === now.getFullYear() && month < now.getMonth() + 1);
      return { fraction: isPast ? 1 : 0, label: "spent" };
    }

    private buildLegend(month: Services.MonthlySpend): HTMLElement {
      const list = document.createElement("ul");
      list.className = "budget-legend-list";

      for (const slice of month.categories) {
        const item = document.createElement("li");
        item.className = "budget-legend-item";

        const swatch = document.createElement("span");
        swatch.className = "budget-legend-swatch";
        swatch.style.backgroundColor = slice.color;

        const label = document.createElement("span");
        label.className = "budget-legend-label";
        label.textContent = slice.category;

        const value = document.createElement("span");
        value.className = "budget-legend-value";
        const percent = Math.round((slice.amount / month.total) * 100);
        value.textContent = `${this.currencyFormatService.format(slice.amount)} · ${percent}%`;

        item.append(swatch, label, value);
        list.append(item);
      }

      return list;
    }
  }
}
