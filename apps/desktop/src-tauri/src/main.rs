#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod activity;

use std::collections::VecDeque;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use serde::{Deserialize, Serialize};
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, PhysicalPosition, Position, State,
    WindowEvent,
};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

const COMPANION_VERSION: &str = env!("CARGO_PKG_VERSION");
const MAX_OFFLINE_QUEUE: usize = 30;
const IDLE_THRESHOLD_SECS: u64 = 60;

fn default_api_url() -> String {
    "http://localhost:4000".into()
}
fn default_ghost_opacity() -> u8 {
    10
}
fn default_ghost_delay() -> u64 {
    4
}
fn default_edge_margin() -> i32 {
    14
}
fn default_theme() -> String {
    "system".into()
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(default)]
struct CompanionConfig {
    api_url: String,
    web_url: String,
    device_token: String,
    user_id: String,
    device_name: String,
    active_session_id: Option<String>,
    active_task_id: Option<String>,
    presentation_hidden: bool,
    always_on_top: bool,
    preferred_x: Option<i32>,
    preferred_y: Option<i32>,
    preferred_monitor: Option<String>,
    ghost_opacity_pct: u8,
    auto_ghost_enabled: bool,
    auto_ghost_delay_sec: u64,
    auto_collapse_delay_sec: u64,
    magnetic_snap: bool,
    edge_margin_px: i32,
    theme_mode: String,
    launch_at_startup: bool,
    onboarding_completed: bool,
    last_version: String,
}

impl Default for CompanionConfig {
    fn default() -> Self {
        Self {
            api_url: default_api_url(),
            web_url: String::new(),
            device_token: String::new(),
            user_id: String::new(),
            device_name: String::new(),
            active_session_id: None,
            active_task_id: None,
            presentation_hidden: false,
            always_on_top: true,
            preferred_x: None,
            preferred_y: None,
            preferred_monitor: None,
            ghost_opacity_pct: default_ghost_opacity(),
            auto_ghost_enabled: true,
            auto_ghost_delay_sec: default_ghost_delay(),
            auto_collapse_delay_sec: 17,
            magnetic_snap: true,
            edge_margin_px: default_edge_margin(),
            theme_mode: default_theme(),
            launch_at_startup: false,
            onboarding_completed: false,
            last_version: String::new(),
        }
    }
}

#[derive(Clone, Serialize, Deserialize)]
struct ShortcutStatus {
    id: String,
    keys: String,
    label: String,
    registered: bool,
    error: Option<String>,
}

#[derive(Clone, Serialize, Deserialize)]
struct CompanionPreferences {
    ghost_opacity_pct: u8,
    auto_ghost_enabled: bool,
    auto_ghost_delay_sec: u64,
    auto_collapse_delay_sec: u64,
    magnetic_snap: bool,
    edge_margin_px: i32,
    theme_mode: String,
    always_on_top: bool,
    launch_at_startup: bool,
    onboarding_completed: bool,
}

#[derive(Clone, Serialize, Deserialize)]
struct CompanionStatePayload {
    version: String,
    paired: bool,
    api_url: String,
    web_url: String,
    device_name: String,
    user_id: String,
    active_session_id: Option<String>,
    active_task_id: Option<String>,
    ghost_active: bool,
    hidden: bool,
    preferences: CompanionPreferences,
    shortcuts: Vec<ShortcutStatus>,
}

struct SharedState {
    config: Arc<Mutex<CompanionConfig>>,
    config_path: PathBuf,
    notify_sync: Arc<tokio::sync::Notify>,
    ghost_active: Arc<AtomicBool>,
    shortcuts: Arc<Mutex<Vec<ShortcutStatus>>>,
    last_mode: Arc<Mutex<String>>,
    monitor: Mutex<Option<tauri::window::Monitor>>,
    dragging: AtomicBool,
    tray_handles: Mutex<Option<TrayMenuHandles>>,
}

struct TrayMenuHandles {
    status_item: MenuItem<tauri::Wry>,
    task_item: MenuItem<tauri::Wry>,
    toggle_task_item: MenuItem<tauri::Wry>,
    ghost_item: MenuItem<tauri::Wry>,
    startup_item: MenuItem<tauri::Wry>,
}

impl SharedState {
    fn save(&self) {
        if let Ok(cfg) = self.config.lock() {
            if let Some(parent) = self.config_path.parent() {
                let _ = std::fs::create_dir_all(parent);
            }
            if let Ok(raw) = serde_json::to_string_pretty(&*cfg) {
                let _ = std::fs::write(&self.config_path, raw);
            }
        }
    }
}

fn load_persisted_config(path: &PathBuf) -> CompanionConfig {
    let mut cfg = if let Ok(raw) = std::fs::read_to_string(path) {
        let clean = raw.trim_start_matches('\u{feff}');
        serde_json::from_str::<CompanionConfig>(clean).unwrap_or_default()
    } else {
        CompanionConfig::default()
    };
    if cfg.api_url.trim().is_empty() {
        cfg.api_url = default_api_url();
    }
    cfg.ghost_opacity_pct = cfg.ghost_opacity_pct.min(30);
    cfg.auto_ghost_delay_sec = cfg.auto_ghost_delay_sec.clamp(2, 30);
    cfg.edge_margin_px = cfg.edge_margin_px.clamp(4, 48);
    if !cfg.device_token.is_empty() {
        cfg.onboarding_completed = true;
    }
    cfg
}

fn derive_web_url(api_url: &str, explicit_web_url: &str) -> String {
    let trimmed_web = explicit_web_url.trim().trim_end_matches('/');
    if !trimmed_web.is_empty() {
        return trimmed_web.to_string();
    }
    let clean = api_url.trim().trim_end_matches('/');
    if clean.ends_with(":4000") {
        format!("{}:3000", &clean[..clean.len() - 5])
    } else if clean.is_empty() {
        "http://localhost:3000".into()
    } else {
        clean.to_string()
    }
}

fn is_safe_http_url(url: &str) -> bool {
    let lower = url.trim().to_ascii_lowercase();
    (lower.starts_with("http://") || lower.starts_with("https://"))
        && !lower.contains('\n')
        && !lower.contains('\r')
        && !lower.contains('"')
}

fn unix_now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn unix_to_iso(secs: i64) -> String {
    let days = secs.div_euclid(86400);
    let rem = secs.rem_euclid(86400);
    let z = days + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = mp + if mp < 10 { 3 } else { -9 };
    let yr = y + if m <= 2 { 1 } else { 0 };
    let h = rem / 3600;
    let min = (rem % 3600) / 60;
    let s = rem % 60;
    format!("{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.000Z", yr, m, d, h, min, s)
}

fn compute_anchored_position(
    old_x: i32,
    old_y: i32,
    old_w: i32,
    old_h: i32,
    new_w: i32,
    new_h: i32,
    m_x: i32,
    m_y: i32,
    m_w: i32,
    m_h: i32,
    margin: i32,
) -> (i32, i32) {
    let center_x = old_x + old_w / 2;
    let center_y = old_y + old_h / 2;
    let m_mid_x = m_x + m_w / 2;
    let m_mid_y = m_y + m_h / 2;

    // Anchor right edge when in right half so expansion opens left; anchor bottom edge when in bottom half
    let desired_x = if center_x > m_mid_x {
        (old_x + old_w) - new_w
    } else {
        old_x
    };
    let desired_y = if center_y > m_mid_y {
        (old_y + old_h) - new_h
    } else {
        old_y
    };

    let min_x = m_x + margin;
    let min_y = m_y + margin;
    let max_x = (m_x + m_w - new_w - margin).max(min_x);
    let max_y = (m_y + m_h - new_h - margin).max(min_y);

    (desired_x.clamp(min_x, max_x), desired_y.clamp(min_y, max_y))
}

fn physical_pixels(logical: f64, scale: f64) -> i32 {
    (logical * scale).round() as i32
}

#[derive(Default)]
struct DockedEdges {
    horizontal: i32,
    vertical: i32,
}

impl DockedEdges {
    fn capture(win: &tauri::WebviewWindow, monitor: &tauri::window::Monitor, margin: i32) -> Option<(String, Self)> {
        let margin = physical_pixels(f64::from(margin), monitor.scale_factor());
        let work = monitor.work_area();
        let pos = win.outer_position().ok()?;
        let size = win.outer_size().ok()?;
        let docked_side = |start_gap: i32, end_gap: i32| {
            if (start_gap - margin).abs() <= 1 {
                -1
            } else if (end_gap - margin).abs() <= 1 {
                1
            } else {
                0
            }
        };
        let edges = Self {
            horizontal: docked_side(pos.x - work.position.x,
                work.position.x + work.size.width as i32 - pos.x - size.width as i32),
            vertical: docked_side(pos.y - work.position.y,
                work.position.y + work.size.height as i32 - pos.y - size.height as i32),
        };
        Some((monitor.name()?.to_string(), edges))
    }
}

fn apply_mode_size_and_anchor(
    win: &tauri::WebviewWindow,
    mode: &str,
    margin: i32,
) -> Result<(), String> {
    apply_mode_geometry(win, mode, margin, None)
}

