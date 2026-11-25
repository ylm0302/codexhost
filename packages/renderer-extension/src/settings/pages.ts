import {
  createUsageStatisticsPage,
  type RendererUsageStatisticsHostsProvider,
  type RendererUsageStatisticsRequest,
} from "../console/pages/usage-statistics.js";
import { consoleMessages } from "../console/messages.js";
import type { RemoteConnectionsControl } from "../remote-connections-control.js";
import type {
  ReleaseAnnouncement,
  ReleaseAnnouncementAcknowledgeParams,
  ReleaseAnnouncementGetParams,
  ReleaseAnnouncementGetResult,
  UpdateCheckResult,
  UpdateInstallation,
  UpdateStartResult,
  UpdateStatus,
  UpdateStatusResult,
} from "@codexhost/shared-contracts";

import {
  createRendererSettingsPageRegistry,
  type RendererSettingsPageDefinition,
  type RendererSettingsPageMountContext,
  type RendererSettingsPageRegistry,
} from "./core.js";
import { createRendererSettingsIcon, type RendererSettingsIconName } from "./icons.js";
import {
  DEFAULT_RENDERER_SETTINGS_MESSAGES,
  type RendererSettingsMessages,
} from "./localization.js";
import type { RendererConnectionDiagnostics } from "./connections-page.js";
import {
  createSessionImportSettingsPage,
  type RendererSessionImportClient,
  type RendererImportedThreadOpener,
} from "./session-import-page.js";
import { createAppearanceSettingsPage } from "./appearance-page.js";
import {
  createDesktopExtensionsSettingsPage,
  type RendererDesktopExtensionsClient,
} from "./desktop-extensions-page.js";
import type { RendererSettingsPluginPagesSource } from "./desktop-extension-settings-pages.js";
import type { LoadedSessionsClient } from "./loaded-sessions-table.js";
import { createReleaseNotesElement } from "./release-notes.js";
import {
  openReleaseAnnouncementDialog,
  type ReleaseAnnouncementDialogHandle,
} from "./release-announcement-dialog.js";
import { createAccountsSettingsPage, type RendererCodexAccountClient } from "./accounts-page.js";
import { createDelegationSettingsPage, type RendererDelegationClient } from "./delegation-page.js";
import {
  createHarnessSchedulesPage,
  type HarnessSchedulesPageOptions,
} from "./harness-schedules-page.js";

export type {
  RendererConnectionAgentSnapshot,
  RendererConnectionDiagnostics,
  RendererConnectionHostSnapshot,
  RendererConnectionSnapshot,
} from "./connections-page.js";
import {
  RendererUpdateRequestTimeoutError,
  runBoundedRendererUpdateRequest,
} from "./update-request.js";

import { createRendererUpdateStatusPoll } from "./update-status-poll.js";
import { describeUpdateFailure } from "./update-failure-messages.js";
import { RendererRequestTransportError } from "../renderer-request-sender.js";

export const CODEXHOST_GITHUB_REPOSITORY_URL = "https://github.com/BytePioneer-AI/codex-host";
export const CODEXHOST_RELEASES_LATEST_URL = `${CODEXHOST_GITHUB_REPOSITORY_URL}/releases/latest`;
export const CODEXHOST_NPM_MANUAL_UPDATE_COMMAND = "npm install -g @codexhost/cli@latest";

interface RendererUserAgentData {
  readonly platform?: string;
  readonly architecture?: string;
  readonly bitness?: string;
}

function rendererUserAgentData(navigator: Navigator): RendererUserAgentData | undefined {
  return (navigator as Navigator & { userAgentData?: RendererUserAgentData }).userAgentData;
}

function isWindowsRenderer(window: Window | null | undefined): boolean {
  const navigator = window?.navigator;
  if (!navigator) return false;
  const identity = `${rendererUserAgentData(navigator)?.platform ?? ""} ${navigator.platform ?? ""} ${navigator.userAgent}`;
  return /windows|win32|win64/iu.test(identity);
}

