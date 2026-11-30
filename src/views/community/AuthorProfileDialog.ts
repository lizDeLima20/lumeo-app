import { AuthorDriveFailure, driveImageUrl } from "../../community/AuthorDrive";
import type { AuthorProfile } from "../../community/CommunityTypes";
import { LumeoCommunity } from "../../community/LumeoCommunity";
import { STUDIO_IMAGE_TYPES } from "../../studio/media/StudioImageImporter";
import { pickImages } from "../studio/StudioDom";
import { avatar, button, communityErrorText, el, labelled, openDialog, tr } from "./CommunityDom";

/**
 * The author's profile: pen name, biography and photo - none, the Google account's photo, or an
 * image from the device (sent to the author's own Drive, never to Lumeo's servers).
 * Resolves with the saved profile, or null when closed without saving.
 */
export function openAuthorProfileDialog(community: LumeoCommunity, current: AuthorProfile | null): Promise<AuthorProfile | null> {
  let saved: AuthorProfile | null = null;
  return openDialog(tr(current ? "community.profile.edit" : "community.profile.create"), (panel, close) => {
    let photoSource: AuthorProfile["photoSource"] = current?.photoSource ?? (community.viewer.photoUrl ? "google" : "none");
    let photoUrl: string | null = current?.photoUrl ?? community.viewer.photoUrl;
    const name = el("input", "input"); name.maxLength = 60; name.value = current?.penName ?? community.viewer.displayName ?? "";
    const bio = el("textarea", "input"); bio.rows = 4; bio.maxLength = 600; bio.value = current?.bio ?? ""; bio.placeholder = tr("community.profile.bioPlaceholder");
    const preview = el("div", "community-profile__photo");
    const status = el("p", "community-status"); status.setAttribute("role", "status");
    const paint = (): void => { preview.replaceChildren(avatar(name.value, photoSource === "none" ? null : photoUrl, "community-avatar community-avatar--large")); };
    const choices = el("div", "community-dialog__actions");
    if (community.viewer.photoUrl) choices.append(button("button button--secondary", tr("community.profile.useGoogle"), () => { photoSource = "google"; photoUrl = community.viewer.photoUrl; paint(); }));
    const pick = button("button button--secondary", tr("community.profile.pickPhoto"), () => void (async () => {
      const [file] = await pickImages(false);
      if (!file) return;
      if (!STUDIO_IMAGE_TYPES.includes(file.type) || file.size > 5 * 1024 * 1024) { status.textContent = tr("community.profile.photoInvalid"); return; }
      status.textContent = tr("community.drive.sending"); pick.disabled = true;
      try {
        if (!community.drive) throw new AuthorDriveFailure("DRIVE_NOT_AVAILABLE");
        const upload = await community.drive.publish(`lumeo-autor.${file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg"}`, file.type, new Uint8Array(await file.arrayBuffer()), { folder: "feedRoot", role: "authorPhoto" });
        photoSource = "drive"; photoUrl = driveImageUrl(upload.fileId, 400); status.textContent = ""; paint();
      } catch (error) { status.textContent = communityErrorText(error); }
      finally { pick.disabled = false; }
    })());
    pick.disabled = !LumeoCommunity.driveAvailable;
    choices.append(pick, button("button button--secondary", tr("community.profile.noPhoto"), () => { photoSource = "none"; photoUrl = null; paint(); }));
    name.addEventListener("input", paint);
    const save = button("button button--primary", tr("community.save"), () => void (async () => {
      save.disabled = true; status.textContent = tr("community.saving");
      try {
        saved = await community.api.saveProfile({ penName: name.value, bio: bio.value, photoUrl: photoSource === "none" ? null : photoUrl, photoSource });
        await community.me(true); close();
      } catch (error) { status.textContent = communityErrorText(error); save.disabled = false; }
    })());
    const actions = el("div", "community-dialog__actions"); actions.append(button("button button--secondary", tr("community.cancel"), close), save);
    paint();
    panel.append(el("p", "community-dialog__help", tr("community.profile.help")), preview, choices,
      labelled(tr("community.profile.penName"), name), labelled(tr("community.profile.bio"), bio),
      el("p", "community-dialog__help", tr(LumeoCommunity.driveAvailable ? "community.profile.photoPrivacy" : "community.drive.unavailable")), status, actions);
  }).then(() => saved);
}
