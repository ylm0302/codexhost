import {
  harnessIdSchema,
  hostThreadIdSchema,
  type CodexAccountListResult,
  type CredentialImportsRequest,
  type HarnessAccountInspectResult,
  type HarnessAccountListResult,
  type HarnessAccountSourceListResult,
  type HarnessId,
  type HarnessSessionListParams,
  type UpdateCheckResult,
  type UpdateStatus,
} from "@codexhost/shared-contracts";
import { assert, describe, expect, it, vi } from "vitest";

vi.mock("../../src/settings/icons.js", () => ({
  createRendererSettingsIcon: () => ({ classList: { add() {} } }),
  isRendererSettingsIconName: () => true,
}));

import { RendererSettingsPageScope } from "../../src/settings/core.js";
import type { CodexSshConnection } from "../../src/codex-ssh-adapter.js";
import {
  defaultImportName,
  mountCredentialImports,
} from "../../src/settings/credential-imports.js";
import { credentialImportChinese } from "../../src/settings/credential-import-messages.js";
import { createHarnessAccounts } from "../../src/settings/harness-accounts.js";
import { createHarnessVersionPanel } from "../../src/settings/harness-version-panel.js";
import { rendererSettingsMessages } from "../../src/settings/localization.js";
import { createRendererModelClient } from "../../src/renderer-model-client.js";
import { RendererSessionImportUnavailableError } from "../../src/renderer-session-import-client.js";
const HARNESS_SESSION_LIST_METHOD = "codexhost/harness/session-import/list";
const HARNESS_SESSION_IMPORT_METHOD = "codexhost/harness/session-import/import";
import {
  CODEXHOST_RELEASES_LATEST_URL,
  createDefaultRendererSettingsPages,
} from "../../src/settings/pages.js";
import type {
  RendererConnectionDiagnostics,
  RendererConnectionSnapshot,
} from "../../src/settings/pages.js";

import { pluginDescriptor } from "../../../../tests/fixtures/harness-plugin-descriptors.js";
import { createAgentGroupPreferenceStore } from "../../src/agent-group-preference.js";
import { createHarnessInstallationPanel } from "../../src/settings/harness-installation-panel.js";

class FakeElement {
  readonly children: unknown[] = [];
  readonly dataset: Record<string, string> = {};
  readonly attributes = new Map<string, string>();
  readonly style: Record<string, string> = {};
  readonly #listeners = new Map<string, (event?: unknown) => void>();
  className = "";
  hidden = false;
  href = "";
  rel = "";
  target = "";
  textContent = "";
  title = "";
  type = "";
  value = "";
  tabIndex = 0;
  disabled = false;
  focused = false;
  open = false;
  parent: FakeElement | undefined;
  get isConnected(): boolean {
    return Boolean(this.parent);
  }
  showModal(): void {
    this.open = true;
  }
  close(): void {
    this.open = false;
    this.dispatch("close");
  }
  remove(): void {
    if (this.parent) {
      const index = this.parent.children.indexOf(this);
      if (index >= 0) this.parent.children.splice(index, 1);
    }
    this.parent = undefined;
  }
  querySelector(selector: string): FakeElement | null {
    return (
      descendants(this).find(
        (element) => selector === "[role=alert]" && element.getAttribute("role") === "alert",
      ) ?? null
    );
  }
  scrollLeft = 0;
  scrollWidth = 0;
  clientWidth = 0;

  constructor(
    readonly tagName: string,
    readonly ownerDocument: FakeDocument,
  ) {}

  addEventListener(name: string, listener: (event?: unknown) => void): void {
    this.#listeners.set(name, listener);
  }

  removeEventListener(name: string): void {
    this.#listeners.delete(name);
  }

  append(...children: unknown[]): void {
    for (const child of children) {
      if (child instanceof FakeElement) {
        child.remove();
        child.parent = this;
      }
    }
    this.children.push(...children);
  }

  insertBefore(node: unknown, reference: unknown): unknown {
    if (node instanceof FakeElement) {
      node.remove();
      node.parent = this;
    }
    if (reference === null || reference === undefined) {
      this.children.push(node);
      return node;
    }
    const index = this.children.indexOf(reference);
    if (index >= 0) this.children.splice(index, 0, node);
    else this.children.push(node);
    return node;
  }

  get childElementCount(): number {
    return this.children.filter((child) => child instanceof FakeElement).length;
  }

  dispatch(name: string, event?: unknown): void {
    this.#listeners.get(name)?.(event);
  }

  click(): void {
    if (!this.disabled) this.dispatch("click", new Event("click"));
  }

  focus(): void {
    this.focused = true;
  }

  getRootNode(): FakeDocument {
    return this.ownerDocument;
  }

  scrollBy(options: ScrollToOptions): void {
    this.scrollLeft += Number(options.left ?? 0);
    this.dispatch("scroll");
  }

  scrollIntoView = vi.fn();

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  replaceChildren(...children: unknown[]): void {
    for (const existing of this.children) {
      if (existing instanceof FakeElement) existing.parent = undefined;
    }
    this.children.length = 0;
    this.append(...children);
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }
}

class FakeDocument {
  readonly clipboardWriteText = vi.fn(async () => undefined);
  readonly defaultView: Window;