fn apply_mode_geometry(
    win: &tauri::WebviewWindow,
    mode: &str,
    margin: i32,
    dock: Option<(String, DockedEdges)>,
) -> Result<(), String> {
    let (logical_w, logical_h, radius): (f64, f64, f64) = match mode {
        "ghost" => (48.0, 8.0, 4.0),
        "collapsed" => (148.0, 38.0, 19.0),
        "hover" => (280.0, 54.0, 27.0),
        "expanded" | "completed" => (340.0, 220.0, 23.0),
        "pair" | "onboarding" => (328.0, 254.0, 22.0),
        "tasks" => (328.0, 272.0, 22.0),
        "settings" => (328.0, 296.0, 22.0),
        "menu" => (228.0, 346.0, 16.0),
        _ => return Err("Unknown Focus Island stage".into()),
    };
    let old_pos = win.outer_position().map_err(|error| error.to_string())?;
    let old_size = win.outer_size().map_err(|error| error.to_string())?;
    let monitor = win.current_monitor().ok().flatten().or_else(|| win.primary_monitor().ok().flatten())
        .ok_or_else(|| "No monitor available".to_string())?;
    let scale = monitor.scale_factor();
    let work = monitor.work_area();
    let margin = (f64::from(margin) * scale).round() as i32;
    let width = physical_pixels(logical_w, scale).min((work.size.width as i32 - margin * 2).max(1));
    let height = physical_pixels(logical_h, scale).min((work.size.height as i32 - margin * 2).max(1));
    let (mut x, mut y) = compute_anchored_position(old_pos.x, old_pos.y, old_size.width as i32, old_size.height as i32,
        width, height, work.position.x, work.position.y, work.size.width as i32, work.size.height as i32, margin);
    if let Some((display, edges)) = dock {
        if monitor.name().map(String::as_str) == Some(display.as_str()) {
            x = match edges.horizontal {
                -1 => work.position.x + margin,
                1 => (work.position.x + work.size.width as i32 - width - margin).max(work.position.x + margin),
                _ => x,
            };
            y = match edges.vertical {
                -1 => work.position.y + margin,
                1 => (work.position.y + work.size.height as i32 - height - margin).max(work.position.y + margin),
                _ => y,
            };
        }
    }
    #[cfg(target_os = "windows")]
    {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::Graphics::Gdi::{CreateRoundRectRgn, DeleteObject, SetWindowRgn, HGDIOBJ};
        use windows::Win32::UI::WindowsAndMessaging::{SetWindowPos, SWP_NOACTIVATE, SWP_NOZORDER};
        let hwnd = HWND(win.hwnd().map_err(|error| error.to_string())?.0);
        unsafe {
            SetWindowPos(hwnd, HWND::default(), x, y, width, height, SWP_NOACTIVATE | SWP_NOZORDER)
                .map_err(|error| error.to_string())?;
            let diameter = (radius * scale * 2.0).round() as i32;
            let region = CreateRoundRectRgn(0, 0, width + 1, height + 1, diameter, diameter);
            if SetWindowRgn(hwnd, region, true) == 0 {
                let _ = DeleteObject(HGDIOBJ(region.0));
                return Err("Could not apply the native island shape".into());
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = radius;
        win.set_size(tauri::Size::Physical(tauri::PhysicalSize { width: width as u32, height: height as u32 })).map_err(|error| error.to_string())?;
        win.set_position(Position::Physical(PhysicalPosition { x, y })).map_err(|error| error.to_string())?;
    }
    Ok(())
}

fn resize_current_stage(win: &tauri::WebviewWindow, state: &SharedState, dock: Option<(String, DockedEdges)>) {
    let mode = state.last_mode.lock().map(|s| s.clone()).unwrap_or_else(|_| "collapsed".into());
    let margin = state.config.lock().map(|config| config.edge_margin_px).unwrap_or_else(|_| default_edge_margin());
    if let Err(error) = apply_mode_geometry(win, &mode, margin, dock) {
        eprintln!("Could not resize Focus Island: {error}");
    }
    if let (Ok(mut stored_monitor), Ok(Some(monitor))) = (state.monitor.lock(), win.current_monitor()) {
        *stored_monitor = Some(monitor);
    }
}

fn snap_to_monitor_bounds(win: &tauri::WebviewWindow, margin: i32, magnetic: bool) {
    let monitor = win
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| win.primary_monitor().ok().flatten());
    let Some(monitor) = monitor else { return };

    let Ok(pos) = win.outer_position() else { return };
    let Ok(size) = win.outer_size() else { return };
    let work = monitor.work_area();
    let m_pos = &work.position;
    let m_size = &work.size;
    let margin = (f64::from(margin) * monitor.scale_factor()).round() as i32;

    let min_x = m_pos.x + margin;
    let min_y = m_pos.y + margin;
    let max_x = (m_pos.x + (m_size.width as i32) - (size.width as i32) - margin).max(min_x);
    let max_y = (m_pos.y + (m_size.height as i32) - (size.height as i32) - margin).max(min_y);

    let mut nx = pos.x.clamp(min_x, max_x);
    let mut ny = pos.y.clamp(min_y, max_y);

    if magnetic {
        let snap_px = (26.0 * monitor.scale_factor()).round() as i32;
        if (nx - min_x).abs() < snap_px {
            nx = min_x;
        } else if (max_x - nx).abs() < snap_px {
            nx = max_x;
        }
        if (ny - min_y).abs() < snap_px {
            ny = min_y;
        } else if (max_y - ny).abs() < snap_px {
            ny = max_y;
        }
    }

    let _ = win.set_position(Position::Physical(PhysicalPosition { x: nx, y: ny }));
}

fn position_default_top_right(win: &tauri::WebviewWindow, margin: i32) {
    let Ok(Some(primary)) = win.primary_monitor() else {
        return;
    };
    let Ok(size) = win.outer_size() else { return };
    let work = primary.work_area();
    let margin = (f64::from(margin) * primary.scale_factor()).round() as i32;
    let x = (work.position.x + work.size.width as i32 - size.width as i32 - margin).max(work.position.x + margin);
    let y = work.position.y + margin;
    let _ = win.set_position(Position::Physical(PhysicalPosition { x, y }));
}

fn build_state_payload(shared: &SharedState) -> CompanionStatePayload {
    let cfg = shared.config.lock().map(|c| c.clone()).unwrap_or_default();
    let shortcuts = shared.shortcuts.lock().map(|s| s.clone()).unwrap_or_default();
    let web_url = derive_web_url(&cfg.api_url, &cfg.web_url);
    CompanionStatePayload {
        version: COMPANION_VERSION.to_string(),
        paired: !cfg.device_token.is_empty() && !cfg.api_url.is_empty(),
        api_url: if cfg.api_url.is_empty() {
            default_api_url()
        } else {
            cfg.api_url
        },
        web_url,
        device_name: cfg.device_name,
        user_id: cfg.user_id,
        active_session_id: cfg.active_session_id,
        active_task_id: cfg.active_task_id,
        ghost_active: shared.ghost_active.load(Ordering::SeqCst),
        hidden: cfg.presentation_hidden,
        preferences: CompanionPreferences {
            ghost_opacity_pct: cfg.ghost_opacity_pct,
            auto_ghost_enabled: cfg.auto_ghost_enabled,
            auto_ghost_delay_sec: cfg.auto_ghost_delay_sec,
            auto_collapse_delay_sec: cfg.auto_collapse_delay_sec,
            magnetic_snap: cfg.magnetic_snap,
            edge_margin_px: cfg.edge_margin_px,
            theme_mode: cfg.theme_mode,
            always_on_top: cfg.always_on_top,
            launch_at_startup: cfg.launch_at_startup,
            onboarding_completed: cfg.onboarding_completed,
        },
        shortcuts,
    }
}

fn apply_ghost_internal(app: &AppHandle, shared: &SharedState, enabled: bool) -> Result<(), String> {
    transition_ghost(app, shared, enabled, if enabled { "ghost" } else { "collapsed" }, true)
}

fn transition_ghost(app: &AppHandle, shared: &SharedState, enabled: bool, mode: &str, notify: bool) -> Result<(), String> {
    let was_ghost = shared.ghost_active.load(Ordering::SeqCst);
    if was_ghost == enabled { return Ok(()); }
    let margin = shared.config.lock().map(|config| config.edge_margin_px).unwrap_or_else(|_| default_edge_margin());
    if let Some(win) = app.get_webview_window("island") {
        if enabled {
            win.set_ignore_cursor_events(true).map_err(|error| error.to_string())?;
        }
        if let Err(error) = apply_mode_size_and_anchor(&win, mode, margin) {
            if enabled { let _ = win.set_ignore_cursor_events(false); }
            return Err(error);
        }
        if !enabled { win.set_ignore_cursor_events(false).map_err(|error| error.to_string())?; }
        shared.ghost_active.store(enabled, Ordering::SeqCst);
        if let Ok(mut last_mode) = shared.last_mode.lock() {
            *last_mode = mode.into();
        }
        if !enabled {
            if let Ok(mut cfg) = shared.config.lock() {
                cfg.presentation_hidden = false;
            }
        }
    }
    if let Ok(guard) = shared.tray_handles.lock() {
        if let Some(h) = guard.as_ref() {
            let _ = h.ghost_item.set_text(if enabled {
                "Disable Ghost mode"
            } else {
                "Enable Ghost mode"
            });
        }
    }
    if notify {
        let _ = app.emit("ghost-mode-changed", serde_json::json!({ "enabled": enabled }));
    }
    Ok(())
}

fn set_windows_autostart(enabled: bool) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let run_key = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
        let value_name = "CadenceFocusIsland";
        let mut cmd = std::process::Command::new("reg");
        cmd.creation_flags(CREATE_NO_WINDOW);
        if enabled {
            let exe = std::env::current_exe().map_err(|e| e.to_string())?;
            let val = format!("\"{}\"", exe.display());
            cmd.args(["add", run_key, "/v", value_name, "/t", "REG_SZ", "/d", &val, "/f"]);
        } else {
            cmd.args(["delete", run_key, "/v", value_name, "/f"]);
        }
        let output = cmd.output().map_err(|e| e.to_string())?;
        if enabled && !output.status.success() {
            return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
        }
        return Ok(());
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = enabled;
        Ok(())
    }
}

