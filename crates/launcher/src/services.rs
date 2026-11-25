//! User-facing shutdown and status of the local codexhost services.
use std::env;
use std::error::Error;
use std::path::{Path, PathBuf};

use crate::installation_layout::InstalledResources;
use crate::startup_record::data_directory;
use crate::{desktop_attachment, desktop_shell, host_service};

pub fn graphical_session() -> bool {
    env::var_os("SSH_CONNECTION").is_none()
        && env::var_os("SSH_TTY").is_none()
        && (!cfg!(target_os = "linux")
            || env::var_os("DISPLAY").is_some_and(|value| !value.is_empty())
            || env::var_os("WAYLAND_DISPLAY").is_some_and(|value| !value.is_empty()))
}

/// The Host shutdown helper must launch the packaged runtime with an absolute
/// Node executable. Bundled installs have one; source checkouts and npm
/// installations fall back to the environment or the caller's PATH.
fn resolve_host_node(bundled: &Path) -> PathBuf {
    for name in ["CODEXHOST_HOST_NODE_PATH", "CODEXHOST_NPM_NODE_PATH"] {
        if let Some(node) = env::var_os(name)
            .map(PathBuf::from)
            .filter(|path| path.is_absolute())
        {
            return node;
        }
    }
    if bundled.is_absolute() {
        return bundled.to_path_buf();
    }
    if let Some(paths) = env::var_os("PATH") {
        for directory in env::split_paths(&paths) {
            let candidate = directory.join(bundled);
            if candidate.is_file() {
                return candidate;
            }
        }
    }
    bundled.to_path_buf()
}

fn stop_all() -> Result<(), Box<dyn Error>> {
    #[cfg(not(target_os = "windows"))]
    let home = PathBuf::from(env::var_os("HOME").ok_or("HOME is unavailable")?);
    let installed = InstalledResources::from_current_executable()?;
    // Source-checkout layouts may only have a relative bundled Node path, so
    // resolve the absolute Node that can stop the running Host.
    let host_runtime = env::var_os("CODEXHOST_HOST_RUNTIME_PATH")
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
        .unwrap_or(installed.host_runtime);
    let node = resolve_host_node(&installed.node);
    let data = data_directory().ok_or("User data directory is unavailable")?;
    let host_arguments = |action: &str| {
        vec![
            action.to_string(),
            "--node".to_string(),
            node.display().to_string(),
            "--host-runtime".to_string(),
            host_runtime.display().to_string(),
            "--data".to_string(),
            data.display().to_string(),
        ]
    };
    let mut failures = Vec::new();
    let mut running = false;
    match desktop_shell::stop(&data) {
        Ok(stopped) => running |= stopped,
        Err(error) => failures.push(format!("Desktop shell: {error}")),
    }
    match desktop_attachment::stop_managed(&data) {
        Ok(stopped) => running |= stopped,
        Err(error) => failures.push(format!("GUI: {error}")),
    }
    let host_running = host_service::current_runtime(&data).is_some();
    running |= host_running;
    if host_running && let Err(error) = host_service::run(&host_arguments("stop")) {
        failures.push(format!("Host: {error}"));
    }
    #[cfg(not(target_os = "windows"))]
    {
        #[cfg(target_os = "macos")]
        match crate::native_harness_broker::stop_installed_brokers(&home, &node, &host_runtime) {
            Ok(stopped) => running |= stopped,
            Err(error) => failures.push(format!("Broker: {error}")),
        }
    }
    if !failures.is_empty() {
        return Err(failures.join("\n").into());
    }
    println!(
        "{}",
        if running {
            "codexhost services stopped"
        } else {
            "No codexhost services are running"
        }
    );
    Ok(())
}

fn status() -> Result<(), Box<dyn Error>> {
    let data = data_directory().ok_or("User data directory is unavailable")?;
    match host_service::current_runtime(&data) {
        Some((_, version)) => println!(
            "Host: running; version {}",
            version.as_deref().unwrap_or("unknown")
        ),
        None => println!("Host: stopped"),
    }
    println!("Autostart: {}", crate::autostart::status_line());
    Ok(())
}

pub fn run(action: &str, arguments: &[String]) -> Result<(), Box<dyn Error>> {
    match action {
        "stop" => {
            if !arguments.is_empty() {
                return Err("stop accepts no arguments".into());
            }
            stop_all()
        }
        "status" => {
            if !arguments.is_empty() {
                return Err("status accepts no arguments".into());
            }
            status()
        }
        _ => Err(format!("unknown services action: {action}").into()),
    }
}
