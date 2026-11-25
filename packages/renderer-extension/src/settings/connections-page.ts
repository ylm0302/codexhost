import type {
  CodexhostError,
  HarnessInstallationState,
  HarnessLaunchSettings,
  HarnessPluginDescriptor,
} from "@codexhost/shared-contracts";

import {
  getSharedAgentGroupPreferenceStore,
  type AgentGroupEntry,
  type AgentGroupPreferenceStore,
  type AgentGroupSection,
} from "../agent-group-preference.js";
import type { ExternalRendererAgent, RendererAgentAvailability } from "../agent-selection-state.js";
import { rendererAgentLabel } from "../renderer-agent-icon.js";
import type { RendererAdapterStatus } from "../versioned-renderer-adapter.js";
import {
  connectionStatusLabel,
  connectionStatusTone,
  createConnectionIdentityIcon,
  createConnectionRowView,
  reconcileElementChildren,
  type ConnectionListItem,
  type ConnectionRowGroupController,
  type ConnectionRowView,
} from "./connection-row.js";
import { harnessInstallStore } from "./harness-install-store.js";
import { harnessHasInstallCommands } from "./harness-installation-guides.js";
import { createHarnessInstallationPanel } from "./harness-installation-panel.js";
import { createHarnessLaunchControls } from "./harness-launch-controls.js";
import type { RendererSettingsMessages } from "./localization.js";
import { createRendererSettingsIcon } from "./icons.js";

export const CODEXHOST_GITHUB_ISSUES_NEW_URL =
  "https://github.com/BytePioneer-AI/codex-host/issues/new";

export interface RendererConnectionAgentSnapshot {
  readonly agent: ExternalRendererAgent;
  readonly plugin?: HarnessPluginDescriptor;
  readonly availability: RendererAgentAvailability;
  readonly error: CodexhostError | null;
  readonly webUiAvailable?: true;
}

export interface RendererConnectionHostSnapshot {
  readonly hostId: string;
  readonly active: boolean;
  readonly agents: readonly RendererConnectionAgentSnapshot[];
  readonly directoryError?: string;
  readonly directoryUnsupported?: boolean;
}

export interface RendererConnectionSnapshot {
  readonly adapter: RendererAdapterStatus;
  readonly hosts: readonly RendererConnectionHostSnapshot[];
}

export interface RendererConnectionDiagnostics {
  snapshot(): RendererConnectionSnapshot;
  /** With a Host, wait for existing diagnostics and start a fresh post-mutation inspection. */
  refresh(hostId?: string, credentialAccess?: "retry"): Promise<void>;
  openWebUi?(hostId: string, agent: ExternalRendererAgent): Promise<void>;
  installation?(
    hostId: string,
    agent: ExternalRendererAgent,
    action: "check" | "update" | "install",
    confirmedVersion?: string,
  ): Promise<HarnessInstallationState>;
  getLaunchSettings?(hostId: string, agent: ExternalRendererAgent): Promise<HarnessLaunchSettings>;
  setLaunchSettings?(
    hostId: string,
    agent: ExternalRendererAgent,
    path: string | null,
  ): Promise<HarnessLaunchSettings>;
  subscribe(listener: () => void): () => void;
}

function diagnosticText(
  hostId: string,
  item: Pick<ConnectionListItem, "name" | "availability" | "error">,
): string {
  const error = item.error;
  return [
    "codexhost connection diagnostics",
    `host: ${hostId}`,
    `agent: ${item.name}`,
    `status: ${item.availability}`,
    ...(error
      ? [
          `error.code: ${error.code}`,
          `error.message: ${error.message}`,
          `retryable: ${error.retryable}`,
          ...(error.stage ? [`stage: ${error.stage}`] : []),
          ...(error.durationMs !== undefined ? [`durationMs: ${error.durationMs}`] : []),
          ...(error.diagnostic ? [`diagnostic: ${error.diagnostic}`] : []),
          ...(error.stderrTail ? [`stderr:\n${error.stderrTail}`] : []),
        ]
      : []),
  ].join("\n");
}