function windowsInstallerDownloadUrl(window: Window | null | undefined, version: string): string {
  const navigator = window?.navigator;
  const hints = navigator ? rendererUserAgentData(navigator) : undefined;
  const identity = `${hints?.architecture ?? ""} ${hints?.platform ?? ""} ${navigator?.platform ?? ""} ${navigator?.userAgent ?? ""}`;
  const architecture = /arm64|aarch64|\barm\b/iu.test(identity) ? "arm64" : "x64";
  return `https://github.com/BytePioneer-AI/codex-host/releases/download/v${version}/codexhost-${version}-windows-${architecture}.exe`;
}

export const DEFAULT_RENDERER_SETTINGS_PAGE_IDS = [
  "desktop-extensions",
  "accounts",
  "delegation",
  "session-import",
  "usage-statistics",
  "appearance",
  "about",
] as const;

export type DefaultRendererSettingsPageId = (typeof DEFAULT_RENDERER_SETTINGS_PAGE_IDS)[number];

export interface RendererUpdateClient {
  checkUpdate(): Promise<UpdateCheckResult | null>;
  startUpdate(): Promise<UpdateStartResult>;
  readUpdateStatus(): Promise<UpdateStatusResult>;
  getReleaseAnnouncement?(
    params?: ReleaseAnnouncementGetParams,
  ): Promise<ReleaseAnnouncementGetResult | null>;
  acknowledgeReleaseAnnouncement?(params: ReleaseAnnouncementAcknowledgeParams): Promise<void>;
  /** Opens the local codexhost console; absent on Hosts that cannot. */
  openConsole?(): Promise<unknown>;
  openWeb?(): Promise<unknown>;
}

function panelIconName(view: string): RendererSettingsIconName {
  if (view === "failed" || view === "error") return "alert";
  if (view === "unavailable") return "unavailable";
  if (view === "current") return "check";
  return "updates";
}

function createPanelHead(document: Document, view: string, title: string): HTMLElement {
  const head = document.createElement("div");
  head.className = "settings-update-panel__head";
  const label = document.createElement("strong");
  label.className = "settings-update-panel__title";
  label.textContent = title;
  head.append(createRendererSettingsIcon(panelIconName(view), 16), label);
  return head;
}

function createPanelActions(document: Document, ...buttons: readonly HTMLElement[]): HTMLElement {
  const actions = document.createElement("div");
  actions.className = "settings-update-actions";
  actions.append(...buttons);
  return actions;
}

function installationLabel(
  installation: UpdateInstallation | null,
  messages: RendererSettingsMessages,
): string {
  if (installation === "npm") return messages.updateInstallationNpm;
  if (installation === "windows-installer") {
    return messages.updateInstallationWindowsInstaller;
  }
  if (installation === "macos-dmg") return messages.updateInstallationMacOsDmg;
  if (installation === "linux-archive") return messages.updateInstallationLinuxArchive;
  return messages.updateInstallationUnknown;
}

function isPendingStatus(status: UpdateStatus | null): boolean {
  return status !== null && status.phase !== "succeeded" && status.phase !== "failed";
}

function statusMessage(
  status: UpdateStatus | null,
  messages: RendererSettingsMessages,
): string | null {
  if (!status) return null;
  if (status.phase === "succeeded") return messages.updateSucceeded;
  if (status.phase === "failed") return describeUpdateFailure(status.error, messages);
  if (status.phase === "waiting-for-exit") return messages.updateWaitingForExit;
  if (status.phase === "installing") {
    return status.installation === "npm" ? messages.updateInstallingNpm : messages.updateInstalling;
  }
  if (status.phase === "restarting") return messages.updateRestarting;
  if (status.phase === "downloading") return messages.updateDownloading;
  return messages.updatePreparing;
}

