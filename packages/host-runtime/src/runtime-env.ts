/** Environment variable names forwarded by the native Launcher to its children. */
export const UPDATE_RUNTIME_ENV = Object.freeze({
  launcherPid: "CODEXHOST_LAUNCHER_PID",
  launcherExecutable: "CODEXHOST_LAUNCHER_EXECUTABLE",
  runtimeDescriptorPath: "CODEXHOST_RUNTIME_DESCRIPTOR_PATH",
  controllerPort: "CODEXHOST_CONTROL_PORT",
  controllerNonce: "CODEXHOST_CONTROL_NONCE",
  npmNodePath: "CODEXHOST_NPM_NODE_PATH",
  npmCliPath: "CODEXHOST_NPM_CLI_PATH",
  npmLauncherPath: "CODEXHOST_NPM_LAUNCHER_PATH",
  npmPackageRoot: "CODEXHOST_NPM_PACKAGE_ROOT",
  serviceManaged: "CODEXHOST_UPDATE_SERVICE",
});