function setCopyButtonLabel(button: HTMLButtonElement, label: string): void {
  button.replaceChildren(createRendererSettingsIcon("copy", 16), label);
}

function showCopyButtonFeedback(
  button: HTMLButtonElement,
  label: string,
  restoreLabel: string,
): void {
  setCopyButtonLabel(button, label);
  button.ownerDocument.defaultView?.setTimeout(() => {
    setCopyButtonLabel(button, restoreLabel);
  }, 2_000);
}

function copyDiagnosticsToClipboard(
  document: Document,
  button: HTMLButtonElement,
  report: string,
  messages: RendererSettingsMessages,
  restoreLabel: string,
): void {
  const clipboard = document.defaultView?.navigator.clipboard;
  if (!clipboard) {
    showCopyButtonFeedback(button, messages.connectionCopyFailed, restoreLabel);
    return;
  }
  void clipboard.writeText(report).then(
    () => showCopyButtonFeedback(button, messages.connectionCopied, restoreLabel),
    () => showCopyButtonFeedback(button, messages.connectionCopyFailed, restoreLabel),
  );
}

export function connectionHostName(hostId: string, messages: RendererSettingsMessages): string {
  if (hostId === "local") return messages.connectionLocalHost;
  const separator = hostId.lastIndexOf(":");
  const encodedName = separator >= 0 ? hostId.slice(separator + 1) : hostId;
  try {
    return decodeURIComponent(encodedName);
  } catch {
    return encodedName;
  }
}

function createHostScrollButton(
  document: Document,
  direction: "left" | "right",
  messages: RendererSettingsMessages,
): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "settings-connection-host-scroll";
  button.dataset.connectionHostScroll = direction;
  const label =
    direction === "left" ? messages.connectionHostsScrollLeft : messages.connectionHostsScrollRight;
  button.setAttribute("aria-label", label);
  button.title = label;
  button.append(
    createRendererSettingsIcon(direction === "left" ? "chevron-left" : "chevron-right", 16),
  );
  return button;
}

function configureHostScroller(
  document: Document,
  strip: HTMLElement,
  tabs: HTMLElement,
  left: HTMLButtonElement,
  right: HTMLButtonElement,
): { update(): void; dispose(): void } {
  const maxScrollLeft = (): number =>
    Math.max(0, (tabs.scrollWidth || 0) - (tabs.clientWidth || 0));
  const updateButtons = (): void => {
    const maximum = maxScrollLeft();
    strip.dataset.connectionHostOverflow = String(maximum > 1);
    left.disabled = tabs.scrollLeft <= 1;
    right.disabled = maximum <= 1 || tabs.scrollLeft >= maximum - 1;
  };
  const scroll = (direction: -1 | 1): void => {
    const distance = Math.max(180, Math.round((tabs.clientWidth || 250) * 0.72));
    if (typeof tabs.scrollBy === "function") {
      tabs.scrollBy({ left: direction * distance, behavior: "smooth" });
    } else {
      tabs.scrollLeft += direction * distance;
      updateButtons();
    }
  };
  const onLeft = (): void => scroll(-1);
  const onRight = (): void => scroll(1);
  const onWheel = (event: WheelEvent): void => {
    const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
    const maximum = maxScrollLeft();
    const canScroll = delta < 0 ? tabs.scrollLeft > 1 : tabs.scrollLeft < maximum - 1;
    if (!delta || maximum <= 1 || !canScroll) return;
    event.preventDefault();
    tabs.scrollLeft += delta;
  };
  left.addEventListener("click", onLeft);
  right.addEventListener("click", onRight);
  tabs.addEventListener("scroll", updateButtons, { passive: true });
  tabs.addEventListener("wheel", onWheel, { passive: false });
  const ownerWindow = document.defaultView;
  ownerWindow?.addEventListener("resize", updateButtons);
  const refreshLayout = (): void => {
    ownerWindow?.setTimeout(updateButtons, 0);
    updateButtons();
  };
  refreshLayout();
  return {
    update: refreshLayout,
    dispose() {
      left.removeEventListener("click", onLeft);
      right.removeEventListener("click", onRight);
      tabs.removeEventListener("scroll", updateButtons);
      tabs.removeEventListener("wheel", onWheel);
      ownerWindow?.removeEventListener("resize", updateButtons);
    },
  };
}

