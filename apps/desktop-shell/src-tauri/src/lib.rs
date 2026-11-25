mod launcher;
mod navigation;
mod readiness;
mod tray;

use std::sync::{Arc, Mutex};

use serde::Serialize;
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Manager, RunEvent, State, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use url::Url;

use launcher::Launcher;
use navigation::{LOADING, Navigation, classify, embedded, open_browser};
use readiness::ShellReady;

const MAIN: &str = "main";

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "lowercase")]
enum Status {
    Starting,
    Error,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PageState {
    locale: String,
    version: &'static str,
    platform: &'static str,
    status: Status,
    #[serde(skip_serializing_if = "Option::is_none")]
    message: Option<String>,
}

enum Page {
    Dormant,
    Loading(Status, Option<String>),
}

struct Shell {
    launcher: Arc<Launcher>,
    page: Mutex<Page>,
    locale: String,
}

fn navigation_for(app: &AppHandle, url: &Url) -> Navigation {
    let _ = app;
    classify(url)
}

fn navigate(app: &AppHandle, url: Url) {
    if let Some(window) = app.get_webview_window(MAIN) {
        if window.navigate(url).is_err() {
            eprintln!("CodexHost: could not navigate the desktop window");
        }
    }
}

fn navigate_loading(app: &AppHandle, status: Status) {
    let mut url = embedded(LOADING);
    url.set_query(Some(match status {
        Status::Starting => "status=starting",
        Status::Error => "status=error",
    }));
    // Reload the bundled page on state changes, so getState works without polling.
    navigate(app, url);
}

#[cfg(target_os = "macos")]
fn apply_macos_dock_icon() {
    use objc2::{AnyThread, MainThreadMarker};
    use objc2_app_kit::{NSApplication, NSImage};
    use objc2_foundation::NSData;

    const DOCK_ICON_PNG: &[u8] = include_bytes!("../icons/dock.png");
    let Some(mtm) = MainThreadMarker::new() else {
        return;
    };
    let data = NSData::with_bytes(DOCK_ICON_PNG);
    if let Some(image) = NSImage::initWithData(NSImage::alloc(), &data) {
        let app = NSApplication::sharedApplication(mtm);
        unsafe {
            app.setApplicationIconImage(Some(&image));
        }
    }
}

fn set_visible(app: &AppHandle, visible: bool) {
    let Some(window) = app.get_webview_window(MAIN) else {
        return;
    };
    if visible {
        #[cfg(target_os = "macos")]
        {
            let _ = app.set_activation_policy(tauri::ActivationPolicy::Regular);
            apply_macos_dock_icon();
        }
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    } else {
        let _ = window.hide();
        #[cfg(target_os = "macos")]
        let _ = app.set_activation_policy(tauri::ActivationPolicy::Accessory);
    }
}

/// Start Codex Desktop directly. On success the shell window hides and only
/// the tray remains; on failure the loading page shows the error.
pub(crate) fn launch_codex_desktop(app: &AppHandle) {
    let shell = app.state::<Shell>();
    if shell.launcher.is_stopping() {
        return;
    }
    *shell.page.lock().unwrap() = Page::Loading(Status::Starting, None);
    let launcher = shell.launcher.clone();
    let app = app.clone();
    std::thread::Builder::new()
        .name("codex-desktop-launch".into())
        .spawn(move || {
            let result = launcher.launch_codex_desktop();
            let worker = app.clone();
            let dispatch = worker.clone();
            let _ = dispatch.run_on_main_thread(move || {
                let shell = worker.state::<Shell>();
                if shell.launcher.is_stopping() {
                    return;
                }
                match result {
                    Ok(()) => {
                        *shell.page.lock().unwrap() = Page::Dormant;
                        set_visible(&worker, false);
                    }
                    Err(message) => {
                        *shell.page.lock().unwrap() =
                            Page::Loading(Status::Error, Some(message));
                        navigate_loading(&worker, Status::Error);
                        set_visible(&worker, true);
                    }
                }
            });
        })
        .expect("spawn Codex Desktop launch thread");
}

async fn launcher_action<T: Send + 'static>(
    launcher: Arc<Launcher>,
    action: impl FnOnce(&Launcher) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || action(&launcher))
        .await
        .map_err(|error| format!("CodexHost launcher task failed: {error}"))?
}

#[tauri::command]
async fn get_state(shell: State<'_, Shell>) -> Result<PageState, String> {
    let (status, message) = match &*shell.page.lock().unwrap() {
        Page::Loading(status, message) => (*status, message.clone()),
        Page::Dormant => (Status::Starting, None),
    };
    Ok(PageState {
        locale: shell.locale.clone(),
        version: env!("CARGO_PKG_VERSION"),
        platform: std::env::consts::OS,
        status,
        message,
    })
}