fn open_url_in_browser(url: &str) -> Result<(), String> {
    if !is_safe_http_url(url) {
        return Err("Refusing to open non-HTTP URL".into());
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        std::process::Command::new("cmd")
            .args(["/C", "start", "", url])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| e.to_string())?;
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(url)
            .spawn()
            .map_err(|e| e.to_string())?;
        return Ok(());
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        let _ = url;
        Err("Unsupported platform for browser launch".into())
    }
}

fn update_tray_summary(
    shared: &SharedState,
    status_line: &str,
    task_line: &str,
    toggle_label: &str,
    toggle_enabled: bool,
) {
    if let Ok(guard) = shared.tray_handles.lock() {
        if let Some(h) = guard.as_ref() {
            let _ = h.status_item.set_text(status_line);
            let _ = h.task_item.set_text(task_line);
            let _ = h.toggle_task_item.set_text(toggle_label);
            let _ = h.toggle_task_item.set_enabled(toggle_enabled);
        }
    }
}

#[tauri::command]
fn set_island_mode(app: AppHandle, state: State<SharedState>, mode: String) -> Result<(), String> {
    let win = app
        .get_webview_window("island")
        .ok_or_else(|| "Island window missing".to_string())?;
    let margin = state
        .config
        .lock()
        .map(|c| c.edge_margin_px)
        .unwrap_or_else(|_| default_edge_margin());

    if mode == "ghost" || state.ghost_active.load(Ordering::SeqCst) {
        return transition_ghost(&app, &state, mode == "ghost", &mode, false);
    }

    apply_mode_size_and_anchor(&win, &mode, margin)?;
    if let Ok(mut last_mode) = state.last_mode.lock() {
        *last_mode = mode;
    }
    Ok(())
}

#[tauri::command]
fn set_ghost_mode(app: AppHandle, state: State<SharedState>, enabled: bool) -> Result<bool, String> {
    apply_ghost_internal(&app, &state, enabled)?;
    Ok(enabled)
}

#[tauri::command]
fn set_click_through(app: AppHandle, state: State<SharedState>, enabled: bool) -> Result<(), String> {
    apply_ghost_internal(&app, &state, enabled)
}

#[tauri::command]
fn set_always_on_top(app: AppHandle, state: State<SharedState>, enabled: bool) -> Result<(), String> {
    if let Ok(mut cfg) = state.config.lock() {
        cfg.always_on_top = enabled;
    }
    state.save();
    if let Some(win) = app.get_webview_window("island") {
        win.set_always_on_top(enabled).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn set_presentation_mode(
    app: AppHandle,
    state: State<SharedState>,
    hidden: bool,
) -> Result<(), String> {
    if let Ok(mut cfg) = state.config.lock() {
        cfg.presentation_hidden = hidden;
    }
    state.save();
    if let Some(win) = app.get_webview_window("island") {
        if hidden {
            let _ = win.hide();
        } else {
            let _ = apply_ghost_internal(&app, &state, false);
            let _ = win.show();
            let _ = win.set_focus();
        }
    }
    let _ = app.emit("companion-state", build_state_payload(&state));
    Ok(())
}

#[tauri::command]
fn get_companion_state(state: State<SharedState>) -> CompanionStatePayload {
    build_state_payload(&state)
}

#[tauri::command]
fn save_preferences(
    app: AppHandle,
    state: State<SharedState>,
    ghost_opacity_pct: Option<u8>,
    auto_ghost_enabled: Option<bool>,
    auto_ghost_delay_sec: Option<u64>,
    auto_collapse_delay_sec: Option<u64>,
    magnetic_snap: Option<bool>,
    edge_margin_px: Option<i32>,
    theme_mode: Option<String>,
    always_on_top: Option<bool>,
    launch_at_startup: Option<bool>,
    onboarding_completed: Option<bool>,
    web_url: Option<String>,
) -> Result<CompanionStatePayload, String> {
    let mut autostart_change: Option<bool> = None;
    let mut on_top_change: Option<bool> = None;

    if let Ok(mut cfg) = state.config.lock() {
        if let Some(v) = ghost_opacity_pct {
            cfg.ghost_opacity_pct = v.min(30);
        }
        if let Some(v) = auto_ghost_enabled {
            cfg.auto_ghost_enabled = v;
        }
        if let Some(v) = auto_ghost_delay_sec {
            cfg.auto_ghost_delay_sec = v.clamp(2, 30);
        }
        if let Some(v) = auto_collapse_delay_sec {
            cfg.auto_collapse_delay_sec = v.clamp(5, 120);
        }
        if let Some(v) = magnetic_snap {
            cfg.magnetic_snap = v;
        }
        if let Some(v) = edge_margin_px {
            cfg.edge_margin_px = v.clamp(4, 48);
        }
        if let Some(v) = theme_mode {
            if matches!(v.as_str(), "system" | "light" | "dark") {
                cfg.theme_mode = v;
            }
        }
        if let Some(v) = always_on_top {
            cfg.always_on_top = v;
            on_top_change = Some(v);
        }
        if let Some(v) = launch_at_startup {
            autostart_change = Some(v);
        }
        if let Some(v) = onboarding_completed {
            cfg.onboarding_completed = v;
        }
        if let Some(v) = web_url {
            if v.trim().is_empty() || is_safe_http_url(&v) {
                cfg.web_url = v.trim().trim_end_matches('/').to_string();
            }
        }
    }

    if let Some(v) = autostart_change {
        set_windows_autostart(v)?;
        if let Ok(mut cfg) = state.config.lock() {
            cfg.launch_at_startup = v;
        }
        if let Ok(guard) = state.tray_handles.lock() {
            if let Some(h) = guard.as_ref() {
                let _ = h.startup_item.set_text(if v {
                    "Launch at startup: On"
                } else {
                    "Launch at startup: Off"
                });
            }
        }
    }
    if let Some(v) = on_top_change {
        if let Some(win) = app.get_webview_window("island") {
            let _ = win.set_always_on_top(v);
        }
    }

    state.save();
    let payload = build_state_payload(&state);
    let _ = app.emit("companion-state", &payload);
    Ok(payload)
}

#[tauri::command]
fn start_dragging_window(app: AppHandle, state: State<SharedState>) -> Result<(), String> {
    let win = app
        .get_webview_window("island")
        .ok_or_else(|| "Island window missing".to_string())?;
    state.dragging.store(true, Ordering::SeqCst);
    if let Err(error) = win.start_dragging() {
        state.dragging.store(false, Ordering::SeqCst);
        return Err(error.to_string());
    }
    #[cfg(not(target_os = "windows"))]
    state.dragging.store(false, Ordering::SeqCst);
    #[cfg(target_os = "windows")]
    std::thread::spawn(move || {
        use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON};
        while unsafe { GetAsyncKeyState(VK_LBUTTON.0 as i32) } < 0 {
            std::thread::sleep(Duration::from_millis(30));
        }
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            if let Some(state) = handle.try_state::<SharedState>() {
                state.dragging.store(false, Ordering::SeqCst);
                if let Some(island) = handle.get_webview_window("island") {
                    resize_current_stage(&island, &state, None);
                }
                snap_window_to_edges(handle.clone(), state);
            }
        });
    });
    Ok(())
}

#[tauri::command]
fn reset_window_position(app: AppHandle, state: State<SharedState>) -> Result<(), String> {
    let margin = state
        .config
        .lock()
        .map(|c| c.edge_margin_px)
        .unwrap_or_else(|_| default_edge_margin());
    let win = app
        .get_webview_window("island")
        .ok_or_else(|| "Island window missing".to_string())?;
    let _ = apply_ghost_internal(&app, &state, false);
    let _ = win.show();
    position_default_top_right(&win, margin);
    if let Ok(pos) = win.outer_position() {
        if let Ok(mut cfg) = state.config.lock() {
            cfg.preferred_x = Some(pos.x);
            cfg.preferred_y = Some(pos.y);
            cfg.presentation_hidden = false;
        }
        state.save();
    }
    Ok(())
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    open_url_in_browser(&url)
}

#[tauri::command]
fn quit_island(app: AppHandle) { app.exit(0); }

#[tauri::command]
fn trigger_sync_now(state: State<SharedState>) {
    state.notify_sync.notify_one();
}

#[derive(Deserialize)]
struct PairApiResponse {
    #[serde(rename = "deviceToken")]
    device_token: String,
    #[serde(rename = "userId")]
    user_id: String,
    device: PairApiDevice,
}

