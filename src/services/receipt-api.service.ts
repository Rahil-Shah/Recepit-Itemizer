namespace ReceiptRing.Services {
  export interface SaveReceiptPerson {
    clientId: string;
  }

  /** An identification as it travels to and from the server. */
  export interface StoredIdentification {
    resolvedName: string;
    brand?: string | null;
    size?: string | null;
    confidence: number;
    source: Domain.IdentificationSource;
    reasoning?: string | null;
    alternatives: Domain.IdentificationCandidate[];
    confirmed: boolean;
  }

  export interface SaveReceiptLine {
    clientId: string;
    label: string;
    amount: number;
    ignored: boolean;
    isFood?: boolean;
    itemCode?: string;
    // What the line was worked out to be, saved with it so a receipt reopened
    // from history reads the way it did on the day it was split.
    identification?: StoredIdentification | null;
  }

  export interface SaveReceiptAssignment {
    lineClientId: string;
    personClientId: string;
    mode: string;
    value: number;
  }

  export interface SaveReceiptPayload {
    storeName: string | null;
    category: string;
    subtotal: number | null;
    tax: number | null;
    total: number | null;
    people: SaveReceiptPerson[];
    lines: SaveReceiptLine[];
    assignments: SaveReceiptAssignment[];
    // The receipt photo as a base64 data URL, kept with the saved receipt.
    // Null when the receipt was typed or pasted rather than photographed.
    imageDataUrl: string | null;
  }

  export interface SavedReceiptLineAssignment {
    // Account-level person id, matching SavedReceiptSummary.people[].id.
    personId: string;
    personName: string;
    mode: string;
    value: number;
  }

  export interface SavedReceiptLineSummary {
    id: string;
    label: string;
    amount: number;
    ignored?: boolean;
    isFood?: boolean;
    itemCode?: string | null;
    identification?: StoredIdentification | null;
    assignments: SavedReceiptLineAssignment[];
  }

  /** The bank transaction a saved receipt is attached to, if any. */
  export interface LinkedTransactionSummary {
    id: string;
    description: string | null;
    date: string;
    amount: number;
  }

  export interface SavedReceiptSummary {
    id: string;
    storeName: string | null;
    category: string;
    // Where the month's Gemini pass filed this receipt for the budget ring,
    // when it has been run. Wins over `category` in the ring only.
    budgetCategory?: string | null;
    subtotal: number | null;
    tax: number | null;
    total: number | null;
    createdAt: string;
    // The receipt's version. Sent back with an edit so a save based on a copy
    // that has since changed elsewhere is refused rather than overwriting it.
    updatedAt?: string;
    // Whether a photo was stored with this receipt. The image itself is loaded
    // on demand from imageUrl(), never inlined in the history payload.
    hasImage: boolean;
    linkedTransaction: LinkedTransactionSummary | null;
    people: { id: string; name: string; isSelf?: boolean }[];
    lines: SavedReceiptLineSummary[];
  }

  export interface FoodSummaryItem {
    lineId: string;
    label: string;
    // The owner's share of this line -- what actually counts toward their
    // budget. `fullAmount` is what the line cost before it was split, so a
    // shared item can show both.
    amount: number;
    fullAmount: number;
    shared: boolean;
    sharedWith: string[];
  }

  /** One receipt's worth of food the owner paid for, with the items behind it. */
  export interface FoodSummaryReceipt {
    receiptId: string;
    storeName: string | null;
    date: string;
    itemTotal: number;
    // The share of the receipt's tax that was charged on the owner's food.
    taxTotal: number;
    total: number;
    items: FoodSummaryItem[];
  }

  export interface FoodSummaryTransaction {
    transactionId: string;
    description: string | null;
    amount: number;
    date: string;
  }

  export interface FoodSummary {
    foodTotal: number;
    // Grouped per receipt: the budgeting list shows one row per shop, with the
    // individual items behind a disclosure.
    foodReceipts: FoodSummaryReceipt[];
    // Whole bank transactions flagged as food in the budgeting view.
    foodTransactions: FoodSummaryTransaction[];
  }

  /** A live public link to a receipt. */
  export interface ReceiptShare {
    id: string;
    canEdit: boolean;
    expiresAt: string;
    createdAt: string;
  }

  /** A link just created: the only time its path can be told. */
  export interface ReceiptShareLink extends ReceiptShare {
    path: string;
  }

  /**
   * This browser's IANA time zone ("America/Chicago"), or "" when it cannot
   * say. Sent with requests for a month or a year, so the server's idea of
   * where a month starts and ends matches what the screen shows.
   */
  export function browserTimeZone(): string {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "";
    } catch {
      return "";
    }
  }

  export class ReceiptApiService {
    // The photo lives behind the session cookie, so it is fetched from the API
    // like any other request rather than linked from a public path.
    imageUrl(receiptId: string): string {
      return `/api/receipts/${encodeURIComponent(receiptId)}/image`;
    }

    async save(payload: SaveReceiptPayload): Promise<SavedReceiptSummary> {
      const response = await fetch("/api/receipts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      if (!response.ok) {
        const message = await response.text();
        throw new Error(`Save failed (${response.status}): ${message}`);
      }
      return (await response.json()) as SavedReceiptSummary;
    }

    /**
     * Rewrites a saved receipt with what the Split tab now holds. A null
     * imageDataUrl leaves the photo already stored with it untouched -- the
     * browser never has that image to send back.
     */
    async update(id: string, payload: SaveReceiptPayload, expectedUpdatedAt?: string): Promise<SavedReceiptSummary> {
      const response = await fetch(`/api/receipts/${encodeURIComponent(id)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(expectedUpdatedAt ? { ...payload, expectedUpdatedAt } : payload)
      });
      if (response.status === 409) {
        // Someone else (a share link, an assistant, another tab) saved this
        // receipt first. The server's sentence says what to do about it.
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || "This receipt changed since you opened it. Reload it and try again.");
      }
      if (!response.ok) {
        const message = await response.text();
        throw new Error(`Update failed (${response.status}): ${message}`);
      }
      return (await response.json()) as SavedReceiptSummary;
    }

    async list(): Promise<SavedReceiptSummary[]> {
      const response = await fetch("/api/receipts");
      if (!response.ok) {
        throw new Error(`Could not load history (${response.status}).`);
      }
      return (await response.json()) as SavedReceiptSummary[];
    }

    async remove(id: string): Promise<void> {
      const response = await fetch(`/api/receipts/${encodeURIComponent(id)}`, {
        method: "DELETE"
      });
      if (!response.ok) {
        const message = await response.text();
        throw new Error(`Delete failed (${response.status}): ${message}`);
      }
    }

    async createShare(receiptId: string, expiresInMinutes: number, canEdit: boolean): Promise<ReceiptShareLink> {
      const response = await fetch(this.sharesUrl(receiptId), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expiresInMinutes, canEdit })
      });
      return (await this.shareResult(response, "Could not create the link")) as ReceiptShareLink;
    }

    async listShares(receiptId: string): Promise<ReceiptShare[]> {
      const response = await fetch(this.sharesUrl(receiptId));
      return (await this.shareResult(response, "Could not load the links")) as ReceiptShare[];
    }

    async setShareEditing(receiptId: string, shareId: string, canEdit: boolean): Promise<ReceiptShare> {
      const response = await fetch(`${this.sharesUrl(receiptId)}/${encodeURIComponent(shareId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ canEdit })
      });
      return (await this.shareResult(response, "Could not update the link")) as ReceiptShare;
    }

    async removeShare(receiptId: string, shareId: string): Promise<void> {
      const response = await fetch(`${this.sharesUrl(receiptId)}/${encodeURIComponent(shareId)}`, {
        method: "DELETE"
      });
      if (!response.ok) await this.shareResult(response, "Could not stop the link");
    }

    private sharesUrl(receiptId: string): string {
      return `/api/receipts/${encodeURIComponent(receiptId)}/shares`;
    }

    // These errors are shown to the user as they are, so it is the server's own
    // sentence that is thrown, without a status code in front of it.
    private async shareResult(response: Response, fallback: string): Promise<unknown> {
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(body.error || `${fallback} (${response.status}).`);
      return body;
    }

    async updateLineFood(receiptId: string, lineId: string, isFood: boolean): Promise<void> {
      const response = await fetch(`/api/receipts/${encodeURIComponent(receiptId)}/lines/${encodeURIComponent(lineId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isFood })
      });
      if (!response.ok) {
        const message = await response.text();
        throw new Error(`Update failed (${response.status}): ${message}`);
      }
    }

    async getFoodSummary(month?: string): Promise<FoodSummary> {
      // The time zone lets the server draw the month where this browser does.
      const zone = browserTimeZone();
      const params = [
        ...(month ? [`month=${encodeURIComponent(month)}`] : []),
        ...(zone ? [`tz=${encodeURIComponent(zone)}`] : [])
      ];
      const url = params.length > 0 ? `/api/receipts/food-summary?${params.join("&")}` : "/api/receipts/food-summary";
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`Could not load food summary (${response.status}).`);
      }
      return (await response.json()) as FoodSummary;
    }

    // `move` takes the receipt off whichever transaction holds it now; without
    // it, a receipt linked elsewhere is refused with a 409.
    async linkTransactionToReceipt(receiptId: string, bankTransactionId: string, move = false): Promise<void> {
      const response = await fetch(`/api/receipts/${encodeURIComponent(receiptId)}/link-transaction`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(move ? { bankTransactionId, move: true } : { bankTransactionId })
      });
      if (!response.ok) {
        const message = await response.text();
        throw new Error(`Link failed (${response.status}): ${message}`);
      }
    }

    async unlinkTransactionFromReceipt(receiptId: string): Promise<void> {
      const response = await fetch(`/api/receipts/${encodeURIComponent(receiptId)}/link-transaction`, {
        method: "DELETE"
      });
      if (!response.ok) {
        const message = await response.text();
        throw new Error(`Unlink failed (${response.status}): ${message}`);
      }
    }
  }
}
