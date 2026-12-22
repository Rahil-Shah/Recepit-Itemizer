namespace ReceiptRing.Services {
  export class ImagePreviewService {
    // The photo on show, or on its way to being. Reading a file takes a moment,
    // and one that was cleared or replaced meanwhile must not reappear.
    private current: File | null = null;

    show(file: File, image: HTMLImageElement, container: HTMLElement): void {
      this.current = file;
      const reader = new FileReader();
      reader.onload = () => {
        if (this.current !== file) return;
        image.src = String(reader.result);
        container.classList.remove("hidden");
      };
      reader.readAsDataURL(file);
    }

    clear(input: HTMLInputElement, image: HTMLImageElement, container: HTMLElement): void {
      this.current = null;
      input.value = "";
      image.removeAttribute("src");
      container.classList.add("hidden");
    }
  }
}