function formatUpdateBytes(value: number): string {
  if (value < 1024) return `${value} B`;
  const units = ["KB", "MB", "GB"];
  let scaled = value;
  let unit = "B";
  for (const nextUnit of units) {
    scaled /= 1024;
    unit = nextUnit;
    if (scaled < 1024 || nextUnit === units.at(-1)) break;
  }
  return `${scaled.toFixed(scaled >= 10 ? 0 : 1)} ${unit}`;
}

function consoleSection(
  document: Document,
  messages: RendererSettingsMessages,
  client: RendererUpdateClient | null,
): HTMLElement | null {
  if (!client?.openConsole) return null;
  const openConsole = client.openConsole.bind(client);
  const section = document.createElement("div");
  section.className = "settings-about-repository";
  const copy = document.createElement("p");
  copy.textContent = messages.aboutConsole;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "settings-command-button settings-command-button--secondary";
  button.textContent = messages.aboutConsoleOpen;
  const status = document.createElement("p");
  status.setAttribute("role", "status");
  status.hidden = true;
  button.addEventListener("click", () => {
    button.disabled = true;
    button.textContent = messages.aboutConsoleOpening;
    status.hidden = true;
    void openConsole()
      .catch((error: unknown) => {
        status.textContent = `${messages.aboutConsoleFailed}: ${error instanceof Error ? error.message : String(error)}`;
        status.hidden = false;
      })
      .finally(() => {
        button.disabled = false;
        button.textContent = messages.aboutConsoleOpen;
      });
  });
  section.append(copy, button, status);
  return section;
}

function aboutPage(
  messages: RendererSettingsMessages,
  getClient: () => RendererUpdateClient | null = () => null,
): RendererSettingsPageDefinition {
  return Object.freeze({
    id: "about",
    label: messages.pageLabels.about,
    icon: "about",
    mount(context: RendererSettingsPageMountContext) {
      const document = context.content.ownerDocument;
      const heading = document.createElement("div");
      heading.className = "settings-section-label";
      heading.textContent = messages.pageLabels.about;

      const panel = document.createElement("section");
      panel.className = "settings-about-panel";
      const product = document.createElement("strong");
      product.className = "settings-about-product";
      product.textContent = "CodexHost";
      const tagline = document.createElement("strong");
      tagline.className = "settings-about-tagline";
      tagline.textContent = messages.aboutTagline;
      const introduction = document.createElement("div");
      introduction.className = "settings-about-copy";
      for (const paragraphText of messages.aboutParagraphs) {
        const paragraph = document.createElement("p");
        paragraph.textContent = paragraphText;
        introduction.append(paragraph);
      }
      const starCallout = document.createElement("p");
      starCallout.className = "settings-about-star-callout";
      starCallout.textContent = messages.aboutStarCallout;
      const repositorySection = document.createElement("div");
      repositorySection.className = "settings-about-repository";
      const openSource = document.createElement("p");
      openSource.textContent = messages.aboutOpenSource;
      const repository = document.createElement("a");
      repository.className = "settings-about-repository-link";
      repository.href = CODEXHOST_GITHUB_REPOSITORY_URL;
      repository.target = "_blank";
      repository.rel = "noopener noreferrer";
      const repositoryUrl = document.createElement("code");
      repositoryUrl.textContent = CODEXHOST_GITHUB_REPOSITORY_URL;
      repository.append(
        createRendererSettingsIcon("external-link", 14),
        messages.aboutRepository,
        repositoryUrl,
      );
      repositorySection.append(openSource, repository);
      panel.append(product, tagline, introduction, starCallout, repositorySection);
      const consoleEntry = consoleSection(document, messages, getClient());
      if (consoleEntry) panel.append(consoleEntry);
      context.content.append(heading, panel);
      return undefined;
    },
  });
}

