import { I18nManager } from "../i18n/I18nManager";
import { PRIVACY_POLICY } from "../i18n/PrivacyPolicyContent";
import { BaseView } from "./BaseView";

export class PrivacyView extends BaseView {
  public render(): HTMLElement {
    const policy = PRIVACY_POLICY[I18nManager.shared.locale];
    const main = this.createElement("article", "privacy-page page-shell");
    const heading = this.createElement("header", "privacy-page__heading");
    heading.append(
      this.createElement("span", "eyebrow", "Lumeo"),
      this.createElement("h1", "page-title", policy.title),
      this.createElement("p", "privacy-page__updated", policy.updated),
      this.createElement("p", "page-subtitle", policy.intro),
    );
    main.append(heading);
    policy.sections.forEach(section => this.section(main, section.heading, section.paragraphs));
    return main;
  }

  private section(root: HTMLElement, title: string, paragraphs: readonly string[]): void {
    const section = this.createElement("section", "privacy-page__section");
    section.append(this.createElement("h2", "privacy-page__title", title), ...paragraphs.map((text) => this.createElement("p", "", text)));
    root.append(section);
  }
}