#[tauri::command]
fn retry(app: AppHandle, shell: State<'_, Shell>) {
    if matches!(*shell.page.lock().unwrap(), Page::Loading(Status::Error, _)) {
        launch_codex_desktop(&app);
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct WindowChromeState {
    maximized: bool,
    fullscreen: bool,
}

#[tauri::command]
fn window_start_dragging(window: tauri::WebviewWindow) -> Result<(), String> {
    window.start_dragging().map_err(|error| error.to_string())
}

#[tauri::command]
fn window_minimize(window: tauri::WebviewWindow) -> Result<(), String> {
    window.minimize().map_err(|error| error.to_string())
}

#[tauri::command]
fn window_toggle_maximize(window: tauri::WebviewWindow) -> Result<bool, String> {
    if window.is_maximized().unwrap_or(false) {
        window.unmaximize().map_err(|error| error.to_string())?;
        Ok(false)
    } else {
        window.maximize().map_err(|error| error.to_string())?;
        Ok(true)
    }
}

#[tauri::command]
fn window_close(window: tauri::WebviewWindow) -> Result<(), String> {
    window.close().map_err(|error| error.to_string())
}

#[tauri::command]
fn window_chrome_state(window: tauri::WebviewWindow) -> WindowChromeState {
    WindowChromeState {
        maximized: window.is_maximized().unwrap_or(false),
        fullscreen: window.is_fullscreen().unwrap_or(false),
    }
}

pub fn run() -> Result<(), Box<dyn std::error::Error>> {
    let options = launcher::Options::from_env()?;
    let launcher = Arc::new(Launcher::new(&std::env::current_exe()?, options.data_dir));
    let locale = sys_locale::get_locale().unwrap_or_else(|| "en".into());
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _| {
            let handle = app.clone();
            let _ = app.run_on_main_thread(move || {
                launch_codex_desktop(&handle);
            });
        }))
        .plugin(tauri_plugin_dialog::init())
        .manage(Shell {
            launcher: launcher.clone(),
            page: Mutex::new(Page::Loading(Status::Starting, None)),
            locale: locale.clone(),
        })
        .invoke_handler(tauri::generate_handler![
            get_state,
            retry,
            window_start_dragging,
            window_minimize,
            window_toggle_maximize,
            window_close,
            window_chrome_state
        ])
        .on_window_event(|window, event| {
            if window.label() == MAIN {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    set_visible(window.app_handle(), false);
                }
            }
        })
        .setup(move |app| {
            #[cfg(target_os = "macos")]
            {
                app.set_activation_policy(tauri::ActivationPolicy::Accessory);
                apply_macos_dock_icon();
            }
            let app_handle = app.handle().clone();
            let popup_app = app_handle.clone();
            let navigation_app = app_handle.clone();
            let builder = WebviewWindowBuilder::new(
                app,
                MAIN,
                WebviewUrl::App(LOADING.trim_start_matches('/').into()),
            )
            .title("CodexHost")
            .inner_size(1140.0, 800.0)
            .min_inner_size(400.0, 320.0)
            .visible(false)
            .initialization_script(navigation::initialization_script());
            #[cfg(target_os = "windows")]
            let builder = builder.decorations(false).shadow(true);
            #[cfg(target_os = "macos")]
            let builder = builder
                .title_bar_style(tauri::TitleBarStyle::Overlay)
                .hidden_title(true);
            builder
                .on_navigation(move |url| match navigation_for(&navigation_app, url) {
                    Navigation::Embedded => true,
                    Navigation::Browser => {
                        open_browser(url);
                        false
                    }
                    Navigation::Block => false,
                })
                .on_new_window(move |url, _features| {
                    match navigation_for(&popup_app, &url) {
                        Navigation::Browser => open_browser(&url),
                        Navigation::Embedded => (),
                        Navigation::Block => (),
                    }
                    NewWindowResponse::Deny
                })
                .build()?;
            tray::install(&app_handle, &locale)?;
            let ready = ShellReady::publish(&launcher.data_dir)?;
            app.manage(ready);
            launch_codex_desktop(&app_handle);
            Ok(())
        })
        .build(tauri::generate_context!())?;
    app.run(|app, event| match event {
        RunEvent::Exit => {
            if let Some(ready) = app.try_state::<ShellReady>() {
                ready.remove_if_owned();
            }
        }
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } => launch_codex_desktop(app),
        _ => (),
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{Page, Status};

    #[test]
    fn dormant_page_is_not_a_loading_state() {
        assert!(!matches!(Page::Dormant, Page::Loading(Status::Error, _)));
        assert!(matches!(
            Page::Loading(Status::Error, Some("err".into())),
            Page::Loading(Status::Error, _)
        ));
    }
}