#[derive(Deserialize)]
struct PairApiDevice {
    #[serde(rename = "deviceName")]
    device_name: String,
}

#[tauri::command]
async fn pair_device(
    app: AppHandle,
    state: State<'_, SharedState>,
    api_url: String,
    code: String,
    device_name: Option<String>,
) -> Result<CompanionStatePayload, String> {
    let clean_url = api_url.trim().trim_end_matches('/').to_string();
    let clean_code = code.trim().to_uppercase();
    if !is_safe_http_url(&clean_url) {
        return Err("Enter a valid http:// or https:// Cadence server URL.".into());
    }
    if clean_code.len() < 4 {
        return Err("Enter the 6-character pairing code from Cadence Settings.".into());
    }

    let host_label = device_name
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| {
            let pc = std::env::var("COMPUTERNAME").unwrap_or_else(|_| "Windows PC".into());
            format!("Cadence Focus Island ({})", pc)
        });

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(8))
        .build()
        .map_err(|e| e.to_string())?;
    let res = client
        .post(format!("{}/api/auth/pair", clean_url))
        .header("X-Companion-Version", COMPANION_VERSION)
        .json(&serde_json::json!({
            "code": clean_code,
            "deviceType": "tray",
            "deviceName": host_label,
            "companionVersion": COMPANION_VERSION,
        }))
        .send()
        .await
        .map_err(|e| format!("Could not reach {}: {}", clean_url, e))?;

    if !res.status().is_success() {
        let status = res.status();
        let text = res.text().await.unwrap_or_default();
        if text.contains("INVALID_OR_EXPIRED_PAIRING_CODE") {
            return Err("That pairing code is invalid or expired. Generate a fresh code in Cadence Settings.".into());
        }
        return Err(format!("Pairing rejected ({}): {}", status.as_u16(), text));
    }

    let parsed: PairApiResponse = res
        .json()
        .await
        .map_err(|e| format!("Invalid server response: {}", e))?;

    if let Ok(mut cfg) = state.config.lock() {
        cfg.api_url = clean_url;
        cfg.device_token = parsed.device_token;
        cfg.user_id = parsed.user_id;
        cfg.device_name = parsed.device.device_name;
        cfg.active_session_id = None;
        cfg.active_task_id = None;
        cfg.onboarding_completed = true;
        cfg.last_version = COMPANION_VERSION.to_string();
    }
    state.save();
    state.notify_sync.notify_one();

    let payload = build_state_payload(&state);
    let _ = app.emit("companion-state", &payload);
    Ok(payload)
}

#[tauri::command]
async fn unpair_device(
    app: AppHandle,
    state: State<'_, SharedState>,
) -> Result<CompanionStatePayload, String> {
    let (api_url, device_token) = state.config.lock()
        .map(|config| (config.api_url.clone(), config.device_token.clone()))
        .map_err(|_| "Could not read companion settings.".to_string())?;
    if !device_token.is_empty() {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(8))
            .build()
            .map_err(|error| error.to_string())?;
        let response = client.delete(format!("{}/api/auth/device", api_url))
            .header("X-Device-Token", device_token)
            .send().await
            .map_err(|_| "Could not reach Cadence. Reconnect and retry disconnecting.".to_string())?;
        if !response.status().is_success() && response.status() != reqwest::StatusCode::UNAUTHORIZED {
            return Err(format!("Cadence could not disconnect this device ({}).", response.status()));
        }
    }
    if let Ok(mut cfg) = state.config.lock() {
        cfg.device_token.clear();
        cfg.user_id.clear();
        cfg.device_name.clear();
        cfg.active_session_id = None;
        cfg.active_task_id = None;
    }
    state.save();
    update_tray_summary(&state, "Status: Not paired", "Task: None", "Start task", false);
    let payload = build_state_payload(&state);
    let _ = app.emit("companion-state", &payload);
    Ok(payload)
}

#[derive(Serialize)]
struct FocusWaitingRoom {
    id: String,
    label: String,
    compact_label: String,
    status: String,
    started_at: Option<String>,
    is_host: bool,
    ready: usize,
    invite_status: String,
    avatars: Vec<String>,
}

#[tauri::command]
async fn read_focus_waiting_room(state: State<'_, SharedState>) -> Result<Option<FocusWaitingRoom>, String> {
    let cfg = state.config.lock().map_err(|_| "State lock failed".to_string())?.clone();
    if cfg.device_token.is_empty() { return Ok(None); }
    let client = reqwest::Client::builder().timeout(Duration::from_secs(4)).build().map_err(|error| error.to_string())?;
    let response = client.get(format!("{}/api/focus-together", cfg.api_url.trim_end_matches('/')))
        .header("X-Device-Token", &cfg.device_token).send().await.map_err(|error| error.to_string())?;
    if !response.status().is_success() { return Err("Could not refresh Focus Together.".into()); }
    let body: serde_json::Value = response.json().await.map_err(|error| error.to_string())?;
    let label = body["sessions"].as_array().and_then(|rooms| rooms.iter().find_map(|room| {
        let status = room["status"].as_str()?;
        if !matches!(status, "waiting" | "ready" | "countdown" | "active") { return None; }
        let people = room["participants"].as_array()?;
        let own = people.iter().find(|person| person["userId"].as_str() == Some(cfg.user_id.as_str()))?;
        let invite = own["inviteStatus"].as_str()?;
        if !matches!(invite, "invited" | "accepted") { return None; }
        let ready = people.iter().filter(|person| person["inviteStatus"] == "accepted").count();
        let detail = if status == "active" {
            if invite == "invited" { "Session in progress".to_string() } else { "Focusing together".to_string() }
        } else if status == "countdown" { "Starting together".to_string() }
        else { format!("{}/{} ready", ready, people.len()) };
        Some(FocusWaitingRoom {
            id: room["id"].as_str()?.to_string(),
            label: format!("Focus Together · {}", detail),
            compact_label: if status == "active" { "Together".to_string() }
                else if status == "countdown" { "Starting…".to_string() }
                else { detail },
            status: status.into(),
            started_at: room["startedAt"].as_str().map(ToOwned::to_owned).filter(|_| status == "active"),
            is_host: room["hostUserId"].as_str() == Some(cfg.user_id.as_str()),
            ready,
            invite_status: invite.into(),
            avatars: people.iter().filter_map(|person| person["name"].as_str()).map(|name|
                name.split_whitespace().take(2).filter_map(|part| part.chars().next())
                    .flat_map(char::to_uppercase).collect()).collect(),
        })
    }));
    Ok(label)
}

#[tauri::command]
async fn control_focus_room(
    state: State<'_, SharedState>, room_id: String, action: String, ready_count: usize,
) -> Result<(), String> {
    if room_id.len() != 36 || !room_id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') {
        return Err("Invalid Focus Together room".into());
    }
    let (route, payload) = match action.as_str() {
        "start" => ("start", serde_json::json!({ "readyCount": ready_count })),
        "accept" => ("respond", serde_json::json!({ "decision": "accept" })),
        "join" => ("join", serde_json::json!({})),
        "suggest" => ("suggest", serde_json::json!({})),
        _ => return Err("Unsupported Focus Together action".into()),
    };
    let cfg = state.config.lock().map_err(|_| "State lock failed")?.clone();
    if cfg.device_token.is_empty() { return Err("Pair Focus Island first".into()); }
    let response = reqwest::Client::builder().timeout(Duration::from_secs(6)).build().map_err(|e| e.to_string())?
        .post(format!("{}/api/focus-together/{}/{}", cfg.api_url.trim_end_matches('/'), room_id, route))
        .header("X-Device-Token", cfg.device_token)
        .json(&payload).send().await.map_err(|e| e.to_string())?;
    if response.status().is_success() { return Ok(()); }
    let data = response.json::<serde_json::Value>().await.unwrap_or_default();
    Err(data["message"].as_str().or(data["error"].as_str()).unwrap_or("Focus Together could not update").to_string())
}

