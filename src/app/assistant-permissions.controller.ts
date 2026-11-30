namespace ReceiptRing.App {
  /**
   * Settings → Assistant permissions: how far Claude and other assistants may
   * go in each area of the account. Each choice is saved as it is made. The
   * areas, their wording and the levels each one has all come from the server.
   */
  export class AssistantPermissionsController {
    private areas: Services.PermissionArea[] = [];
    private queue: Promise<void> = Promise.resolve();
    private waiting = 0;
    private failure = "";

    constructor(
      private readonly api: Services.AssistantApiService,
      private readonly root: ParentNode = document
    ) {}

    private el<T extends HTMLElement>(id: string): T {
      const element = this.root.querySelector<T>(`#${id}`);
      if (!element) throw new Error(`Missing #${id}`);
      return element;
    }

    start(): void {
      this.el("permissionList").addEventListener("change", (event) => {
        const select = (event.target as HTMLElement).closest<HTMLSelectElement>("select[data-area]");
        if (select) void this.save({ [select.dataset.area ?? ""]: select.value as Services.PermissionLevel });
      });
      this.root.querySelectorAll<HTMLButtonElement>("[data-permission-preset]").forEach((button) => {
        button.addEventListener("click", () => void this.applyPreset(button));
      });
    }

    /** Called each time Settings opens. */
    async show(): Promise<void> {
      this.setStatus("");
      try {
        this.render(await this.api.permissions());
      } catch (error) {
        this.setStatus(this.reason(error, "Could not load what assistants may do."), true);
      }
    }

    private async applyPreset(button: HTMLButtonElement): Promise<void> {
      if (this.areas.length === 0) return;
      const level = button.dataset.permissionPreset as Services.PermissionLevel;
      UI.setBusy(button, true);
      await this.save(Object.fromEntries(this.areas.map((area) => [area.key, level])));
      UI.setBusy(button, false);
    }

    /**
     * One save at a time, in the order they were made, and the rows are only
     * set from the last answer: an earlier one would flip a newer choice back.
     */
    private save(permissions: Record<string, Services.PermissionLevel>): Promise<void> {
      this.waiting += 1;
      this.setStatus("Saving…");
      this.queue = this.queue.then(async () => {
        try {
          this.areas = await this.api.changePermissions(permissions);
        } catch (error) {
          this.failure = this.reason(error, "Could not save that. Nothing was changed.");
        }
        this.waiting -= 1;
        if (this.waiting > 0) return;
        // After a failure this puts back what is actually in force, so the page
        // never shows an assistant as more restricted than it is.
        this.apply(this.areas);
        this.setStatus(this.failure || "Saved.", this.failure !== "");
        this.failure = "";
      });
      return this.queue;
    }

    /** Show the saved levels without redrawing, which would drop the focus. */
    private apply(areas: Services.PermissionArea[]): void {
      this.areas = areas;
      for (const area of areas) {
        const select = this.root.querySelector<HTMLSelectElement>(`select[data-area="${area.key}"]`);
        if (select) select.value = area.level;
      }
    }

    private render(areas: Services.PermissionArea[]): void {
      this.el("permissionList").replaceChildren(...areas.map((area) => this.row(area)));
      this.apply(areas);
    }

    private row(area: Services.PermissionArea): HTMLElement {
      const item = document.createElement("li");
      item.className = "permission-row";
      const id = `permission-${area.key}`;
      const label = document.createElement("label");
      label.htmlFor = id;
      label.textContent = area.label;
      const description = document.createElement("p");
      description.id = `${id}-description`;
      description.textContent = area.description;
      const select = document.createElement("select");
      select.className = "table-select";
      select.id = id;
      select.dataset.area = area.key;
      select.setAttribute("aria-describedby", description.id);
      for (const level of area.levels) {
        const option = document.createElement("option");
        option.value = level.key;
        option.textContent = level.label;
        select.append(option);
      }
      item.append(label, description, select);
      return item;
    }

    private reason(error: unknown, fallback: string): string {
      return error instanceof Error && error.message ? error.message : fallback;
    }

    private setStatus(message: string, isError = false): void {
      const status = this.el("permissionStatus");
      status.textContent = message;
      status.classList.toggle("is-error", isError);
      status.classList.toggle("is-active", Boolean(message) && !isError);
    }
  }
}