function createInspectorHeader(
  document: Document,
  item: ConnectionListItem,
  messages: RendererSettingsMessages,
): HTMLElement {
  const header = document.createElement("header");
  header.className = "settings-connection-inspector__header";
  const identity = document.createElement("div");
  identity.className = "settings-connection-inspector__identity";
  const title = document.createElement("strong");
  title.textContent = item.name;
  identity.append(createConnectionIdentityIcon(document, item, 20), title);
  const websiteUrl =
    item.agentSnapshot?.plugin?.links?.website ?? item.agentSnapshot?.plugin?.links?.documentation;
  if (websiteUrl) {
    const website = document.createElement("a");
    website.className = "settings-connection-website";
    website.href = websiteUrl;
    website.target = "_blank";
    website.rel = "noopener noreferrer";
    website.title = messages.connectionOfficialWebsite;
    website.setAttribute("aria-label", `${messages.connectionOfficialWebsite}: ${item.name}`);
    website.append(createRendererSettingsIcon("external-link", 13));
    website.addEventListener("click", (event) => event.stopPropagation());
    identity.append(website);
  }
  const status = document.createElement("span");
  status.className = "settings-connection-row__status";
  status.dataset.connectionTone = connectionStatusTone(item.availability, item.error !== null);
  status.textContent =
    item.error?.code === "authenticationRequired"
      ? messages.connectionLoginRequired
      : item.error?.code === "configurationRequired"
        ? messages.connectionConfigurationRequired
        : item.agentSnapshot && item.availability === "ready" && !item.error
          ? messages.connectionStatusConnected
          : connectionStatusLabel(item.availability, messages, item.error !== null);
  header.append(identity, status);
  return header;
}

function inspectorRenderSignature(
  hostId: string,
  item: ConnectionListItem,
  messages: RendererSettingsMessages,
  diagnostics: RendererConnectionDiagnostics | null,
): string {
  const plugin = item.agentSnapshot?.plugin as
    | (HarnessPluginDescriptor & { icon?: unknown; iconStyle?: unknown; installation?: unknown })
    | undefined;
  const notice = plugin?.notice ? (plugin.notice[messages.locale] ?? plugin.notice.en) : "";
  const websiteUrl = plugin?.links?.website ?? plugin?.links?.documentation ?? "";
  const hasLaunchControls =
    hostId === "local" &&
    Boolean(item.agentSnapshot?.agent) &&
    Boolean(plugin?.launchCommand) &&
    Boolean(diagnostics?.getLaunchSettings && diagnostics?.setLaunchSettings);
  return JSON.stringify([
    hostId,
    item.key,
    item.name,
    item.availability,
    item.agentSnapshot?.availability ?? null,
    String(plugin?.icon ?? ""),
    String(plugin?.iconStyle ?? ""),
    websiteUrl,
    notice,
    item.installError ?? "",
    Boolean(item.install),
    plugin?.installation ?? null,
    Boolean(item.openWebUi),
    hasLaunchControls,
    item.error ? diagnosticText(hostId, item) : "",
  ]);
}