#[tauri::command]
async fn control_active_task(
    state: State<'_, SharedState>,
    task_id: String,
    action: String,
) -> Result<serde_json::Value, String> {
    let cfg = state
        .config
        .lock()
        .map(|c| c.clone())
        .map_err(|_| "State lock failed".to_string())?;
    if cfg.device_token.is_empty() || cfg.api_url.is_empty() {
        return Err("Companion is not paired. Open Settings to connect.".into());
    }

    let endpoint = match action.as_str() {
        "pause" => format!("{}/api/tasks/{}/pause", cfg.api_url.trim_end_matches('/'), task_id),
        "start" => format!("{}/api/tasks/{}/start", cfg.api_url.trim_end_matches('/'), task_id),
        "continue" => format!(
            "{}/api/tasks/{}/continue",
            cfg.api_url.trim_end_matches('/'),
            task_id
        ),
        "complete" => format!(
            "{}/api/tasks/{}/complete",
            cfg.api_url.trim_end_matches('/'),
            task_id
        ),
        _ => return Err("Unsupported task action".into()),
    };

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(8))
        .build()
        .map_err(|e| e.to_string())?;
    let res = client
        .post(endpoint)
        .header("X-Device-Token", &cfg.device_token)
        .header("X-Companion-Version", COMPANION_VERSION)
        .json(&serde_json::json!({}))
        .send()
        .await
        .map_err(|e| format!("Network error: {}", e))?;

    let status = res.status();
    let text = res.text().await.unwrap_or_default();
    if !status.is_success() {
        if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&text) {
            if let Some(code) = parsed.get("error").and_then(|v| v.as_str()) {
                return Err(match code {
                    "PROOF_REQUIRED" | "SIGNOFF_REQUIRED" => {
                        "PROOF_REQUIRED: Submit completion proof inside Cadence web.".into()
                    }
                    "ANOTHER_TASK_ACTIVE" => {
                        "Another task is already running. Pause it first.".into()
                    }
                    "UNAUTHORIZED" => "Device token revoked. Pair again in Settings.".into(),
                    _ => parsed
                        .get("message")
                        .and_then(|v| v.as_str())
                        .map(|m| m.to_string())
                        .unwrap_or_else(|| format!("{} ({})", code, status.as_u16())),
                });
            }
        }
        return Err(format!("Task action failed ({})", status.as_u16()));
    }

    if action == "pause" || action == "complete" {
        if let Ok(mut w) = state.config.lock() {
            w.active_session_id = None;
            w.active_task_id = None;
        }
    }
    state.notify_sync.notify_one();
    Ok(serde_json::from_str(&text).unwrap_or_else(|_| serde_json::json!({ "ok": true })))
}

#[tauri::command]
fn snap_window_to_edges(app: AppHandle, state: State<SharedState>) {
    let (margin, magnetic) = state
        .config
        .lock()
        .map(|c| (c.edge_margin_px, c.magnetic_snap))
        .unwrap_or((default_edge_margin(), true));
    if let Some(win) = app.get_webview_window("island") {
        snap_to_monitor_bounds(&win, margin, magnetic);
        if let Ok(pos) = win.outer_position() {
            let mon_name = win
                .current_monitor()
                .ok()
                .flatten()
                .and_then(|m| m.name().map(|n| n.to_string()));
            if let Ok(mut cfg) = state.config.lock() {
                cfg.preferred_x = Some(pos.x);
                cfg.preferred_y = Some(pos.y);
                cfg.preferred_monitor = mon_name;
            }
            state.save();
        }
    }
}

#[derive(Deserialize)]
struct BoardApiResponse {
    #[serde(rename = "serverTime")]
    server_time: Option<String>,
    columns: Vec<BoardColumnJson>,
}

#[derive(Deserialize)]
struct BoardColumnJson {
    member: BoardMemberJson,
    overdue: Option<Vec<BoardTaskJson>>,
    #[serde(rename = "inProgress")]
    in_progress: Vec<BoardTaskJson>,
    #[serde(rename = "committedToday")]
    committed_today: Vec<BoardTaskJson>,
    #[serde(rename = "pendingSignoff")]
    pending_signoff: Option<Vec<BoardTaskJson>>,
}

#[derive(Deserialize)]
struct BoardMemberJson {
    id: String,
    name: String,
    #[serde(rename = "availabilityStatus")]
    availability_status: String,
}

#[derive(Deserialize)]
struct BoardTaskJson {
    id: String,
    title: String,
    #[serde(rename = "actualSeconds")]
    actual_seconds: i64,
    #[serde(rename = "expectedMinutes")]
    expected_minutes: i64,
    #[serde(rename = "needsContinueProgress")]
    needs_continue_progress: bool,
    #[serde(rename = "requireProof")]
    require_proof: Option<bool>,
    #[serde(rename = "requirePeerSignoff")]
    require_peer_signoff: Option<bool>,
    #[serde(rename = "dueAt")]
    due_at: Option<String>,
    #[serde(rename = "activeSession")]
    active_session: Option<BoardSessionJson>,
}

#[derive(Deserialize)]
struct BoardSessionJson {
    id: String,
    #[serde(rename = "startedAt")]
    started_at: String,
    #[serde(rename = "focusScore")]
    focus_score: Option<i64>,
    #[serde(rename = "focusStatus")]
    focus_status: Option<String>,
    #[serde(rename = "trackingCoveragePct")]
    tracking_coverage_pct: Option<i64>,
}

#[derive(Serialize)]
struct IslandTeamMember {
    name: String,
    status: String,
    task_title: Option<String>,
    focus_score: Option<i64>,
}

#[derive(Serialize, Clone)]
struct EligibleTaskSync {
    id: String,
    title: String,
    status: String,
    actual_seconds: i64,
    expected_minutes: i64,
    needs_continue: bool,
    require_proof: bool,
    require_peer_signoff: bool,
    due_at: Option<String>,
}

#[derive(Serialize)]
struct BoardSyncEvent {
    paired: bool,
    online: bool,
    error_message: Option<String>,
    active_task: Option<ActiveTaskSync>,
    next_task: Option<NextTaskSync>,
    eligible_tasks: Vec<EligibleTaskSync>,
    team: Vec<IslandTeamMember>,
    synced_at: String,
    server_time: Option<String>,
}

#[derive(Serialize)]
struct ActiveTaskSync {
    id: String,
    title: String,
    session_id: String,
    actual_seconds: i64,
    expected_minutes: i64,
    started_at: String,
    require_proof: bool,
    require_peer_signoff: bool,
    focus_score: Option<i64>,
    focus_status: Option<String>,
    tracking_coverage_pct: Option<i64>,
}

#[derive(Serialize)]
struct NextTaskSync {
    id: String,
    title: String,
    needs_continue: bool,
    require_proof: bool,
    require_peer_signoff: bool,
}

