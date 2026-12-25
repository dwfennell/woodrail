// A page's elements without a page, for the HUD's unit tests (Vitest runs in Node): what a card builds and hears, as
// far as those tests go. No layout, no styles, and markup set by `innerHTML` is kept as the text it was, not parsed
// (`markup`): a test of a name from a save looks for it there.

type Heard = { type: string; target: FakeElement; stopPropagation(): void; preventDefault(): void } & Record<string, unknown>;

export class FakeElement {
  children: FakeElement[] = [];
  parentElement: FakeElement | null = null;
  className = "";
  id = "";
  hidden = false;
  disabled = false;
  value = "";
  title = "";
  scrollTop = 0;
  readonly dataset: Record<string, string> = {};
  readonly style = { setProperty: () => {} } as Record<string, unknown>;
  private readonly attrs = new Map<string, string>();
  private readonly ears = new Map<string, ((e: Heard) => void)[]>();
  private words = "";
  private html = "";

  constructor(
    readonly tagName: string,
    private readonly doc: FakeDocument,
  ) {}

  get classList() {
    const all = () => this.className.split(" ").filter(Boolean);
    const set = (c: string, on: boolean) => (this.className = [...all().filter((x) => x !== c), ...(on ? [c] : [])].join(" "));
    return {
      contains: (c: string) => all().includes(c),
      add: (...cs: string[]) => cs.forEach((c) => set(c, true)),
      remove: (...cs: string[]) => cs.forEach((c) => set(c, false)),
      toggle: (c: string, on = !all().includes(c)) => (set(c, on), on),
    };
  }

  get textContent(): string {
    return this.words + this.children.map((c) => c.textContent).join("");
  }
  set textContent(t: string) {
    this.empty();
    this.words = t;
  }

  get innerHTML(): string {
    return this.html;
  }
  set innerHTML(t: string) {
    this.empty();
    this.html = t;
  }
  private empty(): void {
    for (const c of this.children) c.out();
    this.children = [];
    this.words = "";
    this.html = "";
  }

  /** This element and all under it. */
  all(): FakeElement[] {
    return [this, ...this.children.flatMap((c) => c.all())];
  }
  /** Every string set as markup, here and below. */
  markup(): string {
    return this.all().map((e) => e.html).join("\n");
  }
  /** The first element with class `cls`, here or below. */
  find(cls: string): FakeElement {
    const e = this.all().find((x) => x.classList.contains(cls));
    if (!e) throw new Error(`no .${cls}`);
    return e;
  }

  append(...es: (FakeElement | string)[]): void {
    for (const e of es) {
      if (typeof e === "string") {
        this.words += e;
        continue;
      }
      e.remove();
      e.parentElement = this;
      this.children.push(e);
    }
  }
  appendChild(e: FakeElement): FakeElement {
    this.append(e);
    return e;
  }
  replaceChildren(...es: FakeElement[]): void {
    this.empty();
    this.append(...es);
  }
  before(e: FakeElement): void {
    const p = this.parentElement;
    if (!p) return;
    e.remove();
    e.parentElement = p;
    p.children.splice(p.children.indexOf(this), 0, e);
  }
  /** (Markup isn't parsed: a stand-in for what it would have made.) */
  get firstElementChild(): FakeElement | null {
    return this.children[0] ?? (this.html ? new FakeElement("MARKUP", this.doc) : null);
  }
  querySelector(): null {
    return null;
  }
  remove(): void {
    const p = this.parentElement;
    if (p) p.children = p.children.filter((c) => c !== this);
    this.out();
  }
  /** Out of the page: what had the focus has it no more. */
  private out(): void {
    this.parentElement = null;
    if (this.contains(this.doc.activeElement)) this.doc.activeElement = null;
  }
  contains(e: unknown): boolean {
    return this.all().includes(e as FakeElement);
  }

  setAttribute(k: string, v: string): void {
    this.attrs.set(k, v);
  }
  getAttribute(k: string): string | null {
    return this.attrs.get(k) ?? null;
  }
  removeAttribute(k: string): void {
    this.attrs.delete(k);
  }

  addEventListener(type: string, fn: (e: Heard) => void): void {
    this.ears.set(type, [...(this.ears.get(type) ?? []), fn]);
  }
  removeEventListener(): void {}
  /** An event here, heard here and by each element above till one stops it. */
  fire(type: string, more: Record<string, unknown> = {}): void {
    let stopped = false;
    const e = { type, target: this, stopPropagation: () => (stopped = true), preventDefault: () => {}, ...more } as unknown as Heard;
    for (let at: FakeElement | null = this; at && !stopped; at = at.parentElement) for (const fn of at.ears.get(type) ?? []) fn(e);
  }
  focus(): void {
    this.doc.activeElement = this;
  }
  blur(): void {
    if (this.doc.activeElement !== this) return;
    this.doc.activeElement = null;
    this.fire("blur");
  }
  select(): void {}
}

export class FakeDocument {
  activeElement: FakeElement | null = null;
  createElement(tag: string): FakeElement {
    return new FakeElement(tag.toUpperCase(), this);
  }
}
