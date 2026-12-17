namespace ReceiptRing.UI {
  /**
   * The interaction layer: small pieces of motion that sit on top of the page
   * without the rest of the app knowing about them. Each one either watches
   * the DOM for something the app already does (a tab turning active, a total
   * changing, a menu opening) or is switched on by a data attribute in the
   * markup. None of them is needed for the page to work, and all of them stand
   * down when the visitor asks for reduced motion or the browser lacks what
   * they need (the test DOM, for one).
   *
   *   theme wipe       [data-theme-toggle]   dark mode grows out of the button
   *   tab glide        .tab-nav, [data-glide] the pill slides and stretches
   *   odometer         totals and stats      digits roll to the new figure
   *   count            per-person totals     figures run to the new value
   *   decode           [data-decode], names  shorthand resolves letter by letter
   *   magnetic         [data-magnetic]       the big buttons lean to the cursor
   *   velocity tilt    [data-velocity-tilt]  leans with how fast the pointer moves
   *   carousel depth   [data-carousel]       cards sink as they leave; drag lifts
   *   origin menus     details popovers      menus grow out of their trigger
   *   hold to confirm  [data-hold]           press and hold instead of a dialog
   *   reveal           .block, .stats        sections settle in once, on scroll
   */
  const THEME_KEY = "receipt-ring-theme";
  const EASE = "cubic-bezier(0.22, 1, 0.36, 1)";
  const DECODE_GLYPHS = "ABCDEFGHJKLMNPQRSTUVWXYZ0123456789";

  type ViewTransitionDocument = Document & {
    startViewTransition?: (update: () => void) => { ready: Promise<void> };
  };

  function prefersReducedMotion(): boolean {
    return typeof window.matchMedia !== "function" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  /** Whether motion can run at all here: a real browser with motion allowed. */
  export function motionEnabled(): boolean {
    return !prefersReducedMotion() && typeof window.requestAnimationFrame === "function";
  }

  /**
   * Shrinks `element` away, then runs `then`. Without motion `then` runs at
   * once, so callers behave exactly as they did before.
   */
  export function collapseThen(element: HTMLElement, then: () => void): void {
    if (!motionEnabled() || typeof element.animate !== "function") {
      then();
      return;
    }
    const { width, height } = element.getBoundingClientRect();
    const inline = getComputedStyle(element).display.startsWith("inline");
    const frames: Keyframe[] = inline
      ? [
          { width: `${width}px`, opacity: 1, transform: "scale(1)" },
          { width: "0px", opacity: 0, transform: "scale(0.6)", marginLeft: "0px", marginRight: "0px", paddingLeft: "0px", paddingRight: "0px" }
        ]
      : [
          { height: `${height}px`, opacity: 1 },
          { height: "0px", opacity: 0, marginTop: "0px", marginBottom: "0px", paddingTop: "0px", paddingBottom: "0px" }
        ];
    element.style.overflow = "hidden";
    const animation = element.animate(frames, { duration: 240, easing: EASE, fill: "forwards" });
    animation.onfinish = () => then();
  }

  /** Collapses a block in place; returns a function that brings it back. */
  export function collapse(element: HTMLElement): () => void {
    if (!motionEnabled() || typeof element.animate !== "function") return () => undefined;
    const height = element.getBoundingClientRect().height;
    element.style.overflow = "hidden";
    const animation = element.animate(
      [
        { height: `${height}px`, opacity: 1, transform: "scale(1)" },
        { height: "0px", opacity: 0, transform: "scale(0.98)", marginTop: "0px", marginBottom: "0px", paddingTop: "0px", paddingBottom: "0px", borderWidth: "0px" }
      ],
      { duration: 320, easing: EASE, fill: "forwards" }
    );
    return () => {
      animation.cancel();
      element.style.overflow = "";
    };
  }

  export class MotionLayer {
    private readonly reduced = prefersReducedMotion();
    private readonly finePointer =
      typeof window.matchMedia === "function" && window.matchMedia("(hover: hover) and (pointer: fine)").matches;
    private readonly lastValues = new Map<string, string>();
    private readonly decoded = new Set<string>();

    static install(root: Document = document): MotionLayer {
      const layer = new MotionLayer();
      layer.bindThemeToggles(root);
      MotionLayer.stampDates(root);
      if (layer.reduced || typeof window.requestAnimationFrame !== "function") return layer;
      document.documentElement.classList.add("motion-ready");
      layer.watchScroll(root);
      layer.installTabGlide(root);
      layer.installHoverGlide(root);
      layer.installMagnetic(root);
      layer.installVelocityTilt(root);
      layer.installCarousels(root);
      layer.installOriginMenus(root);
      layer.installHoldToConfirm(root);
      layer.installReveal(root);
      layer.watchFigures(root);
      return layer;
    }

    /** Each view's dateline: today, and a small ring of how far the month has run. */
    private static stampDates(root: Document): void {
      const now = new Date();
      const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
      const text = now.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
      root.querySelectorAll<HTMLElement>("[data-today]").forEach((stamp) => {
        stamp.textContent = text;
        stamp.style.setProperty("--month-progress", (now.getDate() / daysInMonth).toFixed(3));
      });
    }

    // ---------------- Theme, with a wipe from the button ----------------

    private bindThemeToggles(root: Document): void {
      const sync = (): void => {
        const dark = document.documentElement.dataset.theme === "dark";
        root.querySelectorAll<HTMLElement>("[data-theme-toggle]").forEach((button) => {
          button.setAttribute("aria-label", dark ? "Switch to light mode" : "Switch to dark mode");
          button.setAttribute("aria-pressed", String(dark));
        });
        const meta = root.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
        if (meta) meta.content = dark ? "#0e100e" : "#f6f5f0";
        // The favicon follows the theme: a white mark on light, a black one on dark.
        root.querySelectorAll<HTMLLinkElement>("link[data-dark-href]").forEach((icon) => {
          const href = dark ? icon.dataset.darkHref : icon.dataset.lightHref;
          if (href && icon.getAttribute("href") !== href) icon.setAttribute("href", href);
        });
      };
      sync();
      root.addEventListener("click", (event) => {
        const button = (event.target as Element | null)?.closest?.<HTMLElement>("[data-theme-toggle]");
        if (!button) return;
        const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
        const apply = (): void => {
          if (next === "dark") document.documentElement.dataset.theme = "dark";
          else delete document.documentElement.dataset.theme;
          try {
            localStorage.setItem(THEME_KEY, next);
          } catch {
            // Not remembered, but still switched.
          }
          sync();
        };
        const doc = document as ViewTransitionDocument;
        if (this.reduced || typeof doc.startViewTransition !== "function") {
          apply();
          return;
        }
        const rect = button.getBoundingClientRect();
        const x = rect.left + rect.width / 2;
        const y = rect.top + rect.height / 2;
        const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
        const transition = doc.startViewTransition(apply);
        void transition.ready.then(() => {
          document.documentElement.animate(
            { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
            { duration: 620, easing: EASE, pseudoElement: "::view-transition-new(root)" } as KeyframeAnimationOptions
          );
        });
      });
    }

    // ---------------- A hairline under the bar, only once scrolled ----------------

    private watchScroll(root: Document): void {
      const bars = Array.from(root.querySelectorAll<HTMLElement>(".appbar, .site-nav-wrap"));
      let queued = false;
      const update = (): void => {
        queued = false;
        const scrolled = window.scrollY > 4;
        bars.forEach((bar) => bar.classList.toggle("is-scrolled", scrolled));
      };
      window.addEventListener(
        "scroll",
        () => {
          if (queued) return;
          queued = true;
          requestAnimationFrame(update);
        },
        { passive: true }
      );
      update();
    }

    // ---------------- Tab pill glide (with a little liquid stretch) ----------------

    private installTabGlide(root: Document): void {
      root.querySelectorAll<HTMLElement>(".tab-nav").forEach((nav) => {
        const glide = document.createElement("span");
        glide.className = "tab-glide";
        glide.setAttribute("aria-hidden", "true");
        nav.prepend(glide);
        nav.classList.add("has-glide");

        let current: HTMLElement | null = null;
        const place = (target: HTMLElement | null, animate: boolean): void => {
          if (!target || target.offsetParent === null) {
            glide.style.opacity = "0";
            current = null;
            return;
          }
          const from = current;
          const to = { left: target.offsetLeft, width: target.offsetWidth };
          glide.style.opacity = "1";
          glide.style.left = `${to.left}px`;
          glide.style.width = `${to.width}px`;
          if (animate && from && from !== target && typeof glide.animate === "function") {
            const start = { left: from.offsetLeft, width: from.offsetWidth };
            const spanLeft = Math.min(start.left, to.left);
            const spanRight = Math.max(start.left + start.width, to.left + to.width);
            // Reaches toward the new tab first, then lets go of the old one.
            glide.animate(
              [
                { left: `${start.left}px`, width: `${start.width}px` },
                { left: `${to.left > start.left ? start.left : spanLeft}px`, width: `${(spanRight - spanLeft) * 0.82}px`, offset: 0.45 },
                { left: `${to.left}px`, width: `${to.width}px` }
              ],
              { duration: 420, easing: EASE }
            );
          }
          current = target;
        };

        const active = (): HTMLElement | null => nav.querySelector<HTMLElement>(".tab-button.is-active");
        requestAnimationFrame(() => place(active(), false));
        new MutationObserver(() => place(active(), true)).observe(nav, {
          attributes: true,
          attributeFilter: ["class"],
          subtree: true
        });
        window.addEventListener("resize", () => place(active(), false));
        // The bar is hidden until the session is known; place it once it shows.
        new MutationObserver(() => requestAnimationFrame(() => place(active(), false))).observe(document.body, {
          attributes: true,
          attributeFilter: ["data-auth"]
        });
      });
    }

    /** A soft pill that follows the hovered link along a row of links. */
    private installHoverGlide(root: Document): void {
      if (!this.finePointer) return;
      root.querySelectorAll<HTMLElement>("[data-glide]").forEach((row) => {
        const pill = document.createElement("span");
        pill.className = "hover-glide";
        pill.setAttribute("aria-hidden", "true");
        row.prepend(pill);
        row.addEventListener("pointerover", (event) => {
          const link = (event.target as Element).closest<HTMLElement>("a, button");
          if (!link || !row.contains(link)) return;
          const wasHidden = pill.style.opacity !== "1";
          pill.style.transition = wasHidden ? "opacity 160ms ease" : "";
          pill.style.left = `${link.offsetLeft}px`;
          pill.style.width = `${link.offsetWidth}px`;
          pill.style.opacity = "1";
        });
        row.addEventListener("pointerleave", () => {
          pill.style.opacity = "0";
        });
      });
    }

    // ---------------- Magnetic buttons ----------------

    private installMagnetic(root: Document): void {
      if (!this.finePointer) return;
      root.querySelectorAll<HTMLElement>("[data-magnetic]").forEach((button) => {
        const reach = 28;
        const strength = 0.22;
        const onMove = (event: PointerEvent): void => {
          const rect = button.getBoundingClientRect();
          const cx = rect.left + rect.width / 2;
          const cy = rect.top + rect.height / 2;
          const dx = event.clientX - cx;
          const dy = event.clientY - cy;
          const inside =
            Math.abs(dx) < rect.width / 2 + reach && Math.abs(dy) < rect.height / 2 + reach;
          if (!inside) {
            if (button.style.translate) {
              button.style.translate = "";
              button.classList.remove("is-magnetized");
            }
            return;
          }
          button.classList.add("is-magnetized");
          button.style.translate = `${Math.max(-10, Math.min(10, dx * strength))}px ${Math.max(-8, Math.min(8, dy * strength))}px`;
        };
        window.addEventListener("pointermove", onMove, { passive: true });
      });
    }

    // ---------------- Velocity tilt ----------------

    private installVelocityTilt(root: Document): void {
      if (!this.finePointer) return;
      const targets = Array.from(root.querySelectorAll<HTMLElement>("[data-velocity-tilt]"));
      if (targets.length === 0) return;
      let lastX = 0;
      let lastY = 0;
      let lastT = 0;
      let tiltX = 0;
      let tiltY = 0;
      let goalX = 0;
      let goalY = 0;
      let running = false;

      const frame = (): void => {
        // Ease toward the goal, and let the goal itself fall back to rest.
        tiltX += (goalX - tiltX) * 0.12;
        tiltY += (goalY - tiltY) * 0.12;
        goalX *= 0.9;
        goalY *= 0.9;
        targets.forEach((target) => {
          target.style.transform = `rotateX(${tiltX.toFixed(2)}deg) rotateY(${tiltY.toFixed(2)}deg)`;
        });
        if (Math.abs(tiltX) + Math.abs(tiltY) + Math.abs(goalX) + Math.abs(goalY) > 0.02) {
          requestAnimationFrame(frame);
        } else {
          running = false;
          targets.forEach((target) => (target.style.transform = ""));
        }
      };

      window.addEventListener(
        "pointermove",
        (event) => {
          const now = performance.now();
          const dt = Math.max(8, now - lastT);
          if (lastT && now - lastT < 100) {
            const vx = (event.clientX - lastX) / dt;
            const vy = (event.clientY - lastY) / dt;
            goalY = Math.max(-9, Math.min(9, goalY + vx * 2.4));
            goalX = Math.max(-7, Math.min(7, goalX - vy * 2));
          }
          lastX = event.clientX;
          lastY = event.clientY;
          lastT = now;
          if (!running) {
            running = true;
            requestAnimationFrame(frame);
          }
        },
        { passive: true }
      );
    }

    // ---------------- Carousel: depth, drag, lift ----------------

    private installCarousels(root: Document): void {
      root.querySelectorAll<HTMLElement>("[data-carousel]").forEach((track) => {
        const cards = Array.from(track.children) as HTMLElement[];
        const section = track.closest("section");
        const step = (): number => (cards[0]?.offsetWidth ?? 300) + 16;

        let queued = false;
        const paint = (): void => {
          queued = false;
          const edge = track.getBoundingClientRect().left + parseFloat(getComputedStyle(track).paddingLeft);
          cards.forEach((card) => {
            const rect = card.getBoundingClientRect();
            // Not laid out yet (zero width): leave the card alone rather than
            // dividing by zero and hiding it until the next scroll.
            if (rect.width <= 0) {
              card.style.transform = "";
              card.style.opacity = "";
              card.style.zIndex = "";
              return;
            }
            // How many card-widths this card has slid past the left edge.
            const past = Math.max(0, Math.min(1.2, (edge - rect.left) / rect.width));
            card.style.transform = past > 0 ? `translateX(${(past * rect.width * 0.55).toFixed(1)}px) scale(${(1 - past * 0.12).toFixed(3)})` : "";
            card.style.opacity = past > 0 ? String(Math.max(0, 1 - past * 0.9)) : "";
            card.style.zIndex = past > 0 ? "0" : "1";
          });
        };
        const queue = (): void => {
          if (queued) return;
          queued = true;
          requestAnimationFrame(paint);
        };
        track.addEventListener("scroll", queue, { passive: true });
        window.addEventListener("resize", queue);
        // The first paint can run before fonts, images or the reveal have
        // settled. Repaint whenever the track or its cards change size, and
        // once the page has fully loaded, so no card is left stale.
        if (typeof ResizeObserver !== "undefined") {
          const observer = new ResizeObserver(queue);
          observer.observe(track);
          cards.forEach((card) => observer.observe(card));
        }
        window.addEventListener("load", queue, { once: true });
        queue();

        section?.querySelector("[data-carousel-prev]")?.addEventListener("click", () =>
          track.scrollBy({ left: -step(), behavior: "smooth" })
        );
        section?.querySelector("[data-carousel-next]")?.addEventListener("click", () =>
          track.scrollBy({ left: step(), behavior: "smooth" })
        );
        track.addEventListener("keydown", (event) => {
          if (event.key === "ArrowRight") track.scrollBy({ left: step(), behavior: "smooth" });
          if (event.key === "ArrowLeft") track.scrollBy({ left: -step(), behavior: "smooth" });
        });

        // Mouse drag. Touch already scrolls natively. The card under the
        // pointer lifts while it is held, and tilts with how fast it moves.
        let startX = 0;
        let startScroll = 0;
        let lastX = 0;
        let lastT = 0;
        let lifted: HTMLElement | null = null;
        let dragging = false;
        let moved = false;
        track.addEventListener("pointerdown", (event) => {
          if (event.pointerType !== "mouse" || event.button !== 0) return;
          dragging = true;
          moved = false;
          startX = lastX = event.clientX;
          lastT = performance.now();
          startScroll = track.scrollLeft;
          lifted = (event.target as Element).closest<HTMLElement>(".feature-card");
        });
        window.addEventListener("pointermove", (event) => {
          if (!dragging) return;
          const dx = event.clientX - startX;
          if (!moved && Math.abs(dx) < 4) return;
          if (!moved) {
            moved = true;
            track.classList.add("is-dragging");
            lifted?.classList.add("is-lifted");
          }
          track.scrollLeft = startScroll - dx;
          const now = performance.now();
          const velocity = (event.clientX - lastX) / Math.max(8, now - lastT);
          lastX = event.clientX;
          lastT = now;
          lifted?.style.setProperty("--drag-tilt", `${Math.max(-6, Math.min(6, -velocity * 4)).toFixed(2)}deg`);
        });
        const release = (): void => {
          if (!dragging) return;
          dragging = false;
          track.classList.remove("is-dragging");
          if (lifted) {
            lifted.classList.remove("is-lifted");
            lifted.style.removeProperty("--drag-tilt");
          }
          if (moved) {
            // Settle on the nearest card rather than wherever the drag let go.
            const target = Math.round(track.scrollLeft / step()) * step();
            track.scrollTo({ left: target, behavior: "smooth" });
          }
          lifted = null;
        };
        window.addEventListener("pointerup", release);
        window.addEventListener("pointercancel", release);
        // A drag is not a click on whatever it started over.
        track.addEventListener(
          "click",
          (event) => {
            if (moved) {
              event.preventDefault();
              event.stopPropagation();
              moved = false;
            }
          },
          true
        );
      });
    }

    // ---------------- Menus that open from where they were opened ----------------

    private installOriginMenus(root: Document): void {
      root.addEventListener(
        "toggle",
        (event) => {
          const details = event.target as HTMLDetailsElement;
          if (!(details instanceof HTMLDetailsElement) || !details.open) return;
          const summary = details.querySelector(":scope > summary");
          // Wait a frame: the app positions anchored popovers on open.
          requestAnimationFrame(() => {
            const panel = Array.from(details.children).find(
              (child) => child !== summary && child instanceof HTMLElement && child.getClientRects().length > 0
            ) as HTMLElement | undefined;
            if (!panel || !summary) return;
            const from = summary.getBoundingClientRect();
            const to = panel.getBoundingClientRect();
            const ox = Math.max(0, Math.min(to.width, from.left + from.width / 2 - to.left));
            const oy = Math.max(0, Math.min(to.height, from.top + from.height / 2 - to.top));
            panel.style.transformOrigin = `${ox}px ${oy}px`;
            panel.classList.remove("is-origin-in");
            void panel.offsetWidth;
            panel.classList.add("is-origin-in");
          });
        },
        true
      );
    }

    // ---------------- Hold to confirm ----------------

    private installHoldToConfirm(root: Document): void {
      const HOLD_MS = 900;
      let timer = 0;
      let startedAt = 0;
      let active: HTMLElement | null = null;
      let swallowClick = false;

      const stop = (completed: boolean): void => {
        window.clearTimeout(timer);
        if (!active) return;
        const button = active;
        active = null;
        button.classList.remove("is-holding");
        if (completed) return;
        // Let go part-way: they were holding, not clicking. Don't fall through
        // to the click's confirm dialog.
        if (performance.now() - startedAt > 180) swallowClick = true;
      };

      root.addEventListener("pointerdown", (event) => {
        if (event.button !== 0) return;
        const button = (event.target as Element).closest<HTMLElement>("[data-hold]");
        if (!button || (button as HTMLButtonElement).disabled) return;
        active = button;
        startedAt = performance.now();
        swallowClick = false;
        button.style.setProperty("--hold-ms", `${HOLD_MS}ms`);
        button.classList.add("is-holding");
        timer = window.setTimeout(() => {
          button.classList.remove("is-holding");
          button.classList.add("is-held");
          active = null;
          button.dataset.held = "1";
          swallowClick = false;
          button.click();
          delete button.dataset.held;
          window.setTimeout(() => button.classList.remove("is-held"), 600);
          swallowClick = true; // the pointerup's own click
        }, HOLD_MS);
      });
      ["pointerup", "pointercancel", "pointerleave"].forEach((type) =>
        root.addEventListener(type, (event) => {
          if (active && (type !== "pointerleave" || event.target === active)) stop(false);
        }, true)
      );
      root.addEventListener(
        "click",
        (event) => {
          if (!swallowClick) return;
          const button = (event.target as Element).closest<HTMLElement>("[data-hold]");
          if (!button || button.dataset.held === "1") return;
          swallowClick = false;
          event.preventDefault();
          event.stopImmediatePropagation();
        },
        true
      );
    }

    // ---------------- Reveal on scroll ----------------

    private installReveal(root: Document): void {
      if (typeof IntersectionObserver !== "function") return;
      const targets = root.querySelectorAll<HTMLElement>(".landing .block, .landing .stats, .landing .cta");
      const observer = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (!entry.isIntersecting) return;
            const target = entry.target as HTMLElement;
            target.classList.add("is-revealed");
            observer.unobserve(target);
            target.querySelectorAll<HTMLElement>("[data-count]").forEach((count, index) => {
              window.setTimeout(() => this.roll(count, "0", count.dataset.count ?? count.textContent ?? ""), index * 90);
            });
          });
        },
        { rootMargin: "0px 0px -12% 0px" }
      );
      targets.forEach((target) => {
        target.classList.add("reveal");
        observer.observe(target);
      });

      // The hero receipt: names decode from the shorthand, the total rolls.
      const hero = root.querySelector<HTMLElement>(".hero-receipt");
      if (hero) {
        const names = Array.from(hero.querySelectorAll<HTMLElement>("[data-decode]"));
        names.forEach((name, index) => {
          const raw = name.closest(".hr-line")?.querySelector(".hr-raw")?.textContent ?? "";
          window.setTimeout(() => this.decode(name, name.textContent ?? "", raw), 450 + index * 160);
        });
        const total = hero.querySelector<HTMLElement>("[data-odometer]");
        if (total) window.setTimeout(() => this.roll(total, "00.00", total.textContent ?? ""), 500);
      }
    }

    // ---------------- Figures: odometer, count, decode ----------------

    private watchFigures(root: Document): void {
      const persistent = "#receiptTotal, #educationFoodTotal, #educationRentTotal, #educationExpensesTotal";
      root.querySelectorAll<HTMLElement>(persistent).forEach((element) => {
        this.lastValues.set(`#${element.id}`, element.textContent ?? "");
      });

      const handle = (element: Element): void => {
        if (!(element instanceof HTMLElement) && !(element instanceof SVGElement)) return;
        if (element.matches(persistent)) {
          this.onFigure(`#${element.id}`, element as HTMLElement, "roll");
          return;
        }
        element.querySelectorAll<HTMLElement>(".insight-stat").forEach((stat) => {
          const value = stat.querySelector<HTMLElement>(".insight-value");
          const label = stat.querySelector(".stat-label")?.textContent ?? "";
          if (value) this.onFigure(`insight:${label}`, value, "roll");
        });
        element.querySelectorAll<HTMLElement>(".split-total-row").forEach((row) => {
          const value = row.querySelector<HTMLElement>(":scope > b");
          const name = row.querySelector(":scope > strong")?.textContent ?? "";
          if (value) this.onFigure(`split:${name}`, value, "count");
        });
        element.querySelectorAll<SVGTextElement>(".budget-ring-total").forEach((text) => {
          this.onFigure("ring", text as unknown as HTMLElement, "count");
        });
        element.querySelectorAll<HTMLElement>(".line-resolved").forEach((resolved) => {
          const raw = resolved.closest(".line-label-stack")?.querySelector(".line-label")?.textContent ?? "";
          const text = resolved.textContent ?? "";
          const key = `${raw}→${text}`;
          if (this.decoded.has(key)) return;
          this.decoded.add(key);
          this.decode(resolved, text, raw);
        });
      };

      const observer = new MutationObserver((records) => {
        const seen = new Set<Element>();
        records.forEach((record) => {
          const target =
            record.type === "characterData" ? record.target.parentElement : (record.target as Element);
          if (target && !seen.has(target)) {
            seen.add(target);
            handle(target);
          }
        });
      });
      observer.observe(root.body, { childList: true, characterData: true, subtree: true });
    }

    private onFigure(key: string, element: HTMLElement, style: "roll" | "count"): void {
      // Our own frames write to the element too: ignore them, so the figure
      // remembered is always the one the app last set.
      if (element.dataset.motionBusy === "1") return;
      const value = (element.textContent ?? "").trim();
      const previous = this.lastValues.get(key);
      this.lastValues.set(key, value);
      if (previous === undefined || previous === value) return;
      if (!/\d/.test(value)) return;
      if (style === "roll") this.roll(element, previous, value);
      else this.count(element, previous, value);
    }

    /**
     * Rolls `element` from one figure to another, digit by digit. The rolling
     * digits are drawn in the element's shadow root, so its own text (what the
     * app wrote, and what anything reading it back sees) never changes; when
     * the roll ends the shadow root goes back to showing that text.
     */
    roll(element: HTMLElement, from: string, to: string): void {
      if (typeof element.attachShadow !== "function" || !/^(SPAN|DIV|P|H[1-6])$/.test(element.tagName)) return;
      let shadow: ShadowRoot;
      try {
        shadow = element.shadowRoot ?? element.attachShadow({ mode: "open" });
      } catch {
        return;
      }
      const width = Math.max(from.length, to.length);
      const oldText = from.padStart(width, " ");
      const style = document.createElement("style");
      style.textContent =
        ":host{display:inline-block}" +
        ".o{display:inline-flex;white-space:pre}" +
        ".d{display:inline-block;height:1lh;overflow:hidden}" +
        ".s{display:flex;flex-direction:column}" +
        ".s>span{height:1lh}";
      const wrap = document.createElement("span");
      wrap.className = "o";
      wrap.setAttribute("aria-hidden", "true");
      const columns: { stack: HTMLElement; target: number; delay: number }[] = [];
      const chars = [...to];
      chars.forEach((char, index) => {
        const fromChar = oldText[index + (width - to.length)] ?? " ";
        if (!/\d/.test(char)) {
          const plain = document.createElement("span");
          plain.textContent = char;
          wrap.append(plain);
          return;
        }
        const column = document.createElement("span");
        column.className = "d";
        const stack = document.createElement("span");
        stack.className = "s";
        for (let digit = 0; digit <= 19; digit += 1) {
          const cell = document.createElement("span");
          cell.textContent = String(digit % 10);
          stack.append(cell);
        }
        const start = /\d/.test(fromChar) ? Number(fromChar) : 0;
        let target = Number(char);
        if (target < start || (target === start && fromChar !== char)) target += 10;
        stack.style.transform = `translateY(${-start * 5}%)`;
        column.append(stack);
        wrap.append(column);
        columns.push({ stack, target, delay: (chars.length - index) * 28 });
      });
      shadow.replaceChildren(style, wrap);
      element.dataset.motionBusy = "1";
      void wrap.offsetWidth;
      let longest = 0;
      columns.forEach(({ stack, target, delay }) => {
        const duration = 760 + delay;
        longest = Math.max(longest, duration);
        stack.style.transition = `transform ${duration}ms ${EASE}`;
        stack.style.transform = `translateY(${-target * 5}%)`;
      });
      window.setTimeout(() => {
        shadow.replaceChildren(document.createElement("slot"));
        delete element.dataset.motionBusy;
      }, longest + 40);
    }

    /** Runs a figure from its old value to its new one, keeping its format. */
    private count(element: HTMLElement, from: string, to: string): void {
      const parse = (text: string): number | null => {
        const match = text.replace(/,/g, "").match(/-?\d+(\.\d+)?/);
        return match ? Number(match[0]) : null;
      };
      const start = parse(from);
      const end = parse(to);
      const pattern = to.match(/-?[\d,]+(\.\d+)?/);
      if (start === null || end === null || !pattern || start === end) return;
      const decimals = pattern[1] ? pattern[1].length - 1 : 0;
      const grouped = pattern[0].includes(",");
      const prefix = to.slice(0, pattern.index);
      const suffix = to.slice((pattern.index ?? 0) + pattern[0].length);
      const began = performance.now();
      const duration = 560;
      element.dataset.motionBusy = "1";
      const tick = (now: number): void => {
        if (!element.isConnected) return;
        const t = Math.min(1, (now - began) / duration);
        const eased = 1 - Math.pow(1 - t, 3);
        const value = start + (end - start) * eased;
        const text = Math.abs(value).toLocaleString("en-US", {
          minimumFractionDigits: decimals,
          maximumFractionDigits: decimals,
          useGrouping: grouped
        });
        element.textContent = t < 1 ? `${prefix.replace(/-$/, "")}${value < 0 && !prefix.includes("-") ? "-" : ""}${text}${suffix}` : to;
        if (t < 1) requestAnimationFrame(tick);
        else delete element.dataset.motionBusy;
      };
      requestAnimationFrame(tick);
    }

    /**
     * Resolves `text` out of noise, left to right, starting from the receipt's
     * shorthand where there is one. Ends on exactly `text`.
     */
    decode(element: HTMLElement, text: string, from = ""): void {
      const began = performance.now();
      const duration = Math.min(900, 260 + text.length * 22);
      element.dataset.motionBusy = "1";
      element.classList.add("is-decoding");
      const tick = (now: number): void => {
        if (!element.isConnected) return;
        const t = Math.min(1, (now - began) / duration);
        const settled = Math.floor(text.length * t);
        let out = "";
        for (let i = 0; i < text.length; i += 1) {
          const char = text[i];
          if (i < settled || char === " " || char === "," ) out += char;
          else if (t < 0.25 && from[i] && from[i] !== " ") out += from[i];
          else out += DECODE_GLYPHS[Math.floor(Math.random() * DECODE_GLYPHS.length)];
        }
        element.textContent = t < 1 ? out : text;
        if (t < 1) requestAnimationFrame(tick);
        else {
          element.classList.remove("is-decoding");
          delete element.dataset.motionBusy;
        }
      };
      requestAnimationFrame(tick);
    }
  }
}