fn spawn_activity_loop(
    app: AppHandle,
    shared: Arc<Mutex<CompanionConfig>>,
    notify_sync: Arc<tokio::sync::Notify>,
) {
    std::thread::spawn(move || {
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .expect("tokio rt");
        let _rt_guard = rt.enter();
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(6))
            .build()
            .expect("reqwest client");

        let mut entropy_tracker = activity::InputEntropyTracker::default();
        let mut offline_queue: VecDeque<serde_json::Value> =
            VecDeque::with_capacity(MAX_OFFLINE_QUEUE);
        let mut last_signature = String::new();
        let mut last_session_id: Option<String> = None;
        let mut segment_started_unix: i64 = unix_now_secs();
        let mut segment_app = String::new();
        let mut segment_idle = false;
        let mut segment_entropy: f32 = 0.75;
        let mut tick_count: u32 = 0;

        loop {
            let woke_early = rt
                .block_on(async {
                    tokio::time::timeout(Duration::from_secs(2), notify_sync.notified()).await
                })
                .is_ok();
            if woke_early {
                tick_count = 0;
            }

            let cfg = match shared.lock() {
                Ok(c) => c.clone(),
                Err(_) => continue,
            };

            if cfg.api_url.is_empty() || cfg.device_token.is_empty() {
                last_session_id = None;
                tick_count = tick_count.wrapping_add(1);
                continue;
            }

            // Poll /api/board every 8s (or immediately on notify) to keep timer + tasks + tray status in sync
            if tick_count % 4 == 0 {
                let board_url = format!("{}/api/board", cfg.api_url.trim_end_matches('/'));
                let board_res = rt.block_on(async {
                    client
                        .get(&board_url)
                        .header("X-Device-Token", &cfg.device_token)
                        .header("X-Companion-Version", COMPANION_VERSION)
                        .send()
                        .await
                });

                match board_res {
                    Ok(resp) if resp.status().as_u16() == 401 => {
                        if let Ok(mut w) = shared.lock() {
                            w.device_token.clear();
                            w.active_session_id = None;
                            w.active_task_id = None;
                        }
                        if let Some(st) = app.try_state::<SharedState>() {
                            st.save();
                            update_tray_summary(
                                &st,
                                "Status: Token revoked",
                                "Task: Pair again",
                                "Start task",
                                false,
                            );
                        }
                        offline_queue.clear();
                        last_session_id = None;
                        last_signature.clear();
                        let _ = app.emit(
                            "board-sync",
                            &BoardSyncEvent {
                                paired: false,
                                online: true,
                                error_message: Some("Device revoked. Pair again in Settings.".into()),
                                active_task: None,
                                next_task: None,
                                eligible_tasks: vec![],
                                team: vec![],
                                synced_at: unix_to_iso(unix_now_secs()),
                                server_time: None,
                            },
                        );
                        continue;
                    }
                    Ok(resp) if resp.status().is_success() => {
                        if let Ok(board) = rt.block_on(resp.json::<BoardApiResponse>()) {
                            let my_col = board.columns.iter().find(|c| c.member.id == cfg.user_id);
                            let active = my_col.and_then(|c| c.in_progress.first());
                            let next_up = my_col.and_then(|c| {
                                c.overdue
                                    .as_ref()
                                    .and_then(|v| v.first())
                                    .or_else(|| c.committed_today.first())
                            });

                            let mut eligible_tasks: Vec<EligibleTaskSync> = Vec::new();
                            if let Some(col) = my_col {
                                if let Some(ov) = &col.overdue {
                                    for t in ov {
                                        eligible_tasks.push(EligibleTaskSync {
                                            id: t.id.clone(),
                                            title: t.title.clone(),
                                            status: "overdue".into(),
                                            actual_seconds: t.actual_seconds,
                                            expected_minutes: t.expected_minutes,
                                            needs_continue: t.needs_continue_progress,
                                            require_proof: t.require_proof.unwrap_or(false),
                                            require_peer_signoff: t.require_peer_signoff.unwrap_or(false),
                                            due_at: t.due_at.clone(),
                                        });
                                    }
                                }
                                for t in &col.committed_today {
                                    eligible_tasks.push(EligibleTaskSync {
                                        id: t.id.clone(),
                                        title: t.title.clone(),
                                        status: "today".into(),
                                        actual_seconds: t.actual_seconds,
                                        expected_minutes: t.expected_minutes,
                                        needs_continue: t.needs_continue_progress,
                                        require_proof: t.require_proof.unwrap_or(false),
                                        require_peer_signoff: t.require_peer_signoff.unwrap_or(false),
                                        due_at: t.due_at.clone(),
                                    });
                                }
                                if let Some(ps) = &col.pending_signoff {
                                    for t in ps {
                                        eligible_tasks.push(EligibleTaskSync {
                                            id: t.id.clone(),
                                            title: t.title.clone(),
                                            status: "awaiting_review".into(),
                                            actual_seconds: t.actual_seconds,
                                            expected_minutes: t.expected_minutes,
                                            needs_continue: t.needs_continue_progress,
                                            require_proof: t.require_proof.unwrap_or(false),
                                            require_peer_signoff: t.require_peer_signoff.unwrap_or(false),
                                            due_at: t.due_at.clone(),
                                        });
                                    }
                                }
                            }

                            let new_session_id = active
                                .and_then(|t| t.active_session.as_ref().map(|s| s.id.clone()));
                            let new_task_id = active.map(|t| t.id.clone());

                            if let Ok(mut w) = shared.lock() {
                                w.active_session_id = new_session_id.clone();
                                w.active_task_id = new_task_id;
                            }

                            if let Some(st) = app.try_state::<SharedState>() {
                                if let Some(act) = active {
                                    let short: String = act.title.chars().take(28).collect();
                                    update_tray_summary(
                                        &st,
                                        "Status: Connected · Tracking",
                                        &format!("Active: {}", short),
                                        "Pause active task",
                                        true,
                                    );
                                } else if let Some(nx) = next_up {
                                    let short: String = nx.title.chars().take(28).collect();
                                    update_tray_summary(
                                        &st,
                                        "Status: Connected · Idle",
                                        &format!("Next: {}", short),
                                        if nx.needs_continue_progress {
                                            "Continue next task"
                                        } else {
                                            "Start next task"
                                        },
                                        true,
                                    );
                                } else {
                                    update_tray_summary(
                                        &st,
                                        "Status: Connected · Waiting",
                                        "Task: None active",
                                        "Start task",
                                        false,
                                    );
                                }
                            }

                            let team: Vec<IslandTeamMember> = board
                                .columns
                                .iter()
                                .map(|c| IslandTeamMember {
                                    name: c.member.name.clone(),
                                    status: if c.in_progress.is_empty() {
                                        c.member.availability_status.clone()
                                    } else {
                                        "focusing".into()
                                    },
                                    task_title: c.in_progress.first().map(|t| t.title.clone()),
                                    focus_score: c.in_progress.first().and_then(|t| {
                                        t.active_session.as_ref().and_then(|s| s.focus_score)
                                    }),
                                })
                                .collect();

                            let sync_evt = BoardSyncEvent {
                                paired: true,
                                online: true,
                                error_message: None,
                                active_task: active.and_then(|t| {
                                    t.active_session.as_ref().map(|s| ActiveTaskSync {
                                        id: t.id.clone(),
                                        title: t.title.clone(),
                                        session_id: s.id.clone(),
                                        actual_seconds: t.actual_seconds,
                                        expected_minutes: t.expected_minutes,
                                        started_at: s.started_at.clone(),
                                        require_proof: t.require_proof.unwrap_or(false),
                                        require_peer_signoff: t.require_peer_signoff.unwrap_or(false),
                                        focus_score: s.focus_score,
                                        focus_status: s.focus_status.clone(),
                                        tracking_coverage_pct: s.tracking_coverage_pct,
                                    })
                                }),
                                next_task: next_up.map(|t| NextTaskSync {
                                    id: t.id.clone(),
                                    title: t.title.clone(),
                                    needs_continue: t.needs_continue_progress,
                                    require_proof: t.require_proof.unwrap_or(false),
                                    require_peer_signoff: t.require_peer_signoff.unwrap_or(false),
                                }),
                                eligible_tasks,
                                team,
                                synced_at: unix_to_iso(unix_now_secs()),
                                server_time: board.server_time,
                            };
                            let _ = app.emit("board-sync", &sync_evt);
                        }
                    }
                    Ok(resp) => {
                        let msg = format!("Server returned HTTP {}", resp.status().as_u16());
                        let _ = app.emit(
                            "board-sync",
                            &BoardSyncEvent {
                                paired: true,
                                online: false,
                                error_message: Some(msg),
                                active_task: None,
                                next_task: None,
                                eligible_tasks: vec![],
                                team: vec![],
                                synced_at: unix_to_iso(unix_now_secs()),
                                server_time: None,
                            },
                        );
                    }
                    Err(_) => {
                        if let Some(st) = app.try_state::<SharedState>() {
                            update_tray_summary(
                                &st,
                                "Status: Offline (retrying)",
                                "Task: Sync paused",
                                "Retry sync",
                                false,
                            );
                        }
                        let _ = app.emit(
                            "board-sync",
                            &BoardSyncEvent {
                                paired: true,
                                online: false,
                                error_message: Some("Offline — retrying connection…".into()),
                                active_task: None,
                                next_task: None,
                                eligible_tasks: vec![],
                                team: vec![],
                                synced_at: unix_to_iso(unix_now_secs()),
                                server_time: None,
                            },
                        );
                    }
                }
            }

            tick_count = tick_count.wrapping_add(1);

            let cfg_now = match shared.lock() {
                Ok(c) => c.clone(),
                Err(_) => continue,
            };

            // Privacy guarantee: NEVER sample foreground apps/titles when no task session is active
            let Some(session_id) = cfg_now.active_session_id.clone() else {
                last_session_id = None;
                last_signature.clear();
                continue;
            };

            let sample =
                activity::sample_native_activity(IDLE_THRESHOLD_SECS, &mut entropy_tracker);
            let _ = app.emit("native-activity", &sample);

            let now_unix = unix_now_secs();
            let signature = format!("{}|{}", sample.app_name, sample.is_idle);

            if last_session_id.as_deref() != Some(session_id.as_str()) {
                last_session_id = Some(session_id.clone());
                segment_started_unix = now_unix.saturating_sub(2);
                segment_app = sample.app_name.clone();
                segment_idle = sample.is_idle;
                segment_entropy = sample.input_entropy_score;
                last_signature = signature;
                continue;
            }

            let elapsed = now_unix - segment_started_unix;
            let changed = signature != last_signature;
            if (changed && elapsed >= 1) || elapsed >= 20 {
                let bounded_start = segment_started_unix.max(now_unix - 60);
                if now_unix > bounded_start {
                    let batch = serde_json::json!({
                        "sessionId": session_id,
                        "source": "tray",
                        "intervals": [{
                            "startedAt": unix_to_iso(bounded_start),
                            "endedAt": unix_to_iso(now_unix),
                            "appName": segment_app,
                            "isIdle": segment_idle,
                            "inputEntropyScore": segment_entropy
                        }]
                    });
                    offline_queue.push_back(batch);
                    while offline_queue.len() > MAX_OFFLINE_QUEUE {
                        offline_queue.pop_front();
                    }
                }

                segment_started_unix = now_unix;
                segment_app = sample.app_name.clone();
                segment_idle = sample.is_idle;
                segment_entropy = sample.input_entropy_score;
                last_signature = signature;

                let batch_url =
                    format!("{}/api/telemetry/batch", cfg_now.api_url.trim_end_matches('/'));
                while let Some(front) = offline_queue.front().cloned() {
                    let res = rt.block_on(async {
                        client
                            .post(&batch_url)
                            .header("X-Device-Token", &cfg_now.device_token)
                            .header("X-Companion-Version", COMPANION_VERSION)
                            .json(&front)
                            .send()
                            .await
                    });
                    match res {
                        Ok(r) if r.status().is_success() => {
                            offline_queue.pop_front();
                            if let Ok(body) = rt.block_on(r.json::<serde_json::Value>()) {
                                let _ = app.emit("telemetry-ack", &body);
                            }
                        }
                        Ok(r) if r.status().as_u16() == 401 => {
                            if let Ok(mut w) = shared.lock() {
                                w.device_token.clear();
                                w.active_session_id = None;
                                w.active_task_id = None;
                            }
                            offline_queue.clear();
                            last_session_id = None;
                            break;
                        }
                        Ok(r) if r.status().as_u16() == 404 || r.status().as_u16() == 400 => {
                            if r.status().as_u16() == 404 {
                                if let Ok(mut w) = shared.lock() {
                                    w.active_session_id = None;
                                }
                                last_session_id = None;
                            }
                            offline_queue.pop_front();
                        }
                        _ => break,
                    }
                }
            }
        }
    });
}