function updateStarBanner(document: Document, messages: RendererSettingsMessages): HTMLElement {
  const banner = document.createElement("div");
  banner.className = "settings-update-star";
  const copy = document.createElement("p");
  copy.className = "settings-update-star__copy";
  copy.textContent = messages.updateStarCallout;
  const link = document.createElement("a");
  link.className = "settings-update-link settings-update-star__link";
  link.href = CODEXHOST_GITHUB_REPOSITORY_URL;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  const star = createRendererSettingsIcon("star", 14);
  star.classList.add("settings-update-star__mark");
  link.append(createRendererSettingsIcon("github", 15), messages.updateStarLink, star);
  banner.append(copy, link);
  return banner;
}

export function createDefaultRendererSettingsPages(
  messages: RendererSettingsMessages = DEFAULT_RENDERER_SETTINGS_MESSAGES,
  getUpdateClient: () => RendererUpdateClient | null = () => null,
  getDiagnostics: () => RendererConnectionDiagnostics | null = () => null,
  getAccountClient: () => RendererCodexAccountClient | null = () => null,
  getSessionImportClient: (hostId?: string) => RendererSessionImportClient | null = () => null,
  openImportedThread: RendererImportedThreadOpener | null = () =>
    Promise.reject(new Error("Imported Thread navigation is unavailable")),
  getLoadedSessionsClient: () => LoadedSessionsClient | null = () => null,
  requestUsageStatistics: RendererUsageStatisticsRequest = () =>
    Promise.reject(new Error("Local Host connection is unavailable")),
  usageStatisticsHosts?: RendererUsageStatisticsHostsProvider,
  harnessSchedules?: HarnessSchedulesPageOptions,
  getDesktopExtensionsClient: () => RendererDesktopExtensionsClient | null = () => null,
  pluginPages?: RendererSettingsPluginPagesSource,
  getDelegationClient: () => RendererDelegationClient | null = () => null,
): readonly RendererSettingsPageDefinition[] {
  return Object.freeze([
    createDesktopExtensionsSettingsPage(messages, getDesktopExtensionsClient, pluginPages),
    createAccountsSettingsPage(messages, getAccountClient),
    createDelegationSettingsPage(messages, getDiagnostics, getDelegationClient),
    ...(harnessSchedules ? [createHarnessSchedulesPage(messages, harnessSchedules)] : []),
    createSessionImportSettingsPage(
      messages,
      getSessionImportClient,
      openImportedThread,
      getDiagnostics,
    ),
    createUsageStatisticsPage(
      consoleMessages(messages.locale),
      requestUsageStatistics,
      messages.locale,
      usageStatisticsHosts,
    ),
    createAppearanceSettingsPage(messages, getLoadedSessionsClient),
    aboutPage(messages, getUpdateClient),
  ]);
}

export function createDefaultRendererSettingsRegistry(
  messages: RendererSettingsMessages = DEFAULT_RENDERER_SETTINGS_MESSAGES,
  getUpdateClient: () => RendererUpdateClient | null = () => null,
  getDiagnostics: () => RendererConnectionDiagnostics | null = () => null,
  getAccountClient: () => RendererCodexAccountClient | null = () => null,
  getSessionImportClient: (hostId?: string) => RendererSessionImportClient | null = () => null,
  openImportedThread?: RendererImportedThreadOpener,
  requestUsageStatistics?: RendererUsageStatisticsRequest,
  usageStatisticsHosts?: RendererUsageStatisticsHostsProvider,
  getDesktopExtensionsClient?: () => RendererDesktopExtensionsClient | null,
  getDelegationClient?: () => RendererDelegationClient | null,
): RendererSettingsPageRegistry {
  return createRendererSettingsPageRegistry(
    createDefaultRendererSettingsPages(
      messages,
      getUpdateClient,
      getDiagnostics,
      getAccountClient,
      getSessionImportClient,
      openImportedThread,
      undefined,
      requestUsageStatistics,
      usageStatisticsHosts,
      undefined,
      getDesktopExtensionsClient,
      undefined,
      getDelegationClient,
    ),
  );
}

export type { RendererCodexAccountClient } from "./accounts-page.js";
export type { RendererDelegationClient } from "./delegation-page.js";
export type { RendererDesktopExtensionsClient } from "./desktop-extensions-page.js";