function renderConnectionInspector(
  document: Document,
  inspector: HTMLElement,
  item: ConnectionListItem,
  hostId: string,
  messages: RendererSettingsMessages,
  diagnostics: RendererConnectionDiagnostics | null,
  existingLaunchControls: HTMLElement | null,
  refresh: () => void,
): HTMLElement | null {
  inspector.replaceChildren(createInspectorHeader(document, item, messages));
  const body = document.createElement("div");
  body.className = "settings-connection-inspector__body";
  if (item.installError) {
    const error = document.createElement("div");
    error.className = "settings-connection-error-summary";
    error.setAttribute("role", "alert");
    error.textContent = item.installError;
    body.append(error);
  }
  const notice = item.agentSnapshot?.plugin?.notice;
  if (notice) {
    const compatibility = document.createElement("p");
    compatibility.className = "settings-connection-compatibility";
    compatibility.textContent = notice[messages.locale] ?? notice.en;
    body.append(compatibility);
  }

  if (item.agentSnapshot?.availability === "notInstalled") {
    const zh = messages.locale === "zh-CN";
    const busy = item.availability === "installing" || item.availability === "checking";
    const note = (text: string): void => {
      const paragraph = document.createElement("p");
      paragraph.textContent = text;
      body.append(paragraph);
    };
    if (busy) note(messages.connectionInstallRunning);
    body.append(
      createHarnessInstallationPanel(
        document,
        item.agentSnapshot.plugin,
        hostId,
        messages,
        (button, command, label) =>
          copyDiagnosticsToClipboard(document, button, command, messages, label),
        item.install
          ? {
              run: item.install,
              status: busy ? (item.availability as "installing" | "checking") : "idle",
            }
          : undefined,
      ),
    );
    const check = document.createElement("button");
    check.type = "button";
    check.className = "settings-command-button";
    check.dataset.connectionAction = "check-install";
    check.textContent = zh ? "重新检测" : "Check again";
    check.disabled = busy;
    check.addEventListener("click", () => {
      check.disabled = true;
      check.textContent = messages.connectionRefreshing;
      refresh();
    });
    body.append(check);
  } else if (item.error) {
    const summary = document.createElement("div");
    summary.className = "settings-connection-error-summary";
    const title = document.createElement("strong");
    const needsLogin = item.error.code === "authenticationRequired";
    const needsConfiguration = item.error.code === "configurationRequired";
    title.textContent = needsLogin
      ? messages.connectionLoginRequired
      : needsConfiguration
        ? messages.connectionConfigurationRequired
        : messages.connectionErrorTitle;
    const description = document.createElement("p");
    description.textContent = needsLogin
      ? messages.connectionLoginDescription
      : needsConfiguration
        ? messages.connectionConfigurationDescription
        : item.error.message;
    summary.append(title, description);

    const logHeader = document.createElement("div");
    logHeader.className = "settings-connection-error-log-header";
    const logTitle = document.createElement("strong");
    logTitle.textContent = messages.connectionErrorLog;
    const copy = document.createElement("button");
    copy.type = "button";
    copy.className = "settings-command-button settings-command-button--secondary";
    setCopyButtonLabel(copy, messages.connectionCopyDetails);
    const report = diagnosticText(hostId, item);
    copy.addEventListener("click", () => {
      copyDiagnosticsToClipboard(document, copy, report, messages, messages.connectionCopyDetails);
    });
    logHeader.append(logTitle, copy);
    const log = document.createElement("pre");
    log.className = "settings-connection-stderr";
    log.textContent = report;

    const actions = document.createElement("div");
    actions.className = "settings-connection-error-actions";
    const issue = document.createElement("a");
    issue.className = "settings-command-button settings-command-button--secondary";
    issue.href = CODEXHOST_GITHUB_ISSUES_NEW_URL;
    issue.target = "_blank";
    issue.rel = "noopener noreferrer";
    issue.append(messages.connectionOpenIssue, createRendererSettingsIcon("external-link", 14));
    actions.append(issue);
    const issueNote = document.createElement("p");
    issueNote.className = "settings-connection-issue-note";
    issueNote.textContent = messages.connectionIssueDescription;
    body.append(summary, logHeader, log, actions, issueNote);
  } else {
    const status = document.createElement("div");
    status.className = "settings-connection-state-summary";
    const title = document.createElement("strong");
    title.textContent = connectionStatusLabel(item.availability, messages);
    const description = document.createElement("p");
    description.textContent =
      item.availability === "updating"
        ? messages.harnessVersionUpdating
        : item.availability === "ready"
          ? messages.connectionReadyDescription
          : messages.connectionUnavailableDescription;
    status.append(title, description);
    if (!item.agentSnapshot || item.availability !== "ready") body.append(status);
    if (item.openWebUi) {
      const open = document.createElement("button");
      open.type = "button";
      open.className = "settings-command-button settings-command-button--secondary";
      open.dataset.connectionAction = "open-web-ui";
      open.append(
        messages.connectionOpenHarnessWeb,
        createRendererSettingsIcon("external-link", 14),
      );
      open.addEventListener("click", () => {
        if (open.disabled) return;
        open.disabled = true;
        void item
          .openWebUi?.()
          .catch(() => undefined)
          .finally(() => {
            open.disabled = false;
          });
      });
      body.append(open);
    }
  }

  let launchControls: HTMLElement | null = null;
  const agent = item.agentSnapshot?.agent;
  const getLaunchSettings = diagnostics?.getLaunchSettings?.bind(diagnostics);
  const setLaunchSettings = diagnostics?.setLaunchSettings?.bind(diagnostics);
  if (
    hostId === "local" &&
    agent &&
    item.agentSnapshot?.plugin?.launchCommand &&
    getLaunchSettings &&
    setLaunchSettings
  ) {
    launchControls =
      existingLaunchControls ??
      createHarnessLaunchControls(document, messages, agent, {
        get: () => getLaunchSettings(hostId, agent),
        set: (path) => setLaunchSettings(hostId, agent, path),
      });
    body.append(launchControls);
  }
  inspector.append(body);
  return launchControls;
}

