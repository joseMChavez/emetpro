// Avisos para el operador. Se guarda la clave y no el texto, para que cambien de idioma con la interfaz.
import type { MessageKey } from "$lib/i18n/index.svelte";
import type { CommandError } from "$lib/platform";

export interface Message {
  key: MessageKey;
  params?: Record<string, string | number>;
}

/** Traduce un error de un comando del backend (o cualquier otro) a un aviso. */
export function toMessage(e: unknown): Message {
  const err = e as CommandError | null;
  switch (err?.code) {
    case "monitorDisconnected": return { key: "error.monitorDisconnected" };
    case "rehearsal": return { key: "error.rehearsal" };
    case "fileMissing": return { key: "error.fileMissing", params: { path: err.path } };
    case "invalidContent": return { key: "error.invalidContent" };
    case "invalidBible": return { key: "error.invalidBible", params: { file: err.file, reason: err.reason } };
    case "bibleNotFound": return { key: "error.bibleNotFound" };
    case "obsNotInstalled": return { key: "error.obsNotInstalled" };
    case "obsRunning": return { key: "error.obsRunning" };
    case "obsSafeMode": return { key: "error.obsSafeMode" };
    case "obsNotConnected": return { key: "error.obsNotConnected" };
    case "obs": return { key: "error.obs", params: { message: err.message } };
    case "officeNotInstalled": return { key: "error.officeNotInstalled" };
    case "conversionFailed": return { key: "error.conversionFailed", params: { file: err.file, reason: err.reason } };
    case "videoConverterMissing": return { key: "error.videoConverterMissing" };
    case "officeBusy": return { key: "error.officeBusy" };
    case "officeCanceled": return { key: "error.officeCanceled" };
    case "importFailed": return { key: "error.importFailed", params: { file: err.file, reason: err.reason } };
    case "exportFailed": return { key: "error.exportFailed", params: { reason: err.reason } };
    case "copyFailed": return { key: "error.copyFailed", params: { file: err.file, reason: err.reason } };
    case "remoteFailed": return { key: "error.remoteFailed", params: { reason: err.reason } };
    case "officeDownload": return { key: "error.officeDownload", params: { message: err.message } };
    case "whisperBusy": return { key: "error.whisperBusy" };
    case "whisperUnsupported": return { key: "error.whisperUnsupported" };
    case "whisperCanceled": return { key: "error.whisperCanceled" };
    case "whisperModelMissing": return { key: "error.whisperModelMissing" };
    case "whisperDownload": return { key: "error.whisperDownload", params: { message: err.message } };
    case "transcribeFailed": return { key: "error.transcribeFailed", params: { reason: err.reason } };
    case "separatorBusy": return { key: "error.separatorBusy" };
    case "separatorCanceled": return { key: "error.separatorCanceled" };
    case "separatorUnavailable": return { key: "error.separatorUnavailable" };
    case "separatorMissing": return { key: "error.separatorMissing" };
    case "separatorTerms": return { key: "error.separatorTerms" };
    case "multitrackEmpty": return { key: "error.multitrackEmpty" };
    case "multitrackTooMany": return { key: "error.multitrackTooMany", params: { max: err.max } };
    case "multitrackBusy": return { key: "error.multitrackBusy" };
    case "multitrackCanceled": return { key: "error.multitrackCanceled" };
    case "multitrackFailed": return { key: "error.multitrackFailed", params: { reason: err.reason } };
    case "separatorDownload": return { key: "error.separatorDownload", params: { message: err.message } };
    case "separateFailed": return { key: "error.separateFailed", params: { reason: err.reason } };
    case "prepareFailed": return { key: "error.prepareFailed", params: { reason: err.reason } };
    case "storage": return { key: "error.storage", params: { message: err.message } };
    case "internal": return { key: "error.internal", params: { message: err.message } };
    default: return { key: "error.internal", params: { message: String(e) } };
  }
}
