namespace ReceiptRing.Services {
  /**
   * Toasts, as a stack. The newest sits in front; older ones tuck in behind
   * it, smaller and fainter, and fan out into a list while the pointer is over
   * the stack (which also holds their timers). A toast can be swiped or
   * dragged sideways to dismiss it.
   */
  export class NotificationService {
    private toastContainer: HTMLElement;
    private readonly toasts: HTMLElement[] = [];
    private paused = false;

    constructor() {
      this.toastContainer = this.ensureContainer();
      this.toastContainer.addEventListener("pointerenter", () => this.setPaused(true));
      this.toastContainer.addEventListener("pointerleave", () => this.setPaused(false));
    }

    show(message: string, type: "success" | "error" | "info" = "info", duration = 4000): void {
      const toast = document.createElement("div");
      toast.className = `toast toast-${type}`;
      toast.setAttribute("role", "status");
      toast.setAttribute("aria-live", "polite");
      toast.textContent = message;

      this.toastContainer.appendChild(toast);
      this.toasts.unshift(toast);
      this.layout();
      this.enableSwipe(toast);

      // Trigger animation
      requestAnimationFrame(() => {
        toast.classList.add("toast-visible");
      });

      // Counts down only while nobody is reading the stack.
      let remaining = duration;
      let last = Date.now();
      const timer = window.setInterval(() => {
        const now = Date.now();
        if (!this.paused) remaining -= now - last;
        last = now;
        if (remaining <= 0) {
          window.clearInterval(timer);
          this.dismiss(toast);
        }
      }, 100);
      toast.addEventListener("toast-dismissed", () => window.clearInterval(timer), { once: true });
    }

    success(message: string, duration?: number): void {
      this.show(message, "success", duration);
    }

    error(message: string, duration?: number): void {
      this.show(message, "error", duration);
    }

    info(message: string, duration?: number): void {
      this.show(message, "info", duration);
    }

    private dismiss(toast: HTMLElement, swiped = false): void {
      const index = this.toasts.indexOf(toast);
      if (index === -1) return;
      this.toasts.splice(index, 1);
      toast.dispatchEvent(new Event("toast-dismissed"));
      toast.classList.remove("toast-visible");
      toast.classList.toggle("is-swiped", swiped);
      this.layout();
      setTimeout(() => {
        toast.remove();
      }, 300);
    }

    /** Index and offset for each toast, which the stylesheet turns into the stack. */
    private layout(): void {
      let offset = 0;
      this.toasts.forEach((toast, index) => {
        toast.style.setProperty("--i", String(index));
        toast.style.setProperty("--offset", `${offset}px`);
        toast.classList.toggle("is-buried", index > 2);
        offset += (toast.offsetHeight || 48) + 8;
      });
      this.toastContainer.style.setProperty("--stack-height", `${offset}px`);
    }

    private setPaused(paused: boolean): void {
      this.paused = paused;
      this.toastContainer.classList.toggle("is-expanded", paused);
    }

    private enableSwipe(toast: HTMLElement): void {
      let startX = 0;
      let dx = 0;
      let dragging = false;
      toast.addEventListener("pointerdown", (event) => {
        dragging = true;
        startX = event.clientX;
        dx = 0;
        toast.setPointerCapture?.(event.pointerId);
        toast.classList.add("is-dragging");
      });
      toast.addEventListener("pointermove", (event) => {
        if (!dragging) return;
        dx = event.clientX - startX;
        toast.style.setProperty("--swipe", `${dx}px`);
      });
      const end = (): void => {
        if (!dragging) return;
        dragging = false;
        toast.classList.remove("is-dragging");
        if (Math.abs(dx) > 80) {
          toast.style.setProperty("--swipe", `${Math.sign(dx) * 420}px`);
          this.dismiss(toast, true);
        } else {
          toast.style.setProperty("--swipe", "0px");
        }
      };
      toast.addEventListener("pointerup", end);
      toast.addEventListener("pointercancel", end);
    }

    private ensureContainer(): HTMLElement {
      let container = document.querySelector("#toastContainer") as HTMLElement;
      if (!container) {
        container = document.createElement("div");
        container.id = "toastContainer";
        container.className = "toast-container";
        document.body.appendChild(container);
      }
      return container;
    }
  }
}