fn ensure_single_instance() -> bool {
    #[cfg(target_os = "windows")]
    {
        use windows::core::HSTRING;
        use windows::Win32::Foundation::{GetLastError, ERROR_ALREADY_EXISTS};
        use windows::Win32::System::Threading::CreateMutexW;
        use windows::Win32::UI::WindowsAndMessaging::{FindWindowW, SetForegroundWindow, ShowWindow, SW_SHOW};

        let name = HSTRING::from("Local\\CadenceFocusIsland_SingleInstance_v2");
        unsafe {
            let handle = CreateMutexW(None, false, &name);
            if handle.is_ok() && GetLastError() == ERROR_ALREADY_EXISTS {
                let title = HSTRING::from("Cadence Focus Island");
                if let Ok(hwnd) = FindWindowW(None, &title) {
                    if !hwnd.0.is_null() {
                        let _ = ShowWindow(hwnd, SW_SHOW);
                        let _ = SetForegroundWindow(hwnd);
                    }
                }
                return false;
            }
        }
    }
    true
}

fn register_shortcuts(app: &AppHandle) -> Vec<ShortcutStatus> {
    let specs = vec![
        (
            "show",
            "Ctrl+Alt+Space",
            "Show & restore interaction",
            Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::Space),
        ),
        (
            "hide",
            "Ctrl+Alt+H",
            "Hide / show widget",
            Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyH),
        ),
        (
            "ghost",
            "Ctrl+Alt+G",
            "Toggle Ghost mode",
            Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyG),
        ),
        (
            "pause",
            "Ctrl+Alt+P",
            "Pause / continue task",
            Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyP),
        ),
        (
            "expand",
            "Ctrl+Alt+E",
            "Expand / collapse panel",
            Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyE),
        ),
    ];

    let mut statuses = Vec::new();
    for (id, keys, label, sc) in specs {
        match app.global_shortcut().register(sc) {
            Ok(()) => statuses.push(ShortcutStatus {
                id: id.into(),
                keys: keys.into(),
                label: label.into(),
                registered: true,
                error: None,
            }),
            Err(e) => statuses.push(ShortcutStatus {
                id: id.into(),
                keys: keys.into(),
                label: label.into(),
                registered: false,
                error: Some(e.to_string()),
            }),
        }
    }
    statuses
}

fn handle_shortcut_action(app: &AppHandle, sc: &Shortcut) {
    let Some(state) = app.try_state::<SharedState>() else {
        return;
    };
    let code = sc.key;
    match code {
        Code::Space => {
            if let Some(win) = app.get_webview_window("island") {
                let _ = apply_ghost_internal(app, &state, false);
                let _ = win.show();
                let _ = win.set_focus();
                if let Ok(mut cfg) = state.config.lock() {
                    cfg.presentation_hidden = false;
                }
            }
            let _ = app.emit("island-restore", ());
        }
        Code::KeyH => {
            if let Some(win) = app.get_webview_window("island") {
                let is_vis = win.is_visible().unwrap_or(true);
                if is_vis {
                    let _ = win.hide();
                    if let Ok(mut cfg) = state.config.lock() {
                        cfg.presentation_hidden = true;
                    }
                } else {
                    let _ = apply_ghost_internal(app, &state, false);
                    let _ = win.show();
                    if let Ok(mut cfg) = state.config.lock() {
                        cfg.presentation_hidden = false;
                    }
                }
                state.save();
            }
        }
        Code::KeyG => {
            let next = !state.ghost_active.load(Ordering::SeqCst);
            let _ = apply_ghost_internal(app, &state, next);
        }
        Code::KeyP => {
            let _ = app.emit("island-toggle-task", ());
        }
        Code::KeyE => {
            if let Some(win) = app.get_webview_window("island") {
                let _ = apply_ghost_internal(app, &state, false);
                let _ = win.show();
                let _ = win.set_focus();
            }
            let _ = app.emit("island-toggle-expand", ());
        }
        _ => {}
    }
}