  constructor(platform = "MacIntel") {
    this.defaultView = {
      navigator: {
        clipboard: { writeText: this.clipboardWriteText },
        platform,
        userAgent: platform === "Win32" ? "Windows" : "Macintosh",
      },
      setTimeout: vi.fn(() => 0),
      clearTimeout: vi.fn(),
      setInterval: vi.fn(() => 0),
      clearInterval: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as Window;
  }

  createElement(tagName: string): FakeElement {
    return new FakeElement(tagName, this);
  }

  createElementNS(_namespace: string, tagName: string): FakeElement {
    return new FakeElement(tagName, this);
  }
}

function descendants(root: FakeElement): FakeElement[] {
  return [
    root,
    ...root.children.flatMap((child) => (child instanceof FakeElement ? descendants(child) : [])),
  ];
}

function visibleNotesText(root: FakeElement): string {
  const parts: string[] = [];
  const walk = (node: unknown): void => {
    if (typeof node === "string") {
      if (node) parts.push(node);
      return;
    }
    if (!(node instanceof FakeElement)) return;
    if (node.children.length === 0) {
      if (node.textContent) parts.push(node.textContent);
      return;
    }
    for (const child of node.children) walk(child);
  };
  walk(root);
  return parts.join(" ");
}

function elementWithClass(root: FakeElement, className: string): FakeElement {
  const element = descendants(root).find((candidate) =>
    candidate.className.split(" ").includes(className),
  );
  if (!element) throw new Error(`Missing .${className}`);
  return element;
}

function updateCheck(status: UpdateStatus | null = null): UpdateCheckResult {
  return {
    currentVersion: "1.2.2",
    installation: "npm",
    latestVersion: "1.2.3",
    updateAvailable: true,
    installationAvailable: true,
    releaseNotes: "Safer updates",
    releaseNotesUrl: "https://github.com/BytePioneer-AI/codex-host/releases/tag/v1.2.3",
    status,
    error: null,
  };
}

function updateStatus(
  phase: UpdateStatus["phase"],
  installation: UpdateStatus["installation"] = "npm",
): UpdateStatus {
  return {
    version: "1.2.3",
    installation,
    phase,
    updatedAt: 1_700_000_000,
    error: null,
  };
}

function deferred<T>(): {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
} {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((nextResolve) => {
    resolve = nextResolve;
  });
  return { promise, resolve };
}

function visibleText(root: FakeElement): string {
  return descendants(root)
    .map(({ textContent }) => textContent)
    .filter(Boolean)
    .join(" ");
}

describe("Credential import controls", () => {
  const source = {
    id: "source-a",
    harnessId: "codex",
    label: "a@example.com",
    provider: "openai-codex" as const,
  };
  const wait = () => new Promise((resolve) => setTimeout(resolve, 0));
  const buttonNamed = (root: FakeElement, text: string): FakeElement => {
    const button = descendants(root).find(
      (element) => element.tagName === "button" && element.textContent === text,
    );
    if (!button) throw new Error(`Expected button ${text}`);
    return button;
  };
  const mount = (
    imports: () => unknown[],
    sources: unknown[] = [source],
    others: unknown[] = [],
  ) => {
    const doc = new FakeDocument();
    const root = new FakeElement("div", doc);
    const scope = new AbortController();
    const credentialImports = vi.fn(async (request: CredentialImportsRequest) => {
      if (request.action === "import") {
        imports().push({
          name: request.name,
          source,
          importedAt: "2026-01-01T00:00:00Z",
        });
      }
      if (request.action === "remove") {
        imports().splice(
          imports().findIndex((record) => (record as { name: string }).name === request.name),
          1,
        );
      }
      return {
        sources,
        targets: [
          { harnessId: "pi", providers: ["openai-codex" as const], imports: imports(), others },
        ],
      };
    });
    const controls = mountCredentialImports(
      root as unknown as HTMLElement,
      scope.signal,
      () => ({ credentialImports }) as never,
      credentialImportChinese,
      () => {},
    );
    return { root, scope, credentialImports, controls };
  };

  it("renders no target for an incompatible or unknown login", async () => {
    const { controls, scope } = mount(() => []);
    expect(controls.button("codex", source.label)).toBeNull();
    await controls.refresh();
    expect(controls.button("claude-code", "person@example.com")).toBeNull();
    expect(controls.button("codex", source.label)).not.toBeNull();
    scope.abort();
  });

  it("requires confirmation, then lists the copy in the Pi section and removes it", async () => {
    const imports: unknown[] = [];
    const { root, scope, credentialImports, controls } = mount(() => imports);
    const section = controls.section as unknown as FakeElement;
    expect(section.hidden).toBe(true);
    await controls.refresh();
    expect(section.hidden).toBe(false);
    expect(visibleText(section)).toContain(credentialImportChinese.sectionEmpty);
    const first = controls.button("codex", source.label) as unknown as FakeElement;
    expect(first.title).toBe(credentialImportChinese.add);
    expect(first.dataset.state).toBeUndefined();
    first.dispatch("click");
    expect(credentialImports).toHaveBeenCalledTimes(1);
    expect(visibleText(root)).toContain("保留全部已有 Provider 配置");
    buttonNamed(root, credentialImportChinese.confirm).dispatch("click");
    await wait();
    expect(credentialImports).toHaveBeenLastCalledWith(
      { action: "import", sourceId: source.id, name: "codex", confirmed: true },
      "pi",
    );
    expect(visibleText(root)).toContain(credentialImportChinese.doneTitle);
    expect(visibleText(root)).toContain("无需重启");
    buttonNamed(root, credentialImportChinese.close).dispatch("click");

    const imported = controls.button("codex", source.label) as unknown as FakeElement;
    expect(imported.dataset.state).toBe("imported");
    expect(imported.title).toContain("已复制");
    expect(visibleText(section)).toContain(source.label);
    expect(visibleText(section)).toContain("codex/…");
    expect(visibleText(section)).toContain(credentialImportChinese.copied);
    // The icon of an existing copy moves focus to its row instead of opening another dialog.
    imported.dispatch("click");
    expect(descendants(root).filter((element) => element.tagName === "dialog")).toHaveLength(0);

    buttonNamed(section, credentialImportChinese.rowRemove).dispatch("click");
    expect(credentialImports).toHaveBeenCalledTimes(2);
    expect(visibleText(root)).toContain("不影响来源登录");
    const dialog = descendants(root).find((element) => element.tagName === "dialog");
    if (!dialog) throw new Error("Expected remove dialog");
    buttonNamed(dialog, credentialImportChinese.remove).dispatch("click");
    await wait();
    expect(credentialImports).toHaveBeenLastCalledWith(
      { action: "remove", name: "codex", confirmed: true },
      "pi",
    );
    expect(visibleText(section)).toContain(credentialImportChinese.sectionEmpty);
    expect((controls.button("codex", source.label) as unknown as FakeElement).dataset.state).toBe(
      undefined,
    );
    scope.abort();
  });

  it("hides the whole Pi surface when Pi is not an import target", async () => {
    const doc = new FakeDocument();
    const root = new FakeElement("div", doc);
    const scope = new AbortController();
    // A missing or unconfigured Pi reports no target at all.
    const credentialImports = vi.fn(async () => ({ sources: [source], targets: [] }));
    const controls = mountCredentialImports(
      root as unknown as HTMLElement,
      scope.signal,
      () => ({ credentialImports }) as never,
      credentialImportChinese,
      () => {},
    );
    await controls.refresh();
    expect((controls.section as unknown as FakeElement).hidden).toBe(true);
    expect(controls.button("codex", source.label)).toBeNull();
    scope.abort();
  });

  it("lists every login in Pi in one list, with actions only on codexhost's own copies", async () => {
    const ours = {
      name: "codex",
      source,
      importedAt: "2026-01-01T00:00:00Z",
    };
    const { controls, scope } = mount(
      () => [ours],
      [source],
      [
        { provider: "anthropic", type: "oauth" },
        { provider: "codex1", type: "oauth", label: "me@example.com", vendor: "openai-codex" },
        { provider: "openai-codex", type: "api_key" },
      ],
    );
    const section = controls.section as unknown as FakeElement;
    await controls.refresh();
    const text = visibleText(section);
    // 1 codexhost copy + 3 logins Pi already had.
    expect(text).toContain("4");
    expect(text).toContain(source.label);
    expect(text).toContain("me@example.com");
    expect(text).toContain("codex1");
    expect(text).toContain("anthropic");
    expect(text).toContain("openai-codex");
    expect(text).toContain("API Key");
    // Pi's own logins start collapsed behind a disclosure and carry no actions.
    const group = elementWithClass(section, "settings-pi-accounts__others");
    expect(group.hidden).toBe(true);
    const toggle = elementWithClass(section, "settings-pi-accounts__toggle");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(visibleText(toggle)).toContain(credentialImportChinese.othersTitle);
    expect(visibleText(toggle)).toContain("3");
    toggle.dispatch("click");
    expect(group.hidden).toBe(false);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const others = descendants(group).filter((element) =>
      element.className.split(" ").includes("settings-pi-accounts__row--other"),
    );
    expect(others).toHaveLength(3);
    // A recognized vendor gets the account table's own mark; the rest keep the neutral Pi mark.
    expect(others[1]?.getAttribute("aria-label")).toBe("me@example.com · Codex");
    expect(others[1]?.children.find((child) => child instanceof FakeElement)?.dataset.agent).toBe(
      "codex",
    );
    expect(
      others[0]?.children.find((child) => child instanceof FakeElement)?.dataset.agent,
    ).toBeUndefined();
    expect(others[0]?.getAttribute("aria-label")).toBe("anthropic");
    for (const row of others) {
      expect(descendants(row).some((element) => element.tagName === "button")).toBe(false);
    }
    expect(buttonNamed(section, credentialImportChinese.rowRemove).disabled).toBe(false);
    scope.abort();
  });

  it("shows the empty guidance only when Pi has no logins at all", async () => {
    const { controls, scope } = mount(() => []);
    await controls.refresh();
    expect(visibleText(controls.section as unknown as FakeElement)).toContain(
      credentialImportChinese.sectionEmpty,
    );
    scope.abort();
  });

  it("keeps a copy of a non-current login listed without warnings or a re-copy button", async () => {
    const other = {
      name: "codex",
      source: { ...source, id: "gone", label: "old@example.com" },
      importedAt: "2026-01-01T00:00:00Z",
    };
    const { controls, scope } = mount(() => [other]);
    const section = controls.section as unknown as FakeElement;
    await controls.refresh();
    expect(visibleText(section)).toContain("old@example.com");
    expect(visibleText(section)).not.toContain("退出");
    expect(
      descendants(section).some(
        (element) =>
          element.tagName === "button" &&
          element.textContent === credentialImportChinese.rowReimport,
      ),
    ).toBe(false);
    expect(buttonNamed(section, credentialImportChinese.rowRemove).disabled).toBe(false);
    scope.abort();
  });

  it("adds a second account beside the first under an account-specific default name", async () => {
    const first = {
      name: "codex",
      source: { ...source, id: "gone", label: "old@example.com" },
      importedAt: "2026-01-01T00:00:00Z",
    };
    const imports: unknown[] = [first];
    const { root, scope, credentialImports, controls } = mount(() => imports);
    await controls.refresh();
    (controls.button("codex", source.label) as unknown as FakeElement).dispatch("click");
    const input = descendants(root).find((element) => element.tagName === "input");
    expect(input?.value).toBe("codex-a");
    buttonNamed(root, credentialImportChinese.confirm).dispatch("click");
    await wait();
    expect(credentialImports).toHaveBeenLastCalledWith(
      { action: "import", sourceId: source.id, name: "codex-a", confirmed: true },
      "pi",
    );
    const section = controls.section as unknown as FakeElement;
    expect(visibleText(section)).toContain("old@example.com");
    expect(visibleText(section)).toContain("a@example.com");
    scope.abort();
  });
});

describe("Default import entry names", () => {
  const record = (name: string) => ({
    name,
    source: { id: name, harnessId: "codex", label: "x", provider: "openai-codex" as const },
    importedAt: "2026-01-01T00:00:00Z",
  });
  const codex = (label: string) => ({
    id: "s",
    harnessId: "codex",
    label,
    provider: "openai-codex" as const,
  });
  it("uses the plain name first, then the account, then a number", () => {
    expect(defaultImportName(codex("a@x.com"), [])).toBe("codex");
    expect(defaultImportName(codex("Ann.Lee+work@x.com"), [record("codex")])).toBe(
      "codex-ann-lee-work",
    );
    expect(defaultImportName(codex("a@x.com"), [record("codex"), record("codex-a")])).toBe(
      "codex2",
    );
    expect(defaultImportName(codex("Codex"), [record("codex")])).toBe("codex2");
    expect(defaultImportName(codex("___@x.com"), [record("codex")])).toBe("codex2");
    expect(
      defaultImportName({ ...codex("9s74@relay.com"), provider: "xai" }, [record("grok")]),
    ).toBe("grok-9s74");
    expect(
      defaultImportName(codex(`${"a".repeat(80)}@x.com`), [record("codex")]).length,
    ).toBeLessThanOrEqual(48);
  });
});

describe("Read-only Harness accounts", () => {
  const result: HarnessAccountListResult = {
    accounts: [
      {
        harnessId: harnessIdSchema.parse("grok"),
        harnessName: "Grok Build",
        email: "person@example.com",
        credits: { usedPercent: 25, periodType: "weekly" },
      },
    ],
  };
  it("loads native snapshots and discards stale accounts after empty or failed refreshes", async () => {
    const scope = new RendererSettingsPageScope();
    const listHarnessAccounts = vi.fn(async () => result);
    const mounted = createHarnessAccounts(scope.signal, () => ({ listHarnessAccounts }), vi.fn());
    expect(mounted.accounts).toEqual([]);
    await mounted.refresh();
    expect(mounted.accounts).toEqual(result.accounts);
    listHarnessAccounts.mockResolvedValueOnce({ accounts: [] });
    await mounted.refresh();
    expect(mounted.accounts).toEqual([]);
    await mounted.refresh();
    expect(mounted.accounts).toEqual(result.accounts);
    listHarnessAccounts.mockRejectedValueOnce(new Error("unavailable"));
    await mounted.refresh();
    expect(mounted.accounts).toEqual([]);
    expect(mounted.refreshing).toBe(false);
    scope.dispose();
  });

  it("coalesces refreshes and discards late results after page disposal", async () => {
    const scope = new RendererSettingsPageScope();
    const pending = deferred<HarnessAccountListResult>();
    const listHarnessAccounts = vi.fn(() => pending.promise);
    const changed = vi.fn();
    const mounted = createHarnessAccounts(scope.signal, () => ({ listHarnessAccounts }), changed);
    const refresh = mounted.refresh();
    await mounted.refresh();
    expect(listHarnessAccounts).toHaveBeenCalledOnce();
    scope.dispose();
    pending.resolve(result);
    await refresh;
    expect(mounted.accounts).toEqual([]);
    expect(changed).toHaveBeenCalledOnce();
  });

  it("keeps Antigravity after the other Harness account rows", async () => {
    const scope = new RendererSettingsPageScope();
    const mounted = createHarnessAccounts(
      scope.signal,
      () => ({
        listHarnessAccounts: async () => ({
          accounts: [
            {
              harnessId: harnessIdSchema.parse("antigravity"),
              harnessName: "Antigravity CLI",
              credits: { usedPercent: 10, periodType: "weekly" },
            },
            {
              harnessId: harnessIdSchema.parse("grok"),
              harnessName: "Grok",
              credits: { usedPercent: 20, periodType: "weekly" },
            },
            {
              harnessId: harnessIdSchema.parse("claude-code"),
              harnessName: "Claude Code",
              credits: { usedPercent: 30, periodType: "weekly" },
            },
          ],
        }),
      }),
      vi.fn(),
    );
    await mounted.refresh();
    expect(mounted.accounts.map(({ harnessId }) => harnessId)).toEqual([
      "claude-code",
      "grok",
      "antigravity",
    ]);
    scope.dispose();
  });

  it("falls back to the aggregate account request when progressive discovery is unavailable", async () => {
    const scope = new RendererSettingsPageScope();
    const listHarnessAccounts = vi.fn(async () => result);
    const mounted = createHarnessAccounts(
      scope.signal,
      () => ({
        listHarnessAccountSources: vi.fn(async () => {
          throw new Error("unsupported");
        }),
        inspectHarnessAccount: vi.fn(),
        listHarnessAccounts,
      }),
      vi.fn(),
    );
    await mounted.refresh();
    expect(listHarnessAccounts).toHaveBeenCalledOnce();
    expect(mounted.accounts).toEqual(result.accounts);
    scope.dispose();
  });

  it("forces progressive Harness inspection only for an explicit quota refresh", async () => {
    const scope = new RendererSettingsPageScope();
    const inspectHarnessAccount = vi.fn(async ({ harnessId }: { harnessId: HarnessId }) => ({
      harnessId,
      harnessName: "Sample Agent",
      account: {
        email: "person@example.com",
        credits: { usedPercent: 25, periodType: "weekly" as const },
      },
    }));
    const mounted = createHarnessAccounts(
      scope.signal,
      () => ({
        listHarnessAccountSources: async () => ({
          sources: [
            { harnessId: harnessIdSchema.parse("sample-agent"), harnessName: "Sample Agent" },
          ],
        }),
        inspectHarnessAccount,
      }),
      vi.fn(),
    );

    await mounted.refresh();
    expect(inspectHarnessAccount).toHaveBeenLastCalledWith({ harnessId: "sample-agent" });
    await mounted.refresh(true);
    expect(inspectHarnessAccount).toHaveBeenLastCalledWith({
      harnessId: "sample-agent",
      refresh: true,
    });
    scope.dispose();
  });

  it("renders each Harness account as soon as its independent inspection completes", async () => {
    const scope = new RendererSettingsPageScope();
    const sources = deferred<HarnessAccountSourceListResult>();
    const grok = deferred<HarnessAccountInspectResult>();
    const claude = deferred<HarnessAccountInspectResult>();
    const inspectHarnessAccount = vi.fn(({ harnessId }: { harnessId: string }) =>
      harnessId === "grok" ? grok.promise : claude.promise,
    );
    const changed = vi.fn();
    const mounted = createHarnessAccounts(
      scope.signal,
      () => ({
        listHarnessAccountSources: () => sources.promise,
        inspectHarnessAccount,
      }),
      changed,
    );

    const refresh = mounted.refresh();
    sources.resolve({
      sources: [
        { harnessId: harnessIdSchema.parse("grok"), harnessName: "Grok" },
        { harnessId: harnessIdSchema.parse("claude-code"), harnessName: "Claude Code" },
      ],
    });
    await vi.waitFor(() => expect(inspectHarnessAccount).toHaveBeenCalledTimes(2));

    grok.resolve({
      harnessId: harnessIdSchema.parse("grok"),
      harnessName: "Grok",
      account: { credits: { usedPercent: 25, periodType: "weekly" } },
    });
    await vi.waitFor(() =>
      expect(mounted.accounts).toEqual([
        {
          harnessId: "grok",
          harnessName: "Grok",
          credits: { usedPercent: 25, periodType: "weekly" },
        },
      ]),
    );
    expect(mounted.refreshing).toBe(true);

    claude.resolve({
      harnessId: harnessIdSchema.parse("claude-code"),
      harnessName: "Claude Code",
      account: { credits: { usedPercent: 50, periodType: "five_hour" } },
    });
    await refresh;
    expect(mounted.accounts.map(({ harnessId }) => harnessId)).toEqual(["claude-code", "grok"]);
    expect(mounted.refreshing).toBe(false);
    scope.dispose();
  });

  it("shows every Billing Source from one Harness inspection", async () => {
    const scope = new RendererSettingsPageScope();
    const mounted = createHarnessAccounts(
      scope.signal,
      () => ({
        listHarnessAccountSources: async () => ({
          sources: [{ harnessId: harnessIdSchema.parse("pi"), harnessName: "Pi" }],
        }),
        inspectHarnessAccount: async () => ({
          harnessId: harnessIdSchema.parse("pi"),
          harnessName: "Pi",
          account: {
            label: "qingge",
            balance: { amount: 4, currency: "USD", label: "钱包余额" },
          },
          accounts: [
            { label: "qingge", balance: { amount: 4, currency: "USD", label: "钱包余额" } },
            {
              label: "DeepSeek",
              balance: { amount: 12.5, currency: "CNY", label: "DeepSeek API" },
            },
          ],
        }),
      }),
      vi.fn(),
    );
    await mounted.refresh();
    expect(mounted.accounts.map((account) => account.label)).toEqual(["DeepSeek", "qingge"]);
    scope.dispose();
  });
});

describe("Harness CLI version panel", () => {
  const state = {
    currentVersion: "1.0.0",
    latestVersion: "1.1.0",
    updateAvailable: true,
    canUpdate: true,
  };
  const mount = (run: (action: "check" | "update") => Promise<typeof state>) => {
    const document = new FakeDocument();
    const abort = new AbortController();
    const panel = createHarnessVersionPanel(
      document as unknown as Document,
      rendererSettingsMessages("en"),
      abort.signal,
      "pi",
      { run },
    ).element as unknown as FakeElement;
    const button = (action: string) => {
      const element = descendants(panel).find(
        (element) => element.dataset.harnessVersionAction === action,
      );
      if (!element) throw new Error(`Missing version action ${action}`);
      return element;
    };
    return { panel, abort, button };
  };
  it("checks automatically without a check button, updates explicitly, and prevents duplicate clicks", async () => {
    const updated = deferred<typeof state>();
    const run = vi.fn((action: "check" | "update") =>
      action === "check" ? Promise.resolve(state) : updated.promise,
    );
    const { panel, abort, button } = mount(run);
    expect(button("update").disabled).toBe(true);
    await vi.waitFor(() => expect(button("update").disabled).toBe(false));
    expect(visibleText(panel)).toContain("Current version: 1.0.0");
    expect(
      descendants(panel).find((element) => element.dataset.harnessVersionAction === "check"),
    ).toBeUndefined();
    button("update").dispatch("click");
    button("update").dispatch("click");
    expect(run.mock.calls).toEqual([["check"], ["update"]]);
    expect(button("update").disabled).toBe(true);
    updated.resolve({ ...state, currentVersion: "1.1.0", updateAvailable: false });
    await vi.waitFor(() => expect(visibleText(panel)).toContain("Update verified"));
    expect(visibleText(panel)).toContain(
      "may still use the old version until that process restarts",
    );
    expect(button("update").disabled).toBe(true);
    abort.abort();
  });
  it("shows check failures without a duplicate website link, and checks again when the page reopens", async () => {
    const run = vi.fn(async () => state).mockRejectedValueOnce(new Error("secret-native-output"));
    const { panel, button, abort } = mount(run);
    await vi.waitFor(() => expect(visibleText(panel)).toContain("Could not complete"));
    expect(visibleText(panel)).not.toContain("secret-native-output");
    expect(button("update").disabled).toBe(true);
    expect(descendants(panel).some((element) => element.tagName === "a")).toBe(false);
    abort.abort();
    const reopened = mount(run);
    await vi.waitFor(() => expect(reopened.button("update").disabled).toBe(false));
    expect(run.mock.calls).toEqual([["check"], ["check"]]);
    reopened.abort.abort();
  });
  it("keeps unsupported plugins and manual installations from updating", async () => {
    const unsupported = mount(async () => {
      throw { code: -32078 };
    });
    await vi.waitFor(() => expect(visibleText(unsupported.panel)).toContain("does not support"));
    expect(unsupported.button("update").disabled).toBe(true);
    unsupported.abort.abort();
    const manual = mount(async () => ({ ...state, canUpdate: false }));
    await vi.waitFor(() => expect(visibleText(manual.panel)).toContain("original installer"));
    expect(manual.button("update").disabled).toBe(true);
    manual.abort.abort();
  });
  it("shows localized manual-update guidance without claiming an unknown latest version is current", async () => {
    const { panel, button, abort } = mount(async () => ({
      ...state,
      latestVersion: "Unknown",
      updateAvailable: false,
      canUpdate: false,
      message: "This installation belongs to its desktop app.",
    }));
    await vi.waitFor(() => expect(visibleText(panel)).toContain("original installer"));
    expect(visibleText(panel)).not.toContain("belongs to its desktop app");
    expect(button("update").textContent).toBe("Update");
    expect(button("update").disabled).toBe(true);
    abort.abort();
  });
  it("offers a manual installer without submitting an update or claiming installation succeeded", async () => {
    const run = vi.fn(async () => ({
      ...state,
      canUpdate: false,
      manualUpdateUrl: "https://download.codebuddy.ai/WorkBuddy.dmg",
      notice: { en: "Complete installation, then reopen Connections to verify the version." },
    }));
    const { panel, button, abort } = mount(run);
    await vi.waitFor(() => expect(visibleText(panel)).toContain("Download update"));
    const download = button("download-update");
    expect(download.tagName).toBe("a");
    expect(download.href).toBe("https://download.codebuddy.ai/WorkBuddy.dmg");
    expect(download.target).toBe("_blank");
    expect(download.rel).toBe("noopener noreferrer");
    expect(button("update").hidden).toBe(true);
    download.dispatch("click");
    button("update").dispatch("click");
    expect(run.mock.calls).toEqual([["check"]]);
    expect(visibleText(panel)).toContain("Current version: 1.0.0");
    expect(visibleText(panel)).not.toContain("Update verified");
    expect(visibleText(panel)).not.toContain("an update already started continues");
    abort.abort();
    expect(descendants(panel).some(({ tagName }) => tagName === "a")).toBe(false);
  });
  it("does not offer a manual download when the checked application is current", async () => {
    const { panel, button, abort } = mount(async () => ({
      ...state,
      latestVersion: "1.0.0",
      updateAvailable: false,
      canUpdate: false,
      manualUpdateUrl: "https://download.codebuddy.ai/WorkBuddy.dmg",
    }));
    await vi.waitFor(() => expect(visibleText(panel)).toContain("original installer"));
    expect(descendants(panel).some(({ tagName }) => tagName === "a")).toBe(false);
    expect(button("update").textContent).toBe("Update");
    expect(button("update").disabled).toBe(true);
    abort.abort();
  });
  it("does not label an unknown latest version current even when updates are supported", async () => {
    const { panel, button, abort } = mount(async () => ({
      ...state,
      latestVersion: "Unknown",
      updateAvailable: false,
    }));
    await vi.waitFor(() => expect(visibleText(panel)).toContain("Latest version: Unknown"));
    expect(button("update").textContent).toBe("Update");
    expect(button("update").disabled).toBe(true);
    abort.abort();
  });
  it("does not apply late responses after the page closes", async () => {
    const result = deferred<typeof state>();
    const { panel, abort, button } = mount(() => result.promise);
    abort.abort();
    result.resolve(state);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(visibleText(panel)).not.toContain("1.0.0");
    expect(button("update").disabled).toBe(true);
  });
});

describe("Harness installation actions", () => {
  it.each(["codebuddy", "kiro-cli"] as const)(
    "provides one automatic install action for %s",
    (agent) => {
      const document = new FakeDocument();
      const run = vi.fn();
      const panel = createHarnessInstallationPanel(
        document as unknown as Document,
        pluginDescriptor(agent),
        "local",
        rendererSettingsMessages("zh-CN"),
        vi.fn(),
        { run, status: "idle" },
      ) as unknown as FakeElement;
      const installs = descendants(panel).filter(
        ({ dataset }) => dataset.connectionAction === "install",
      );
      expect(installs).toHaveLength(1);
      const install = installs[0];
      assert(install);
      expect(install.textContent).toBe("一键安装");
      if (agent === "codebuddy") {
        const actions = elementWithClass(panel, "settings-harness-installation-actions");
        expect(descendants(actions)).toContain(install);
        expect(
          descendants(actions).some(({ dataset }) => dataset.connectionAction === "copy-install"),
        ).toBe(true);
      } else {
        expect(panel.children).toContain(install);
      }
      install.dispatch("click");
      install.dispatch("click");
      expect(run).toHaveBeenCalledOnce();
      expect(install.disabled).toBe(true);
    },
  );

  it.each(["installing", "checking"] as const)(
    "disables automatic installation while %s",
    (status) => {
      const document = new FakeDocument();
      const run = vi.fn();
      const panel = createHarnessInstallationPanel(
        document as unknown as Document,
        pluginDescriptor("codebuddy"),
        "local",
        rendererSettingsMessages("en"),
        vi.fn(),
        { run, status },
      ) as unknown as FakeElement;
      const install = descendants(panel).find(
        ({ dataset }) => dataset.connectionAction === "install",
      );
      assert(install);
      expect(install.disabled).toBe(true);
      install.dispatch("click");
      expect(run).not.toHaveBeenCalled();
    },
  );
});

describe("Renderer Codex Accounts page", () => {
  const accountSnapshot = (
    accounts: { accountId: string; label: string; email?: string }[],
    currentAccountId: string | null = accounts[0]?.accountId ?? null,
    revision = 1,
  ) => ({
    version: 2 as const,
    currentAccountId,
    phase: "ready" as const,
    revision,
    instanceId: "settings-host",
    accounts: [...accounts],
  });

  it("renders cached Accounts before live metadata refresh completes", async () => {
    const refresh = Promise.withResolvers<CodexAccountListResult>();
    const cachedAccount = { accountId: "default", label: "Default" };
    const client = {
      listCodexAccounts: vi.fn(async () => accountSnapshot([cachedAccount])),
      refreshCodexAccounts: vi.fn(() => refresh.promise),
    };
    const page = createDefaultRendererSettingsPages(
      rendererSettingsMessages("en"),
      () => null,
      () => null,
      () => client,
    ).find(({ id }) => id === "accounts");
    if (!page) throw new Error("Accounts page is not registered");
    const document = new FakeDocument();
    const content = document.createElement("main");
    const scope = new RendererSettingsPageScope();
    page.mount({
      content: content as unknown as HTMLElement,
      signal: scope.signal,
      runLatest: (operation, handlers) => scope.runLatest(operation, handlers),
    });
    await vi.waitFor(() => expect(visibleText(content)).toContain("Default"));
    expect(client.refreshCodexAccounts).toHaveBeenCalledOnce();
    expect(
      descendants(content).some(
        ({ tagName, children }) => tagName === "button" && children.includes("Add Codex account"),
      ),
    ).toBe(false);
    refresh.resolve(
      accountSnapshot([{ ...cachedAccount, email: "cached@example.com" }], "default", 2),
    );
    await vi.waitFor(() =>
      expect(descendants(content).some((element) => element.title === "cached@example.com")).toBe(
        true,
      ),
    );
    expect(visibleText(content)).toContain("cached");
    expect(visibleText(content)).not.toContain("CODEX_HOME");
    scope.dispose();
  });

  it("renders current Account quota and reset-credit count without consume or login actions", async () => {
    const inspectCodexAccountUsage = vi.fn(async ({ accountId }: { accountId: string }) => ({
      accountId,
      usage: null,
      accountCredits: {
        usedPercent: 27,
        periodType: "weekly" as const,
        resetsAt: "2026-09-10T03:32:00.000Z",
        resetCredits: { availableCount: 2 },
      },
      freshness: "cached" as const,
      observedAt: "2026-09-10T03:32:00.000Z",
    }));
    const client = {
      listCodexAccounts: vi.fn(async () =>
        accountSnapshot([{ accountId: "work", label: "Work", email: "work@example.com" }], "work"),
      ),
      inspectCodexAccountUsage,
    };
    const page = createDefaultRendererSettingsPages(
      rendererSettingsMessages("zh-CN"),
      () => null,
      () => null,
      () => client,
    ).find(({ id }) => id === "accounts");
    if (!page) throw new Error("Accounts page is not registered");
    const document = new FakeDocument();
    const content = document.createElement("main");
    const scope = new RendererSettingsPageScope();
    page.mount({
      content: content as unknown as HTMLElement,
      signal: scope.signal,
      runLatest: (operation, handlers) => scope.runLatest(operation, handlers),
    });
    await vi.waitFor(() =>
      expect(inspectCodexAccountUsage).toHaveBeenCalledWith({ accountId: "work" }),
    );
    expect(visibleText(content)).toContain("work@example.com");
    expect(visibleText(content)).toContain("2 张");
    expect(
      descendants(content)
        .filter((element) => element.tagName === "button")
        .map((element) => element.textContent),
    ).not.toContain("登录");
    expect(visibleText(content)).not.toContain("添加 Codex 账号");
    expect(descendants(content).some(({ textContent }) => textContent === "使用重置")).toBe(false);
    scope.dispose();
  });
});

describe("Renderer Session Import page", () => {
  it("selects an explicit Host when tabs are ambiguous and invalidates disconnected Host switches", async () => {
    const rows = [
      {
        nativeSessionId: "remote-session",
        title: "Remote session",
        cwd: "/remote",
        updatedAt: 1,
        running: false,
      },
    ];
    const slow = deferred<{ candidates: typeof rows; total: number }>();
    const imported = deferred<{ threadId: ReturnType<typeof hostThreadIdSchema.parse> }>();
    const remote = {
      hostId: "remote-1",
      listSessionImportSources: vi.fn(async () => ({
        harnesses: [{ harnessId: harnessIdSchema.parse("pi"), name: "Pi" }],
      })),
      listHarnessSessions: vi
        .fn(async () => ({ candidates: rows, total: 1 }))
        .mockImplementationOnce(() => slow.promise),
      importHarnessSession: vi.fn(() => imported.promise),
    };
    const getClient = vi.fn((hostId?: string) => (hostId === "remote-1" ? remote : null));
    const diagnostics = {
      snapshot: () => ({
        adapter: {},
        hosts: ["local", "remote-1"].map((hostId) => ({
          hostId,
          active: false,
          agents: [{ agent: "pi", availability: "ready", error: null }],
        })),
      }),
      refresh: vi.fn(async () => undefined),
    };
    const open = vi.fn(async () => undefined);
    const page = createDefaultRendererSettingsPages(
      rendererSettingsMessages("en"),
      () => null,
      () => diagnostics as never,
      () => null,
      getClient,
      open,
    ).find(({ id }) => id === "session-import");
    if (!page) throw new Error("Import page missing");
    const content = new FakeDocument().createElement("main");
    const scope = new RendererSettingsPageScope();
    page.mount({
      content: content as unknown as HTMLElement,
      signal: scope.signal,
      runLatest: (operation, handlers) => scope.runLatest(operation, handlers),
    });
    const action = (name: string) => {
      const control = descendants(content).find(
        ({ dataset }) => dataset.sessionImportAction === name,
      );
      if (!control) throw new Error(`Missing ${name}`);
      return control;
    };
    const visibleRows = () =>
      descendants(content).filter(({ dataset }) => dataset.sessionImportId !== undefined);
    const hostButton = (hostId: string) => {
      const button = descendants(content).find(
        ({ dataset }) => dataset.sessionImportHost === hostId,
      );
      if (!button) throw new Error(`Missing Host ${hostId}`);
      return button;
    };
    expect(visibleText(content)).toContain("Select the Host to import sessions from");
    expect(remote.listSessionImportSources).not.toHaveBeenCalled();
    hostButton("remote-1").dispatch("click");
    await vi.waitFor(() => expect(remote.listHarnessSessions).toHaveBeenCalledOnce());
    hostButton("local").dispatch("click");
    slow.resolve({ candidates: rows, total: 1 });
    await vi.waitFor(() => expect(visibleText(content)).toContain("Session import is unavailable"));
    expect(visibleRows()).toHaveLength(0);
    expect(
      descendants(content).filter(({ dataset }) => dataset.sessionImportHarnessOption),
    ).toHaveLength(0);
    hostButton("remote-1").dispatch("click");
    await vi.waitFor(() => expect(visibleRows()).toHaveLength(1));
    expect(hostButton("remote-1").getAttribute("aria-pressed")).toBe("true");
    action("import").dispatch("click");
    expect(hostButton("remote-1").disabled).toBe(true);
    expect(hostButton("local").disabled).toBe(true);
    getClient.mockClear();
    hostButton("local").dispatch("click");
    expect(getClient).not.toHaveBeenCalled();
    imported.resolve({ threadId: hostThreadIdSchema.parse("imported-remote") });
    await vi.waitFor(() =>
      expect(open).toHaveBeenCalledWith("imported-remote", expect.any(AbortSignal), "remote-1"),
    );
    action("refresh").dispatch("click");
    expect(getClient).toHaveBeenLastCalledWith("remote-1");
    await vi.waitFor(() =>
      expect(hostButton("remote-1").getAttribute("aria-pressed")).toBe("true"),
    );
    scope.dispose();
  });

  it("configures page size, searches all metadata, rejects stale searches and locks controls during import", async () => {
    const rows = Array.from({ length: 45 }, (_, index) => ({
      nativeSessionId: `session-${index}`,
      title: `Session ${index}`,
      cwd: "C:\\work",
      updatedAt: 1_000,
      running: null,
    }));
    const slow = deferred<{ candidates: typeof rows; total: number }>();
    const imported = deferred<{ threadId: ReturnType<typeof hostThreadIdSchema.parse> }>();
    const client = {
      listSessionImportSources: vi.fn(async () => ({
        harnesses: [{ harnessId: harnessIdSchema.parse("pi"), name: "Pi" }],
      })),
      listHarnessSessions: vi.fn(
        async ({ query = "", offset = 0, limit = 20 }: HarnessSessionListParams) => {
          if (query === "slow") return slow.promise;
          const matched = rows.filter((row) =>
            row.title.toLowerCase().includes(query.toLowerCase()),
          );
          return { candidates: matched.slice(offset, offset + limit), total: matched.length };
        },
      ),
      importHarnessSession: vi.fn(() => imported.promise),
    };
    const page = createDefaultRendererSettingsPages(
      rendererSettingsMessages("en"),
      () => null,
      () => null,
      () => null,
      () => client,
      async () => undefined,
    ).find(({ id }) => id === "session-import");
    if (!page) throw new Error("Import page missing");
    const content = new FakeDocument().createElement("main");
    const scope = new RendererSettingsPageScope();
    page.mount({
      content: content as unknown as HTMLElement,
      signal: scope.signal,
      runLatest: (operation, handlers) => scope.runLatest(operation, handlers),
    });
    const action = (name: string): FakeElement => {
      const element = descendants(content).find(
        ({ dataset }) => dataset.sessionImportAction === name,
      );
      if (!element) throw new Error(`Missing control ${name}`);
      return element;
    };
    const visibleRows = () =>
      descendants(content).filter(({ dataset }) => dataset.sessionImportId !== undefined);
    const search = (query: string): void => {
      action("search-input").value = query;
      descendants(content)
        .find(({ tagName }) => tagName === "form")
        ?.dispatch("submit", { preventDefault: vi.fn() });
    };
    await vi.waitFor(() => expect(visibleRows()).toHaveLength(20));
    expect(visibleText(content)).not.toContain("Activity unknown");
    expect(action("previous").disabled).toBe(true);
    expect(action("page-summary").textContent).toBe("Page 1 of 3 · 45 sessions");
    action("next").dispatch("click");
    await vi.waitFor(() => expect(visibleRows()[0]?.dataset.sessionImportId).toBe("session-20"));
    action("next").dispatch("click");
    await vi.waitFor(() => expect(visibleRows()).toHaveLength(5));
    expect(action("next").disabled).toBe(true);
    action("previous").dispatch("click");
    await vi.waitFor(() =>
      expect(action("page-summary").textContent).toBe("Page 2 of 3 · 45 sessions"),
    );
    action("page-size").value = "50";
    action("page-size").dispatch("change");
    await vi.waitFor(() => expect(visibleRows()).toHaveLength(45));
    expect(client.listHarnessSessions).toHaveBeenLastCalledWith({
      harnessId: "pi",
      query: "",
      offset: 0,
      limit: 50,
    });
    search("slow");
    await vi.waitFor(() =>
      expect(client.listHarnessSessions).toHaveBeenLastCalledWith({
        harnessId: "pi",
        query: "slow",
        offset: 0,
        limit: 50,
      }),
    );
    search("SESSION 32");
    await vi.waitFor(() => expect(visibleRows()).toHaveLength(1));
    expect(visibleRows()[0]?.dataset.sessionImportId).toBe("session-32");
    slow.resolve({ candidates: rows, total: 45 });
    await slow.promise;
    await Promise.resolve();
    expect(visibleRows()).toHaveLength(1);
    expect(action("page-summary").textContent).toBe("Page 1 of 1 · 1 sessions");
    search("absent");
    await vi.waitFor(() => expect(visibleText(content)).toContain("No sessions match"));
    expect(action("previous").disabled).toBe(true);
    expect(action("next").disabled).toBe(true);
    search("Session 32");
    await vi.waitFor(() => expect(visibleRows()).toHaveLength(1));
    action("import").dispatch("click");
    expect(action("search-input").disabled).toBe(true);
    expect(action("page-size").disabled).toBe(true);
    search("absent"); // Synthetic submission must not invalidate a pending import.
    imported.resolve({ threadId: hostThreadIdSchema.parse("imported") });
    await vi.waitFor(() => expect(action("search-input").disabled).toBe(false));
    expect(client.listHarnessSessions).toHaveBeenLastCalledWith({
      harnessId: "pi",
      query: "Session 32",
      offset: 0,
      limit: 50,
    });
    scope.dispose();
  });

  it("returns to a valid page when refresh removes the current last page", async () => {
    const rows = Array.from({ length: 41 }, (_, index) => ({
      nativeSessionId: `row-${index}`,
      title: null,
      cwd: "C:\\work",
      updatedAt: 1,
      running: null,
    }));
    const client = {
      listSessionImportSources: vi.fn(async () => ({
        harnesses: [{ harnessId: harnessIdSchema.parse("pi"), name: "Pi" }],
      })),
      listHarnessSessions: vi.fn(async ({ offset = 0, limit = 20 }: HarnessSessionListParams) => ({
        candidates: rows.slice(offset, offset + limit),
        total: rows.length,
      })),
      importHarnessSession: vi.fn(),
    };
    const page = createDefaultRendererSettingsPages(
      rendererSettingsMessages("en"),
      () => null,
      () => null,
      () => null,
      () => client,
    ).find(({ id }) => id === "session-import");
    if (!page) throw new Error("Import page missing");
    const content = new FakeDocument().createElement("main");
    const scope = new RendererSettingsPageScope();
    page.mount({
      content: content as unknown as HTMLElement,
      signal: scope.signal,
      runLatest: (operation, handlers) => scope.runLatest(operation, handlers),
    });
    const control = (name: string) =>
      descendants(content).find(({ dataset }) => dataset.sessionImportAction === name);
    await vi.waitFor(() => expect(control("page-summary")?.textContent).toContain("Page 1 of 3"));
    control("next")?.dispatch("click");
    await vi.waitFor(() => expect(control("page-summary")?.textContent).toContain("Page 2 of 3"));
    control("next")?.dispatch("click");
    await vi.waitFor(() => expect(control("page-summary")?.textContent).toContain("Page 3 of 3"));
    rows.splice(1);
    control("refresh")?.dispatch("click");
    await vi.waitFor(() =>
      expect(control("page-summary")?.textContent).toBe("Page 1 of 1 · 1 sessions"),
    );
    expect(client.listHarnessSessions).toHaveBeenLastCalledWith({
      harnessId: "pi",
      query: "",
      offset: 0,
      limit: 20,
    });
    expect(
      descendants(content).filter(({ dataset }) => dataset.sessionImportId !== undefined),
    ).toHaveLength(1);
    scope.dispose();
  });

  it("reports a successful Web import without navigation or a retry-open action", async () => {
    const client = {
      listSessionImportSources: vi.fn(async () => ({
        harnesses: [{ harnessId: harnessIdSchema.parse("pi"), name: "Pi" }],
      })),
      listHarnessSessions: vi.fn(async () => ({
        total: 1,
        candidates: [
          {
            nativeSessionId: "web-session",
            title: "Web import",
            cwd: "/work",
            running: false,
            updatedAt: 1000,
          },
        ],
      })),
      importHarnessSession: vi.fn(async () => ({
        threadId: hostThreadIdSchema.parse("web-imported"),
      })),
    };
    const page = createDefaultRendererSettingsPages(
      rendererSettingsMessages("en"),
      () => null,
      () => null,
      () => null,
      () => client,
      null,
    ).find(({ id }) => id === "session-import");
    if (!page) throw new Error("Session import page missing");
    const content = new FakeDocument().createElement("main");
    const scope = new RendererSettingsPageScope();
    page.mount({
      content: content as unknown as HTMLElement,
      signal: scope.signal,
      runLatest: (operation, handlers) => scope.runLatest(operation, handlers),
    });
    await vi.waitFor(() => expect(visibleText(content)).toContain("Web import"));
    const button = descendants(content).find(
      ({ dataset }) => dataset.sessionImportAction === "import",
    );
    button?.dispatch("click");
    await vi.waitFor(() =>
      expect(visibleText(content)).toContain("Session imported. View it in Codex."),
    );
    expect(client.importHarnessSession).toHaveBeenCalledWith({
      harnessId: "pi",
      nativeSessionId: "web-session",
    });
    expect(
      descendants(content).some(({ dataset }) => dataset.sessionImportAction === "retry-open"),
    ).toBe(false);
    scope.dispose();
  });

  it.each([
    { initialHostId: "local", localAvailable: true },
    { initialHostId: "durable", localAvailable: true },
    { initialHostId: "durable", localAvailable: false },
  ])(
    "excludes the reserved durable import Host with $initialHostId active and local available=$localAvailable",
    async ({ initialHostId, localAvailable }) => {
      const remoteHostId = "remote-ssh-discovered:durable";
      const makeClient = (hostId: string) => ({
        hostId,
        listSessionImportSources: vi.fn(async () => ({
          harnesses: [{ harnessId: harnessIdSchema.parse("pi"), name: "Pi" }],
        })),
        listHarnessSessions: vi.fn(async () => ({ candidates: [], total: 0 })),
        importHarnessSession: vi.fn(),
      });
      const local = makeClient("local");
      const durable = makeClient("durable");
      const remote = makeClient(remoteHostId);
      const diagnostics: RendererConnectionDiagnostics = {
        snapshot: () => ({
          adapter: { state: "ready", reason: "ready", modelUpdates: 0, hook: "request-bridge" },
          hosts: ["local", "durable", remoteHostId].map((hostId) => ({
            hostId,
            active: hostId === initialHostId,
            agents: [{ agent: "pi", availability: "ready", error: null }],
          })),
        }),
        subscribe: () => () => undefined,
        refresh: async () => undefined,
      };
      const getClient = vi.fn((hostId = initialHostId) => {
        if (hostId === "local") return localAvailable ? local : null;
        return hostId === "durable" ? durable : remote;
      });
      const page = createDefaultRendererSettingsPages(
        rendererSettingsMessages("en"),
        () => null,
        () => diagnostics,
        () => null,
        getClient,
      ).find(({ id }) => id === "session-import");
      if (!page) throw new Error("Session import page missing");
      const content = new FakeDocument().createElement("main");
      const scope = new RendererSettingsPageScope();
      page.mount({
        content: content as unknown as HTMLElement,
        signal: scope.signal,
        runLatest: (operation, handlers) => scope.runLatest(operation, handlers),
      });
      const hosts = () =>
        descendants(content).filter(({ dataset }) => dataset.sessionImportHost !== undefined);
      expect(hosts().map(({ dataset }) => dataset.sessionImportHost)).toEqual([
        "local",
        remoteHostId,
      ]);
      expect(hosts()[0]?.attributes.get("aria-pressed")).toBe("true");
      if (localAvailable) {
        await vi.waitFor(() => expect(local.listHarnessSessions).toHaveBeenCalledOnce());
      } else {
        await vi.waitFor(() =>
          expect(visibleText(content)).toContain("Session import is unavailable"),
        );
        expect(local.listSessionImportSources).not.toHaveBeenCalled();
      }
      descendants(content)
        .find(({ dataset }) => dataset.sessionImportAction === "refresh")
        ?.dispatch("click");
      expect(hosts().map(({ dataset }) => dataset.sessionImportHost)).not.toContain("durable");
      hosts()[1]?.dispatch("click");
      await vi.waitFor(() => expect(remote.listHarnessSessions).toHaveBeenCalledOnce());
      expect(hosts()[1]?.attributes.get("aria-pressed")).toBe("true");
      expect(durable.listSessionImportSources).not.toHaveBeenCalled();
      scope.dispose();
    },
  );

  it.each(["local", "remote-1"])(
    "filters installed Harnesses using only %s diagnostics",
    async (hostId) => {
      const client = {
        hostId,
        listSessionImportSources: vi.fn(async () => ({
          harnesses: ["pi", "kimi-code", "grok", "omp", "third-party"].map((id) => ({
            harnessId: harnessIdSchema.parse(id),
            name: id,
          })),
        })),
        listHarnessSessions: vi.fn(async () => ({ total: 0, candidates: [] })),
        importHarnessSession: vi.fn(),
      };
      const agent = (name: string, availability: string) => ({
        agent: name,
        availability,
        error: null,
      });
      const diagnostics = {
        snapshot: vi.fn(() => ({
          adapter: {},
          hosts: [
            {
              hostId: "local",
              active: false,
              agents: [
                agent("pi", "notInstalled"),
                agent("kimi-code", "notInstalled"),
                agent("grok", "ready"),
                agent("omp", "error"),
                agent("third-party", "unavailable"),
              ],
            },
            // The non-selected Host must not affect this page's sources.
            {
              hostId: "remote-1",
              active: true,
              agents: [
                agent("pi", "ready"),
                agent("kimi-code", "ready"),
                agent("grok", "notInstalled"),
                agent("omp", "error"),
                agent("third-party", "unavailable"),
              ],
            },
          ],
        })),
        refresh: vi.fn(),
        subscribe: vi.fn(),
      };
      const page = createDefaultRendererSettingsPages(
        rendererSettingsMessages("en"),
        () => null,
        () => diagnostics as never,
        () => null,
        () => client,
        vi.fn(async () => undefined),
      ).find(({ id }) => id === "session-import");
      if (!page) throw new Error("Session import page missing");
      const content = new FakeDocument().createElement("main");
      const scope = new RendererSettingsPageScope();
      page.mount({
        content: content as unknown as HTMLElement,
        signal: scope.signal,
        runLatest: (operation, handlers) => scope.runLatest(operation, handlers),
      });
      // The first Harness that is not missing is selected, not the hidden one.
      await vi.waitFor(() =>
        expect(client.listHarnessSessions).toHaveBeenCalledWith(
          expect.objectContaining({ harnessId: hostId === "local" ? "grok" : "pi" }),
        ),
      );
      expect(
        descendants(content)
          .filter(({ dataset }) => dataset.sessionImportHarnessOption !== undefined)
          .map(({ textContent }) => textContent),
      ).toEqual(
        hostId === "local"
          ? ["grok", "omp", "third-party"]
          : ["pi", "kimi-code", "omp", "third-party"],
      );
      expect(diagnostics.refresh).not.toHaveBeenCalled();
      scope.dispose();
    },
  );

  it("shows a scroll hint only while the Harness options overflow and scrolls them with the wheel", async () => {
    const client = {
      listSessionImportSources: vi.fn(async () => ({
        harnesses: ["pi", "omp", "grok"].map((id) => ({
          harnessId: harnessIdSchema.parse(id),
          name: id,
        })),
      })),
      listHarnessSessions: vi.fn(async () => ({ total: 0, candidates: [] })),
      importHarnessSession: vi.fn(),
    };
    const page = createDefaultRendererSettingsPages(
      rendererSettingsMessages("en"),
      () => null,
      () => null,
      () => null,
      () => client,
      vi.fn(async () => undefined),
    ).find(({ id }) => id === "session-import");
    if (!page) throw new Error("Session import page missing");
    const content = new FakeDocument().createElement("main");
    const scope = new RendererSettingsPageScope();
    page.mount({
      content: content as unknown as HTMLElement,
      signal: scope.signal,
      runLatest: (operation, handlers) => scope.runLatest(operation, handlers),
    });
    await vi.waitFor(() => expect(client.listHarnessSessions).toHaveBeenCalledTimes(1));
    const selector = descendants(content).find(
      ({ dataset }) => dataset.sessionImportHarness === "selector",
    );
    const indicator = descendants(content).find(
      ({ className }) => className === "settings-session-import-harness__indicator",
    );
    const thumb = indicator?.children[0] as FakeElement | undefined;
    if (!selector || !indicator || !thumb) throw new Error("Harness selector missing");
    // Everything fits: no hint, and the wheel is left to the page.
    expect(indicator.dataset.overflowing).toBe("false");
    const wheel = (deltaY: number, deltaX = 0) => {
      const event = { deltaX, deltaY, ctrlKey: false, preventDefault: vi.fn() };
      selector.dispatch("wheel", event);
      return event.preventDefault.mock.calls.length > 0;
    };
    expect(wheel(100)).toBe(false);

    selector.scrollWidth = 1_200;
    selector.clientWidth = 600;
    selector.dispatch("scroll");
    expect(indicator.dataset.overflowing).toBe("true");
    expect(thumb.style).toMatchObject({ width: "50%", left: "0%" });

    expect(wheel(300)).toBe(true);
    selector.dispatch("scroll");
    expect(selector.scrollLeft).toBe(300);
    expect(thumb.style.left).toBe("25%");
    // Horizontal gestures already scroll natively and must not be handled twice.
    expect(wheel(100, 40)).toBe(false);
    expect(wheel(900)).toBe(true);
    expect(selector.scrollLeft).toBe(600);
    // At either end the page keeps scrolling.
    expect(wheel(100)).toBe(false);

    // The hint is draggable with a mouse: 600px of line stand for 1200px of options.
    const capture = vi.fn();
    Object.assign(indicator, {
      getBoundingClientRect: () => ({ left: 100, width: 600 }),
      setPointerCapture: capture,
    });
    const pointer = (clientX: number, target: FakeElement, overrides = {}) => ({
      button: 0,
      pointerId: 7,
      clientX,
      target,
      preventDefault: vi.fn(),
      ...overrides,
    });
    // Pressing the bare line first centres the visible part on the pointer...
    indicator.dispatch("pointerdown", pointer(250, indicator));
    expect(selector.scrollLeft).toBe(0);
    expect(capture).toHaveBeenCalledWith(7);
    expect(indicator.dataset.dragging).toBe("true");
    // ...and moving then follows the pointer one to one along the line, within the ends.
    indicator.dispatch("pointermove", pointer(400, indicator));
    expect(selector.scrollLeft).toBe(300);
    expect(thumb.style.left).toBe("25%");
    indicator.dispatch("pointermove", pointer(400, indicator, { pointerId: 8 }));
    indicator.dispatch("pointermove", pointer(5_000, indicator));
    expect(selector.scrollLeft).toBe(600);
    indicator.dispatch("pointerup", pointer(5_000, indicator));
    expect(indicator.dataset.dragging).toBeUndefined();
    indicator.dispatch("pointermove", pointer(100, indicator));
    expect(selector.scrollLeft).toBe(600);
    // Pressing the thumb itself keeps the position; other buttons do nothing.
    indicator.dispatch("pointerdown", pointer(650, thumb, { button: 2 }));
    expect(indicator.dataset.dragging).toBeUndefined();
    indicator.dispatch("pointerdown", pointer(650, thumb));
    expect(selector.scrollLeft).toBe(600);
    indicator.dispatch("pointermove", pointer(600, thumb));
    expect(selector.scrollLeft).toBe(500);
    indicator.dispatch("pointercancel", pointer(600, thumb));
    indicator.dispatch("pointerdown", pointer(700, thumb));
    indicator.dispatch("pointermove", pointer(5_000, thumb));
    indicator.dispatch("pointerup", pointer(5_000, thumb));
    expect(selector.scrollLeft).toBe(600);

    // Choosing another Harness rebuilds the options without jumping back to the start.
    descendants(content)
      .find(({ dataset }) => dataset.sessionImportHarnessOption === "grok")
      ?.dispatch("click");
    expect(selector.scrollLeft).toBe(600);
    expect(thumb.style.left).toBe("50%");
    scope.dispose();
  });

  it("discovers Harness options, ignores stale Harness results, and imports Pi with an activity warning", async () => {
    const oldList = deferred<{ candidates: []; total: number }>();
    const client = {
      listSessionImportSources: vi.fn(async () => ({
        harnesses: [
          { harnessId: harnessIdSchema.parse("deepseek-harness"), name: "DeepSeek Harness" },
          { harnessId: harnessIdSchema.parse("pi"), name: "Pi" },
        ],
      })),
      listHarnessSessions: vi.fn(async ({ harnessId }: { harnessId: string }) =>
        harnessId === "deepseek-harness"
          ? oldList.promise
          : {
              total: 1,
              candidates: [
                {
                  nativeSessionId: "pi-session",
                  title: "Pi original",
                  cwd: "C:\\work",
                  running: null,
                  updatedAt: 1_000,
                },
              ],
            },
      ),
      importHarnessSession: vi.fn(async () => ({
        threadId: hostThreadIdSchema.parse("pi-imported"),
      })),
    };
    const open = vi.fn(async () => undefined);
    const page = createDefaultRendererSettingsPages(
      rendererSettingsMessages("en"),
      () => null,
      () => null,
      () => null,
      () => client,
      open,
    ).find(({ id }) => id === "session-import");
    if (!page) throw new Error("Session import page missing");
    const content = new FakeDocument().createElement("main");
    const scope = new RendererSettingsPageScope();
    page.mount({
      content: content as unknown as HTMLElement,
      signal: scope.signal,
      runLatest: (operation, handlers) => scope.runLatest(operation, handlers),
    });
    await vi.waitFor(() =>
      expect(client.listHarnessSessions).toHaveBeenCalledWith({
        harnessId: "deepseek-harness",
        query: "",
        offset: 0,
        limit: 20,
      }),
    );
    const options = descendants(content).filter(
      ({ dataset }) => dataset.sessionImportHarnessOption !== undefined,
    );
    expect(options.map(({ textContent }) => textContent)).toEqual(["DeepSeek Harness", "Pi"]);
    options[1]?.dispatch("click");
    await vi.waitFor(() => expect(visibleText(content)).toContain("Pi original"));
    oldList.resolve({ candidates: [], total: 0 });
    await oldList.promise;
    await Promise.resolve();
    expect(visibleText(content)).toContain("Pi original");
    expect(visibleText(content)).not.toContain("Activity unknown");
    expect(visibleText(content)).toContain("close the session in its native client");
    const button = descendants(content).find(
      ({ dataset }) => dataset.sessionImportAction === "import",
    );
    expect(button?.disabled).toBe(false);
    button?.dispatch("click");
    await vi.waitFor(() =>
      expect(client.importHarnessSession).toHaveBeenCalledWith({
        harnessId: "pi",
        nativeSessionId: "pi-session",
      }),
    );
    await vi.waitFor(() =>
      expect(open).toHaveBeenCalledWith("pi-imported", expect.any(AbortSignal), undefined),
    );
    scope.dispose();
  });

  it("renders loading and empty states, ignores an older list, and recovers through Refresh", async () => {
    const candidate = {
      nativeSessionId: "recovered-session",
      title: "Recovered session",
      updatedAt: 1_700_000_000_000,
      cwd: "C:\\work",
      running: false,
    };
    const first = deferred<{ candidates: (typeof candidate)[]; total: number }>();
    const second = deferred<{ candidates: (typeof candidate)[]; total: number }>();
    const client = {
      listSessionImportSources: vi.fn(async () => ({
        harnesses: [
          { harnessId: harnessIdSchema.parse("deepseek-harness"), name: "DeepSeek Harness" },
        ],
      })),
      listHarnessSessions: vi
        .fn()
        .mockImplementationOnce(() => first.promise)
        .mockImplementationOnce(() => second.promise)
        .mockRejectedValueOnce(new Error("private list detail"))
        .mockResolvedValueOnce({ candidates: [candidate], total: 1 }),
      importHarnessSession: vi.fn(),
    };
    const page = createDefaultRendererSettingsPages(
      rendererSettingsMessages("en"),
      () => null,
      () => null,
      () => null,
      () => client,
    ).find(({ id }) => id === "session-import");
    if (!page) throw new Error("Session Import page is not registered");
    const document = new FakeDocument();
    const content = document.createElement("main");
    const scope = new RendererSettingsPageScope();
    page.mount({
      content: content as unknown as HTMLElement,
      signal: scope.signal,
      runLatest: (operation, handlers) => scope.runLatest(operation, handlers),
    });
    const refresh = descendants(content).find(
      ({ dataset }) => dataset.sessionImportAction === "refresh",
    );
    if (!refresh) throw new Error("Session Import Refresh is not rendered");

    expect(refresh.disabled).toBe(true);
    expect(visibleNotesText(refresh)).toContain("Loading sessions from the selected Host");
    expect(visibleText(content)).toContain("Loading sessions from the selected Host");

    await vi.waitFor(() => expect(client.listHarnessSessions).toHaveBeenCalledOnce());
    // A synthetic second activation proves runLatest still rejects stale results even if
    // browser-level disabled handling is bypassed.
    refresh.dispatch("click");
    second.resolve({ candidates: [], total: 0 });
    await vi.waitFor(() =>
      expect(visibleText(content)).toContain("No sessions are available to import"),
    );
    expect(refresh.disabled).toBe(false);

    first.resolve({
      total: 1,
      candidates: [{ ...candidate, nativeSessionId: "stale-session", title: "Ignored stale" }],
    });
    await first.promise;
    await Promise.resolve();
    expect(visibleText(content)).toContain("No sessions are available to import");
    expect(visibleText(content)).not.toContain("Ignored stale");

    refresh.dispatch("click");
    await vi.waitFor(() => expect(visibleText(content)).toContain("could not be loaded"));
    expect(visibleText(content)).not.toContain("private list detail");

    refresh.dispatch("click");
    await vi.waitFor(() => expect(visibleText(content)).toContain("Recovered session"));
    expect(client.listHarnessSessions).toHaveBeenCalledTimes(4);
    scope.dispose();
  });

  it("lists Host-scoped sessions and opens the imported Thread on the same Host", async () => {
    const client = {
      hostId: "remote-1",
      listSessionImportSources: vi.fn(async () => ({
        harnesses: [
          { harnessId: harnessIdSchema.parse("deepseek-harness"), name: "DeepSeek Harness" },
        ],
      })),
      listHarnessSessions: vi.fn(async () => ({
        total: 2,
        candidates: [
          {
            nativeSessionId: "idle-session-identifier-that-is-long",
            title: "既有会话",
            updatedAt: 1_700_000_000_000,
            cwd: "C:\\work\\idle",
            running: false,
          },
          {
            nativeSessionId: "running-session",
            title: null,
            updatedAt: 1_700_000_001_000,
            cwd: "C:\\work\\running",
            running: true,
          },
        ],
      })),
      importHarnessSession: vi.fn(async () => ({
        threadId: hostThreadIdSchema.parse("imported-thread"),
      })),
    };
    const otherClient = { ...client, hostId: "remote-2", importHarnessSession: vi.fn() };
    let selectedClient = client;
    const openImportedThread = vi.fn(async () => undefined);
    const page = createDefaultRendererSettingsPages(
      rendererSettingsMessages("zh-CN"),
      () => null,
      () => null,
      () => null,
      () => selectedClient,
      openImportedThread,
    ).find(({ id }) => id === "session-import");
    if (!page) throw new Error("Session Import page is not registered");
    const document = new FakeDocument();
    const content = document.createElement("main");
    const scope = new RendererSettingsPageScope();
    page.mount({
      content: content as unknown as HTMLElement,
      signal: scope.signal,
      runLatest: (operation, handlers) => scope.runLatest(operation, handlers),
    });

    await vi.waitFor(() =>
      expect(client.listHarnessSessions).toHaveBeenCalledWith({
        harnessId: "deepseek-harness",
        query: "",
        offset: 0,
        limit: 20,
      }),
    );
    await vi.waitFor(() => expect(visibleText(content)).toContain("既有会话"));
    expect(visibleText(content)).toContain("未命名会话");
    expect(visibleText(content)).toContain("运行中");
    const visualIdentity = descendants(content).find(
      ({ attributes, textContent }) =>
        attributes.get("aria-hidden") === "true" && textContent.startsWith("会话 ID:"),
    );
    expect(visualIdentity?.textContent).not.toContain("idle-session-identifier-that-is-long");
    expect(visualIdentity?.title).toBe("idle-session-identifier-that-is-long");
    expect(descendants(content).find(({ tagName }) => tagName === "h2")?.textContent).toBe(
      "会话导入",
    );
    expect(visibleText(content)).toContain(
      "可选 Harness 来自当前 Host。运行状态未知时，请先在原生客户端关闭该会话再导入，避免同时写入。",
    );
    const harnessSelector = descendants(content).find(
      ({ dataset }) => dataset.sessionImportHarness === "selector",
    );
    if (!harnessSelector) throw new Error("Session Import Harness selector is not rendered");
    const harnessOptions = descendants(harnessSelector).filter(
      ({ dataset }) => dataset.sessionImportHarnessOption !== undefined,
    );
    expect(harnessOptions.map(({ textContent }) => textContent)).toEqual(["DeepSeek Harness"]);
    expect(
      harnessOptions.filter(({ disabled }) => !disabled).map(({ textContent }) => textContent),
    ).toEqual(["DeepSeek Harness"]);
    expect(
      harnessOptions.find(({ attributes }) => attributes.get("aria-pressed") === "true")
        ?.textContent,
    ).toBe("DeepSeek Harness");
    for (const option of harnessOptions) option.dispatch("click");
    expect(client.listHarnessSessions).toHaveBeenCalledOnce();
    expect(client.importHarnessSession).not.toHaveBeenCalled();
    expect(
      descendants(content).find(
        ({ className, textContent }) =>
          className === "settings-visually-hidden" &&
          textContent.includes("idle-session-identifier-that-is-long"),
      )?.textContent,
    ).toContain("idle-session-identifier-that-is-long");
    expect(
      descendants(content).find(
        ({ className, textContent }) =>
          className === "settings-visually-hidden" && textContent.startsWith("运行中:"),
      )?.textContent,
    ).toBe("运行中: 请先在原生客户端关闭该会话，再刷新并导入。");

    const actions = descendants(content).filter(
      ({ dataset }) => dataset.sessionImportAction === "import",
    );
    expect(actions).toHaveLength(2);
    expect(actions[0]?.disabled).toBe(false);
    expect(actions[1]?.disabled).toBe(true);
    actions[1]?.dispatch("click");
    expect(client.importHarnessSession).not.toHaveBeenCalled();
    selectedClient = otherClient;
    actions[0]?.dispatch("click");
    expect(descendants(content)).toContain(actions[0]);
    expect(actions[0]?.getAttribute("aria-disabled")).toBe("true");
    expect(actions[0]?.getAttribute("aria-busy")).toBe("true");
    actions[0]?.dispatch("click");
    await vi.waitFor(() => expect(client.importHarnessSession).toHaveBeenCalledOnce());
    expect(client.importHarnessSession).toHaveBeenCalledWith({
      harnessId: "deepseek-harness",
      nativeSessionId: "idle-session-identifier-that-is-long",
    });
    expect(otherClient.importHarnessSession).not.toHaveBeenCalled();
    await vi.waitFor(() =>
      expect(openImportedThread).toHaveBeenCalledWith(
        "imported-thread",
        expect.any(AbortSignal),
        "remote-1",
      ),
    );
    scope.dispose();
  });

  it("shows a localized focused error when import fails before commit", async () => {
    const client = {
      listSessionImportSources: vi.fn(async () => ({
        harnesses: [
          { harnessId: harnessIdSchema.parse("deepseek-harness"), name: "DeepSeek Harness" },
        ],
      })),
      listHarnessSessions: vi.fn(async () => ({
        total: 1,
        candidates: [
          {
            nativeSessionId: "idle-session",
            title: "Import candidate",
            updatedAt: 1_700_000_000_000,
            cwd: "C:\\work",
            running: false,
          },
        ],
      })),
      importHarnessSession: vi.fn(async () => Promise.reject(new Error("private import detail"))),
    };
    const openImportedThread = vi.fn();
    const page = createDefaultRendererSettingsPages(
      rendererSettingsMessages("en"),
      () => null,
      () => null,
      () => null,
      () => client,
      openImportedThread,
    ).find(({ id }) => id === "session-import");
    if (!page) throw new Error("Session Import page is not registered");
    const document = new FakeDocument();
    const content = document.createElement("main");
    const scope = new RendererSettingsPageScope();
    page.mount({
      content: content as unknown as HTMLElement,
      signal: scope.signal,
      runLatest: (operation, handlers) => scope.runLatest(operation, handlers),
    });
    await vi.waitFor(() => expect(visibleText(content)).toContain("Import candidate"));

    descendants(content)
      .find(({ dataset }) => dataset.sessionImportAction === "import")
      ?.dispatch("click");

    await vi.waitFor(() => expect(visibleText(content)).toContain("could not be imported"));
    expect(elementWithClass(content, "settings-session-import-status").focused).toBe(true);
    expect(visibleText(content)).not.toContain("private import detail");
    expect(openImportedThread).not.toHaveBeenCalled();
    expect(
      descendants(content).find(({ dataset }) => dataset.sessionImportAction === "refresh")
        ?.disabled,
    ).toBe(false);
    scope.dispose();
  });

  it("coalesces import across page remount and lets only the current scope navigate", async () => {
    const imported = deferred<unknown>();
    const candidate = {
      nativeSessionId: "remounted-session",
      title: "Remounted session",
      updatedAt: 1_700_000_000_000,
      cwd: "C:\\work",
      running: false,
    };
    const sendRequest = vi.fn((method: string): Promise<unknown> => {
      if (method === HARNESS_SESSION_LIST_METHOD) {
        return Promise.resolve({ candidates: [candidate], total: 1 });
      }
      if (method === HARNESS_SESSION_IMPORT_METHOD) return imported.promise;
      return Promise.reject(new Error(`Unexpected method: ${method}`));
    });
    const modelClient = createRendererModelClient([{ sendRequest }]);
    if (!modelClient?.listHarnessSessions || !modelClient.importHarnessSession) {
      throw new Error("DSH Modern Session client was not created");
    }
    const client = {
      listSessionImportSources: vi.fn(async () => ({
        harnesses: [
          { harnessId: harnessIdSchema.parse("deepseek-harness"), name: "DeepSeek Harness" },
        ],
      })),
      listHarnessSessions: modelClient.listHarnessSessions,
      importHarnessSession: modelClient.importHarnessSession,
    };
    const navigated: string[] = [];
    const openImportedThread = vi.fn(async (threadId: string, signal: AbortSignal) => {
      if (signal.aborted) throw Object.assign(new Error("aborted"), { name: "AbortError" });
      navigated.push(threadId);
    });
    const page = createDefaultRendererSettingsPages(
      rendererSettingsMessages("en"),
      () => null,
      () => null,
      () => null,
      () => client,
      openImportedThread,
    ).find(({ id }) => id === "session-import");
    if (!page) throw new Error("Session Import page is not registered");

    const firstDocument = new FakeDocument();
    const firstContent = firstDocument.createElement("main");
    const firstScope = new RendererSettingsPageScope();
    page.mount({
      content: firstContent as unknown as HTMLElement,
      signal: firstScope.signal,
      runLatest: (operation, handlers) => firstScope.runLatest(operation, handlers),
    });
    await vi.waitFor(() => expect(visibleText(firstContent)).toContain("Remounted session"));
    descendants(firstContent)
      .find(({ dataset }) => dataset.sessionImportAction === "import")
      ?.dispatch("click");
    await vi.waitFor(() =>
      expect(
        sendRequest.mock.calls.filter(([method]) => method === HARNESS_SESSION_IMPORT_METHOD),
      ).toHaveLength(1),
    );
    const staleContent = visibleText(firstContent);
    firstScope.dispose();

    const currentDocument = new FakeDocument();
    const currentContent = currentDocument.createElement("main");
    const currentScope = new RendererSettingsPageScope();
    page.mount({
      content: currentContent as unknown as HTMLElement,
      signal: currentScope.signal,
      runLatest: (operation, handlers) => currentScope.runLatest(operation, handlers),
    });
    await vi.waitFor(() => expect(visibleText(currentContent)).toContain("Remounted session"));
    descendants(currentContent)
      .find(({ dataset }) => dataset.sessionImportAction === "import")
      ?.dispatch("click");
    expect(
      sendRequest.mock.calls.filter(([method]) => method === HARNESS_SESSION_IMPORT_METHOD),
    ).toHaveLength(1);

    imported.resolve({ threadId: "imported-thread" });
    await vi.waitFor(() => expect(navigated).toEqual(["imported-thread"]));
    expect(visibleText(firstContent)).toBe(staleContent);
    currentScope.dispose();
  });

  it("localizes unavailable and ordinary list failures without exposing their detail", async () => {
    const messages = rendererSettingsMessages("zh-CN");
    const document = new FakeDocument();
    for (const [error, expected] of [
      [new RendererSessionImportUnavailableError(), messages.sessionImportUnavailable],
      [new Error("private native failure detail"), messages.sessionImportLoadFailed],
    ] as const) {
      const client = {
        listSessionImportSources: vi.fn(async () => ({
          harnesses: [
            { harnessId: harnessIdSchema.parse("deepseek-harness"), name: "DeepSeek Harness" },
          ],
        })),
        listHarnessSessions: vi.fn(async () => Promise.reject(error)),
        importHarnessSession: vi.fn(),
      };
      const page = createDefaultRendererSettingsPages(
        messages,
        () => null,
        () => null,
        () => null,
        () => client,
      ).find(({ id }) => id === "session-import");
      if (!page) throw new Error("Session Import page is not registered");
      const content = document.createElement("main");
      const scope = new RendererSettingsPageScope();
      page.mount({
        content: content as unknown as HTMLElement,
        signal: scope.signal,
        runLatest: (operation, handlers) => scope.runLatest(operation, handlers),
      });

      await vi.waitFor(() => expect(visibleText(content)).toContain(expected));
      expect(visibleText(content)).not.toContain(error.message);
      scope.dispose();
    }
  });

  it("keeps project recovery and the original Host after committed import navigation fails", async () => {
    const client = {
      hostId: "remote-original",
      listSessionImportSources: vi.fn(async () => ({
        harnesses: [
          { harnessId: harnessIdSchema.parse("deepseek-harness"), name: "DeepSeek Harness" },
        ],
      })),
      listHarnessSessions: vi.fn(async () => ({
        total: 1,
        candidates: [
          {
            nativeSessionId: "idle-session",
            title: null,
            updatedAt: 1_700_000_000_000,
            cwd: "C:\\work",
            running: false,
          },
        ],
      })),
      importHarnessSession: vi.fn(async () => ({
        threadId: hostThreadIdSchema.parse("imported-thread"),
      })),
    };
    let selectedClient = client;
    const openImportedThread = vi
      .fn()
      .mockRejectedValueOnce(new Error("private navigation detail"))
      .mockResolvedValueOnce(undefined);
    const page = createDefaultRendererSettingsPages(
      rendererSettingsMessages("en"),
      () => null,
      () => null,
      () => null,
      () => selectedClient,
      openImportedThread,
    ).find(({ id }) => id === "session-import");
    if (!page) throw new Error("Session Import page is not registered");
    const document = new FakeDocument();
    const content = document.createElement("main");
    const scope = new RendererSettingsPageScope();
    page.mount({
      content: content as unknown as HTMLElement,
      signal: scope.signal,
      runLatest: (operation, handlers) => scope.runLatest(operation, handlers),
    });
    await vi.waitFor(() => expect(visibleText(content)).toContain("Untitled session"));

    descendants(content)
      .find(({ dataset }) => dataset.sessionImportAction === "import")
      ?.dispatch("click");

    await vi.waitFor(() => expect(visibleText(content)).toContain("Session imported"));
    const recovery = elementWithClass(content, "settings-session-import-recovery");
    expect(recovery.focused).toBe(true);
    expect(visibleText(content)).toContain("C:\\work");
    expect(visibleText(content)).toContain("added as a project");
    expect(visibleText(content)).not.toContain("private navigation detail");

    const copyPath = descendants(content).find(
      ({ dataset }) => dataset.sessionImportAction === "copy-project-path",
    );
    if (!copyPath) throw new Error("Copy project path action is not rendered");
    copyPath.dispatch("click");
    await vi.waitFor(() => expect(document.clipboardWriteText).toHaveBeenCalledWith("C:\\work"));
    expect(visibleNotesText(copyPath)).toContain("Copied");

    const retry = descendants(content).find(
      ({ dataset }) => dataset.sessionImportAction === "retry-open",
    );
    if (!retry) throw new Error("Retry open action is not rendered");
    selectedClient = { ...client, hostId: "remote-other" };
    retry.dispatch("click");
    expect(retry.disabled).toBe(true);
    expect(retry.getAttribute("aria-busy")).toBe("true");
    expect(
      descendants(content).find(({ dataset }) => dataset.sessionImportAction === "refresh")
        ?.disabled,
    ).toBe(true);
    await vi.waitFor(() => expect(openImportedThread).toHaveBeenCalledTimes(2));
    expect(openImportedThread).toHaveBeenLastCalledWith(
      "imported-thread",
      expect.any(AbortSignal),
      "remote-original",
    );
    expect(client.importHarnessSession).toHaveBeenCalledOnce();
    scope.dispose();
  });

  it("shows an honest unavailable state without a local import client", () => {
    const page = createDefaultRendererSettingsPages(rendererSettingsMessages("en")).find(
      ({ id }) => id === "session-import",
    );
    if (!page) throw new Error("Session Import page is not registered");
    const document = new FakeDocument();
    const content = document.createElement("main");
    const scope = new RendererSettingsPageScope();
    page.mount({
      content: content as unknown as HTMLElement,
      signal: scope.signal,
      runLatest: (operation, handlers) => scope.runLatest(operation, handlers),
    });

    expect(visibleText(content)).toContain("Session import is unavailable for this Harness");
    expect(
      descendants(content).filter(({ dataset }) => dataset.sessionImportAction === "import"),
    ).toHaveLength(0);
    scope.dispose();
  });

  it("ignores a Session list that resolves after the settings page is disposed", async () => {
    const listed = deferred<{ candidates: never[]; total: number }>();
    const client = {
      listSessionImportSources: vi.fn(async () => ({
        harnesses: [
          { harnessId: harnessIdSchema.parse("deepseek-harness"), name: "DeepSeek Harness" },
        ],
      })),
      listHarnessSessions: vi.fn(() => listed.promise),
      importHarnessSession: vi.fn(),
    };
    const page = createDefaultRendererSettingsPages(
      rendererSettingsMessages("en"),
      () => null,
      () => null,
      () => null,
      () => client,
    ).find(({ id }) => id === "session-import");
    if (!page) throw new Error("Session Import page is not registered");
    const document = new FakeDocument();
    const content = document.createElement("main");
    const scope = new RendererSettingsPageScope();
    page.mount({
      content: content as unknown as HTMLElement,
      signal: scope.signal,
      runLatest: (operation, handlers) => scope.runLatest(operation, handlers),
    });
    const before = visibleText(content);

    scope.dispose();
    listed.resolve({ candidates: [], total: 0 });
    await Promise.resolve();
    await Promise.resolve();

    expect(visibleText(content)).toBe(before);
  });
});