function connectionItems(
  snapshot: RendererConnectionSnapshot,
  host: RendererConnectionHostSnapshot,
  messages: RendererSettingsMessages,
  diagnostics: RendererConnectionDiagnostics | null,
): ConnectionListItem[] {
  return [
    {
      key: "renderer-adapter",
      name: messages.connectionAdapter,
      availability: snapshot.adapter.state,
      error: null,
    },
    ...(host.directoryError
      ? [
          {
            key: "plugin-directory",
            name: "Harness plugins",
            availability: "error" as const,
            error: {
              code: "unavailable" as const,
              message: host.directoryError,
              retryable: !host.directoryUnsupported,
            },
          },
        ]
      : []),
    ...host.agents.map((agent): ConnectionListItem => ({
      key: agent.agent,
      name: rendererAgentLabel(agent.agent, agent.plugin),
      availability: agent.availability,
      error: agent.availability === "notInstalled" ? null : agent.error,
      agentSnapshot: agent,
      ...(host.hostId === "local" && agent.webUiAvailable && diagnostics?.openWebUi
        ? {
            openWebUi: () => diagnostics.openWebUi?.(host.hostId, agent.agent) ?? Promise.resolve(),
          }
        : {}),
    })),
  ];
}

// Lets another surface (currently: the Agent picker's error indicator, see
// renderer-agent-picker.ts) ask the Connections page to focus a specific
// Agent's row the next time it mounts, instead of falling back to "the
// first Agent that needs attention". Consumed once, then cleared — if the
// requested Agent isn't present under whichever Host tab is selected by
// default, this silently falls through to the existing fallback below.
let pendingFocusAgent: string | null = null;

export function requestConnectionsPageFocus(agentKey: string): void {
  pendingFocusAgent = agentKey;
}

function createGroupDivider(document: Document): HTMLElement {
  const divider = document.createElement("div");
  divider.className = "settings-connection-group-divider";
  divider.setAttribute("role", "presentation");
  return divider;
}

function createGroupMoreHint(document: Document, messages: RendererSettingsMessages): HTMLElement {
  const hint = document.createElement("div");
  hint.className = "settings-connection-group-hint";
  hint.setAttribute("role", "presentation");
  const title = document.createElement("strong");
  title.textContent = messages.connectionGroupMoreHintTitle;
  const body = document.createElement("span");
  body.textContent = messages.connectionGroupMoreHintBody;
  hint.append(title, body);
  return hint;
}

function createGroupResetButton(
  document: Document,
  messages: RendererSettingsMessages,
  onReset: () => void,
): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "settings-connection-group-reset";
  button.append(createRendererSettingsIcon("undo", 14), messages.connectionGroupReset);
  button.addEventListener("click", onReset);
  return button;
}