fn main() {
    if !ensure_single_instance() {
        return;
    }

    tauri::Builder::default()
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state == ShortcutState::Pressed {
                        handle_shortcut_action(app, shortcut);
                    }
                })
                .build(),
        )
        .on_window_event(|window, event| {
            if let WindowEvent::ScaleFactorChanged { .. } = event {
                let app = window.app_handle();
                if let (Some(island), Some(shared)) = (app.get_webview_window("island"), app.try_state::<SharedState>()) {
                    if !shared.dragging.load(Ordering::SeqCst) {
                        let margin = shared.config.lock().map(|config| config.edge_margin_px).unwrap_or_else(|_| default_edge_margin());
                        // The taskbar can already have changed the monitor work area while the
                        // island still has its old geometry. Detect docking against the old area.
                        let dock = shared.monitor.lock().ok().and_then(|monitor| {
                            DockedEdges::capture(&island, monitor.as_ref()?, margin)
                        });
                        let app = app.clone();
                        // Tao applies the system's suggested rectangle after returning from this
                        // callback. Dispatch from a worker so the resize runs after that message.
                        std::thread::spawn(move || {
                            let handle = app.clone();
                            let _ = app.run_on_main_thread(move || {
                                if let Some(shared) = handle.try_state::<SharedState>() {
                                    if !shared.dragging.load(Ordering::SeqCst) {
                                        resize_current_stage(&island, &shared, dock);
                                    }
                                }
                            });
                        });
                    }
                }
            }
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .invoke_handler(tauri::generate_handler![
            set_island_mode,
            set_ghost_mode,
            set_click_through,
            set_always_on_top,
            set_presentation_mode,
            get_companion_state,
            save_preferences,
            start_dragging_window,
            reset_window_position,
            open_external_url,
            trigger_sync_now,
            quit_island,
            pair_device,
            unpair_device,
            control_active_task,
            read_focus_waiting_room,
            control_focus_room,
            snap_window_to_edges
        ])
        .setup(|app| {
            let config_dir = app
                .path()
                .app_config_dir()
                .unwrap_or_else(|_| PathBuf::from("."));
            let config_path = config_dir.join("companion.json");
            let loaded = load_persisted_config(&config_path);
            let shared_cfg = Arc::new(Mutex::new(loaded.clone()));
            let notify_sync = Arc::new(tokio::sync::Notify::new());
            let ghost_active = Arc::new(AtomicBool::new(false));
            let shortcut_statuses = register_shortcuts(&app.handle());
            let shortcuts_arc = Arc::new(Mutex::new(shortcut_statuses));
            let mut monitor = None;

            if let Some(win) = app.get_webview_window("island") {
                let _ = win.set_always_on_top(loaded.always_on_top);
                let _ = win.set_ignore_cursor_events(false);
                let _ = apply_mode_size_and_anchor(&win, "collapsed", loaded.edge_margin_px);
                if let (Some(x), Some(y)) = (loaded.preferred_x, loaded.preferred_y) {
                    let _ = win.set_position(Position::Physical(PhysicalPosition { x, y }));
                    snap_to_monitor_bounds(&win, loaded.edge_margin_px, loaded.magnetic_snap);
                } else {
                    position_default_top_right(&win, loaded.edge_margin_px);
                }
                monitor = win.current_monitor().ok().flatten();
                if loaded.presentation_hidden { let _ = win.hide(); }
            }

            // Build complete native System Tray Menu
            let initial_status = if loaded.device_token.is_empty() {
                "Status: Not paired"
            } else {
                "Status: Connecting…"
            };
            let status_item = MenuItem::with_id(app, "status_lbl", initial_status, false, None::<&str>)?;
            let task_item = MenuItem::with_id(app, "task_lbl", "Task: None active", false, None::<&str>)?;
            let sep1 = PredefinedMenuItem::separator(app)?;
            let show_item = MenuItem::with_id(app, "show", "Show Focus Island", true, None::<&str>)?;
            let hide_item = MenuItem::with_id(app, "hide", "Hide Focus Island", true, None::<&str>)?;
            let expand_item = MenuItem::with_id(app, "expand", "Expand / Collapse", true, None::<&str>)?;
            let ghost_item = MenuItem::with_id(app, "ghost", "Enable Ghost mode", true, None::<&str>)?;
            let restore_item = MenuItem::with_id(app, "restore", "Restore interaction", true, None::<&str>)?;
            let sep2 = PredefinedMenuItem::separator(app)?;
            let toggle_task_item = MenuItem::with_id(app, "task_toggle", "Start task", false, None::<&str>)?;
            let sync_item = MenuItem::with_id(app, "sync", "Sync now", true, None::<&str>)?;
            let sep3 = PredefinedMenuItem::separator(app)?;
            let open_web_item = MenuItem::with_id(app, "open_web", "Open Cadence", true, None::<&str>)?;
            let open_devices_item = MenuItem::with_id(app, "open_devices", "Connected Devices", true, None::<&str>)?;
            let reset_pos_item = MenuItem::with_id(app, "reset_pos", "Reset window position", true, None::<&str>)?;
            let startup_item = MenuItem::with_id(
                app,
                "startup",
                if loaded.launch_at_startup {
                    "Launch at startup: On"
                } else {
                    "Launch at startup: Off"
                },
                true,
                None::<&str>,
            )?;
            let settings_item = MenuItem::with_id(app, "settings", "Island Settings", true, None::<&str>)?;
            let sep4 = PredefinedMenuItem::separator(app)?;
            let unpair_item = MenuItem::with_id(app, "unpair", "Disconnect account", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit Cadence Companion", true, None::<&str>)?;

            let tray_menu = Menu::with_items(
                app,
                &[
                    &status_item,
                    &task_item,
                    &sep1,
                    &show_item,
                    &hide_item,
                    &expand_item,
                    &ghost_item,
                    &restore_item,
                    &sep2,
                    &toggle_task_item,
                    &sync_item,
                    &sep3,
                    &open_web_item,
                    &open_devices_item,
                    &reset_pos_item,
                    &startup_item,
                    &settings_item,
                    &sep4,
                    &unpair_item,
                    &quit_item,
                ],
            )?;

            let tray_handles = TrayMenuHandles {
                status_item,
                task_item,
                toggle_task_item,
                ghost_item,
                startup_item,
            };

            let shared_state = SharedState {
                config: shared_cfg.clone(),
                config_path,
                notify_sync: notify_sync.clone(),
                ghost_active,
                shortcuts: shortcuts_arc,
                last_mode: Arc::new(Mutex::new("collapsed".into())),
                monitor: Mutex::new(monitor),
                dragging: AtomicBool::new(false),
                tray_handles: Mutex::new(Some(tray_handles)),
            };
            app.manage(shared_state);

            let notify_menu = notify_sync.clone();
            let mut tray_builder = TrayIconBuilder::with_id("cadence-tray")
                .tooltip(&format!("Cadence Focus Island v{}", COMPANION_VERSION))
                .menu(&tray_menu)
                .show_menu_on_left_click(false)
                .on_menu_event(move |app_handle, event| {
                    let Some(st) = app_handle.try_state::<SharedState>() else {
                        return;
                    };
                    match event.id.as_ref() {
                        "show" | "restore" => {
                            let _ = apply_ghost_internal(app_handle, &st, false);
                            if let Some(win) = app_handle.get_webview_window("island") {
                                let _ = win.show();
                                let _ = win.set_focus();
                            }
                            if let Ok(mut cfg) = st.config.lock() {
                                cfg.presentation_hidden = false;
                            }
                            st.save();
                            let _ = app_handle.emit("island-restore", ());
                        }
                        "hide" => {
                            if let Some(win) = app_handle.get_webview_window("island") {
                                let _ = win.hide();
                            }
                            if let Ok(mut cfg) = st.config.lock() {
                                cfg.presentation_hidden = true;
                            }
                            st.save();
                        }
                        "expand" => {
                            let _ = apply_ghost_internal(app_handle, &st, false);
                            if let Some(win) = app_handle.get_webview_window("island") {
                                let _ = win.show();
                                let _ = win.set_focus();
                            }
                            let _ = app_handle.emit("island-toggle-expand", ());
                        }
                        "ghost" => {
                            let next = !st.ghost_active.load(Ordering::SeqCst);
                            let _ = apply_ghost_internal(app_handle, &st, next);
                        }
                        "task_toggle" => {
                            let _ = app_handle.emit("island-toggle-task", ());
                        }
                        "sync" => {
                            notify_menu.notify_one();
                        }
                        "open_web" => {
                            let cfg = st.config.lock().map(|c| c.clone()).unwrap_or_default();
                            let web = derive_web_url(&cfg.api_url, &cfg.web_url);
                            let _ = open_url_in_browser(&web);
                        }
                        "open_devices" => {
                            let cfg = st.config.lock().map(|c| c.clone()).unwrap_or_default();
                            let web = derive_web_url(&cfg.api_url, &cfg.web_url);
                            let _ = open_url_in_browser(&format!("{}/settings", web));
                        }
                        "reset_pos" => {
                            let margin = st
                                .config
                                .lock()
                                .map(|c| c.edge_margin_px)
                                .unwrap_or_else(|_| default_edge_margin());
                            let _ = apply_ghost_internal(app_handle, &st, false);
                            if let Some(win) = app_handle.get_webview_window("island") {
                                let _ = win.show();
                                position_default_top_right(&win, margin);
                                if let Ok(pos) = win.outer_position() {
                                    if let Ok(mut cfg) = st.config.lock() {
                                        cfg.preferred_x = Some(pos.x);
                                        cfg.preferred_y = Some(pos.y);
                                        cfg.presentation_hidden = false;
                                    }
                                    st.save();
                                }
                            }
                        }
                        "startup" => {
                            let next = !st.config.lock().map(|c| c.launch_at_startup).unwrap_or(false);
                            if set_windows_autostart(next).is_ok() {
                                if let Ok(mut cfg) = st.config.lock() {
                                    cfg.launch_at_startup = next;
                                }
                                st.save();
                                if let Ok(guard) = st.tray_handles.lock() {
                                    if let Some(h) = guard.as_ref() {
                                        let _ = h.startup_item.set_text(if next {
                                            "Launch at startup: On"
                                        } else {
                                            "Launch at startup: Off"
                                        });
                                    }
                                }
                            }
                        }
                        "settings" => {
                            let _ = apply_ghost_internal(app_handle, &st, false);
                            if let Some(win) = app_handle.get_webview_window("island") {
                                let _ = win.show();
                                let _ = win.set_focus();
                            }
                            let _ = app_handle.emit("island-open-settings", ());
                        }
                        "unpair" => {
                            if let Ok(mut cfg) = st.config.lock() {
                                cfg.device_token.clear();
                                cfg.user_id.clear();
                                cfg.device_name.clear();
                                cfg.active_session_id = None;
                                cfg.active_task_id = None;
                            }
                            st.save();
                            update_tray_summary(
                                &st,
                                "Status: Not paired",
                                "Task: None active",
                                "Start task",
                                false,
                            );
                            let _ = app_handle.emit("companion-state", build_state_payload(&st));
                        }
                        "quit" => {
                            app_handle.exit(0);
                        }
                        _ => {}
                    }
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let app_handle = tray.app_handle();
                        if let Some(st) = app_handle.try_state::<SharedState>() {
                            let _ = apply_ghost_internal(app_handle, &st, false);
                        }
                        if let Some(win) = app_handle.get_webview_window("island") {
                            let _ = win.show();
                            let _ = win.set_focus();
                        }
                        let _ = app_handle.emit("island-restore", ());
                    }
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }
            let _tray = tray_builder.build(app)?;

            spawn_activity_loop(app.handle().clone(), shared_cfg, notify_sync);
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error running Cadence Focus Island");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stage_geometry_preserves_the_dock_at_supported_scale_factors() {
        for (scale, compact, expanded) in [
            (1.0, (148, 38), (340, 220)),
            (1.25, (185, 48), (425, 275)),
            (1.5, (222, 57), (510, 330)),
        ] {
            assert_eq!((physical_pixels(148.0, scale), physical_pixels(38.0, scale)), compact);
            assert_eq!((physical_pixels(340.0, scale), physical_pixels(220.0, scale)), expanded);
            let margin = physical_pixels(14.0, scale);
            let work_right = 1920;
            let work_bottom = 1040;
            let start_x = work_right - margin - compact.0;
            let start_y = work_bottom - margin - compact.1;
            let (x, y) = compute_anchored_position(start_x, start_y, compact.0, compact.1,
                expanded.0, expanded.1, 0, 0, work_right, work_bottom, margin);
            assert_eq!(x + expanded.0, start_x + compact.0);
            assert_eq!(y + expanded.1, start_y + compact.1);
        }
    }

    #[test]
    fn anchor_expands_left_when_on_right_half() {
        let (x, y) = compute_anchored_position(
            1650, 20, 236, 52, // top-right collapsed
            352, 336, // expanded
            0, 0, 1920, 1080, 14,
        );
        // Right edge stays anchored at 1650 + 236 = 1886 -> x = 1534
        assert_eq!(x, 1534);
        assert_eq!(y, 20);
    }

    #[test]
    fn anchor_expands_up_when_on_bottom_right() {
        let (x, y) = compute_anchored_position(
            1650, 990, 236, 52, // bottom-right collapsed
            352, 336, // expanded
            0, 0, 1920, 1080, 14,
        );
        assert_eq!(x, 1534);
        assert_eq!(y, 990 + 52 - 336);
    }

    #[test]
    fn anchor_clamps_inside_monitor_bounds() {
        let (x, y) = compute_anchored_position(
            -40, -10, 236, 52,
            352, 336,
            0, 0, 1920, 1080, 14,
        );
        assert_eq!(x, 14);
        assert_eq!(y, 14);
    }

    #[test]
    fn derives_web_url_cleanly() {
        assert_eq!(derive_web_url("http://localhost:4000", ""), "http://localhost:3000");
        assert_eq!(
            derive_web_url("https://cadence.example.com", ""),
            "https://cadence.example.com"
        );
        assert_eq!(
            derive_web_url("http://localhost:4000", "https://app.custom.test/"),
            "https://app.custom.test"
        );
    }

    #[test]
    fn validates_http_urls_only() {
        assert!(is_safe_http_url("http://localhost:4000"));
        assert!(is_safe_http_url("https://cadence.example.com/settings"));
        assert!(!is_safe_http_url("file:///C:/Windows/System32/cmd.exe"));
        assert!(!is_safe_http_url("javascript:alert(1)"));
        assert!(!is_safe_http_url("http://bad\"url"));
    }
}
