import { BaseView } from "./BaseView";

/**
 * A screen whose code is loaded only when it opens (its own chunk): the router gets this at once,
 * and the real view is mounted inside as soon as its module arrives. Leaving before that is safe:
 * the late view is never mounted. Used for the Comunidade, which the app's start never needs.
 */
export class LazyView extends BaseView {
  private inner: BaseView | null = null;
  private generation = 0;

  public constructor(private readonly load: () => Promise<BaseView>, private readonly labels: { loading: string; failed: string }) { super(); }

  public render(): HTMLElement {
    const run = ++this.generation;
    const host = this.createElement("section", "lazy-view");
    const status = this.createElement("p", "page-subtitle lazy-view__status", this.labels.loading);
    status.setAttribute("role", "status");
    host.append(status);
    void this.load().then(view => {
      if (run !== this.generation) return;
      this.inner = view; view.mount(host);
    }).catch(() => { if (run === this.generation) status.textContent = this.labels.failed; });
    return host;
  }

  public override unmount(): void {
    this.generation++;
    this.inner?.unmount(); this.inner = null;
    super.unmount();
  }
}
