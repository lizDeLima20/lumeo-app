import { BookDownloadError } from "../diagnostics/StartTelemetry";
import { GoogleDriveAccessError } from "../external/GoogleDriveLibraryService";
import { UnsupportedFileError } from "../importers/LocalFileImporter";
import { I18nManager, type TranslationKey } from "../i18n/I18nManager";

const tr = (key: TranslationKey, parameters?: Readonly<Record<string, string | number>>): string => I18nManager.shared.t(key, parameters);

/** What kind of failure stopped a book download; each has its own advice to the reader. */
export type DriveDownloadFailure = "access" | "network" | "storage" | "format" | "size" | "busy" | "unknown";

/**
 * The message a failed download of a Drive book shows, by what really failed: Drive refused the
 * file, the connection dropped, the phone has no room, or the file is not a readable book. The
 * technical code stays in the logs (StartTelemetry); only the advice reaches the screen.
 */
export function driveDownloadFailure(error: unknown): { kind: DriveDownloadFailure; message: string } {
  if (error instanceof BookDownloadError) {
    switch (error.code) {
      case "DOWNLOAD_HTTP_401": return { kind: "access", message: tr("download.http401") };
      case "DOWNLOAD_HTTP_403": return { kind: "access", message: tr("download.http403") };
      case "DOWNLOAD_HTTP_404": return { kind: "access", message: tr("download.http404") };
      case "DOWNLOAD_HTTP_429": return { kind: "network", message: tr("download.rateLimited") };
      case "DOWNLOAD_NOT_DOWNLOADABLE": return { kind: "access", message: tr("download.notDownloadable") };
      case "DOWNLOAD_TIMEOUT": return { kind: "network", message: tr("download.timeout") };
      case "DOWNLOAD_INCOMPLETE": return { kind: "network", message: tr("download.incomplete") };
      case "DOWNLOAD_NETWORK_FAILED": case "DOWNLOAD_CORS_FAILED": case "DOWNLOAD_URL_FAILED":
        return { kind: "network", message: tr("download.network") };
      case "DOWNLOAD_TOO_LARGE": return { kind: "size", message: tr("download.tooLarge") };
      case "EPUB_INVALID": return { kind: "format", message: tr("download.format") };
      case "INDEXEDDB_SAVE_FAILED": return { kind: "storage", message: tr("download.saveFailed") };
      case "DOWNLOAD_ALREADY_RUNNING": return { kind: "busy", message: tr("download.busy") };
      default: break;
    }
  }
  if (error instanceof GoogleDriveAccessError) {
    if (error.code === "DRIVE_CONNECTION_FAILED") return { kind: "network", message: tr("download.driveConnection") };
    if (error.code === "DRIVE_RATE_LIMITED") return { kind: "network", message: tr("download.rateLimited") };
    return { kind: "access", message: tr("download.driveAccess") };
  }
  if (error instanceof DOMException && error.name === "QuotaExceededError") return { kind: "storage", message: tr("download.noSpace") };
  if (error instanceof Error && /espaço/i.test(error.message)) return { kind: "storage", message: tr("download.noSpace") };
  if (error instanceof UnsupportedFileError || (error instanceof Error && /^(IMPORT_|EPUB_|PDF_|CB[RZ]_)/.test(error.message))) return { kind: "format", message: tr("download.format") };
  return { kind: "unknown", message: tr("download.unknown") };
}
