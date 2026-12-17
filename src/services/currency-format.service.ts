namespace ReceiptRing.Services {
  export class CurrencyFormatService {
    private readonly formatter = new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD"
    });

    private readonly compactFormatter = new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      notation: "compact",
      maximumFractionDigits: 1
    });

    format(value: number): string {
      return this.formatter.format(Number(value) || 0);
    }

    /** A short label for tight spaces: $792, $7.8K, $1.2M. */
    formatCompact(value: number): string {
      const amount = Number(value) || 0;
      if (Math.abs(amount) < 1000) {
        return this.formatter.format(Math.round(amount)).replace(/\.00$/, "");
      }
      return this.compactFormatter.format(amount);
    }
  }
}
