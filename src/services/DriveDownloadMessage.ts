import { BookDownloadError } from "../diagnostics/StartTelemetry";
import { GoogleDriveAccessError } from "../external/GoogleDriveLibraryService";
import { ComicArchiveUnavailableError, DamagedFileError, UnsupportedFileError } from "../importers/LocalFileImporter";
import { I18nManager, type TranslationKey } from "../i18n/I18nManager";

const tr = (key: TranslationKey, parameters?: Readonly<Record<string, string | number>>): string => I18nManager.shared.t(key, parameters);

/** What kind of failure stopped a book download; each has its own advice to the reader. */
export type DriveDownloadFailure = "access" | "network" | "incomplete" | "storage" | "format" | "damaged" | "prepare" | "size" | "busy" | "unknown";

/**
 * The message a failed download of a Drive book shows, by what really failed: Drive refused the
 * file, the connection dropped, the phone has no room, or the file is not a readable book. The
 * technical code stays in the logs (StartTelemetry); only the advice reaches the screen.
 */
export function driveDownloadFailure(error: unknown): { kind: DriveDownloadFailure; message: string; messageKey: TranslationKey } {
  const failure = driveDownloadFailureKey(error);
  return { ...failure, message: tr(failure.messageKey) };
}

/** The failure and the key of its advice: the screen translates it when it shows it, so it always
 *  follows the language chosen in Lumeo, even when the language changed after the failure. */
export function driveDownloadFailureKey(error: unknown): { kind: DriveDownloadFailure; messageKey: TranslationKey } {
  const tr = (key: TranslationKey): TranslationKey => key;
  if (error instanceof BookDownloadError) {
    switch (error.code) {
      case "DOWNLOAD_HTTP_401": return { kind: "access", messageKey: tr("download.http401") };
      case "DOWNLOAD_HTTP_403": return { kind: "access", messageKey: tr("download.http403") };
      case "DOWNLOAD_HTTP_404": return { kind: "access", messageKey: tr("download.http404") };
      case "DOWNLOAD_HTTP_429": return { kind: "network", messageKey: tr("download.rateLimited") };
      case "DOWNLOAD_NOT_DOWNLOADABLE": return { kind: "access", messageKey: tr("download.notDownloadable") };
      case "DOWNLOAD_TIMEOUT": return { kind: "network", messageKey: tr("download.timeout") };
      case "DOWNLOAD_INCOMPLETE": return { kind: "incomplete", messageKey: tr("download.incomplete") };
      case "DOWNLOAD_INVALID_RESPONSE": return { kind: "access", messageKey: tr("download.invalidResponse") };
      case "FILE_FORMAT_MISMATCH": return { kind: "format", messageKey: tr("download.format") };
      case "DOWNLOAD_NETWORK_FAILED": case "DOWNLOAD_CORS_FAILED": case "DOWNLOAD_URL_FAILED":
        return { kind: "network", messageKey: tr("download.network") };
      case "DOWNLOAD_TOO_LARGE": return { kind: "size", messageKey: tr("download.tooLarge") };
      case "EPUB_INVALID": return { kind: "format", messageKey: tr("download.format") };
      case "INDEXEDDB_SAVE_FAILED": return { kind: "storage", messageKey: tr("download.saveFailed") };
      case "DOWNLOAD_ALREADY_RUNNING": return { kind: "busy", messageKey: tr("download.busy") };
      default: break;
    }
  }
  if (error instanceof GoogleDriveAccessError) {
    if (error.code === "DRIVE_CONNECTION_FAILED") return { kind: "network", messageKey: tr("download.driveConnection") };
    if (error.code === "DRIVE_RATE_LIMITED") return { kind: "network", messageKey: tr("download.rateLimited") };
    return { kind: "access", messageKey: tr("download.driveAccess") };
  }
  if (error instanceof DOMException && error.name === "QuotaExceededError") return { kind: "storage", messageKey: tr("download.noSpace") };
  if (error instanceof Error && /espaço/i.test(error.message)) return { kind: "storage", messageKey: tr("download.noSpace") };
  if (error instanceof ComicArchiveUnavailableError) return { kind: "prepare", messageKey: tr("download.prepareFailed") };
  if (error instanceof DamagedFileError) return { kind: "damaged", messageKey: tr("download.damaged") };
  if (error instanceof UnsupportedFileError || (error instanceof Error && /^(IMPORT_|EPUB_|PDF_|CB[RZ]_)/.test(error.message))) return { kind: "format", messageKey: tr("download.format") };
  return { kind: "unknown", messageKey: tr("download.unknown") };
}
